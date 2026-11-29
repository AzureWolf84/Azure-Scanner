/* Azure Scanner - núcleo puro (sem DOM). Testável em Node e no navegador. */
(function (root) {
  'use strict';

  const Core = {};

  /** RGBA -> tons de cinza (Uint8Array). */
  Core.toGray = function (rgba, w, h) {
    const g = new Uint8Array(w * h);
    for (let i = 0, j = 0; j < w * h; i += 4, j++) {
      g[j] = (rgba[i] * 299 + rgba[i + 1] * 587 + rgba[i + 2] * 114) / 1000 | 0;
    }
    return g;
  };

  /** Limiar de Otsu sobre histograma de 256 níveis. */
  Core.otsuThreshold = function (gray) {
    const hist = new Array(256).fill(0);
    for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
    const total = gray.length;
    let sumAll = 0;
    for (let t = 0; t < 256; t++) sumAll += t * hist[t];
    let sumB = 0, wB = 0, best = 0, threshold = 127;
    for (let t = 0; t < 256; t++) {
      wB += hist[t];
      if (wB === 0) continue;
      const wF = total - wB;
      if (wF === 0) break;
      sumB += t * hist[t];
      const mB = sumB / wB, mF = (sumAll - sumB) / wF;
      const between = wB * wF * (mB - mF) * (mB - mF);
      if (between > best) { best = between; threshold = t; }
    }
    return threshold;
  };

  /**
   * Detecta os 4 cantos do maior componente claro (folha) sobre fundo escuro.
   * Retorna [TL, TR, BR, BL] em coordenadas da imagem, ou null se não houver folha plausível.
   */
  Core.detectCorners = function (gray, w, h) {
    const t = Core.otsuThreshold(gray);
    const mask = new Uint8Array(w * h);
    for (let i = 0; i < gray.length; i++) mask[i] = gray[i] > t ? 1 : 0;

    const visited = new Uint8Array(w * h);
    const stack = new Int32Array(w * h);
    let best = null;

    for (let start = 0; start < w * h; start++) {
      if (!mask[start] || visited[start]) continue;
      let sp = 0, area = 0;
      let tl = null, br = null, tr = null, bl = null;
      let minS = Infinity, maxS = -Infinity, minD = Infinity, maxD = -Infinity;
      stack[sp++] = start; visited[start] = 1;
      while (sp > 0) {
        const p = stack[--sp];
        const x = p % w, y = (p - x) / w;
        area++;
        const s = x + y, d = x - y;
        if (s < minS) { minS = s; tl = [x, y]; }
        if (s > maxS) { maxS = s; br = [x, y]; }
        if (d > maxD) { maxD = d; tr = [x, y]; }
        if (d < minD) { minD = d; bl = [x, y]; }
        const nb = [p - 1, p + 1, p - w, p + w];
        const ok = [x > 0, x < w - 1, y > 0, y < h - 1];
        for (let k = 0; k < 4; k++) {
          if (!ok[k]) continue;
          const q = nb[k];
          if (mask[q] && !visited[q]) { visited[q] = 1; stack[sp++] = q; }
        }
      }
      if (!best || area > best.area) best = { area, corners: [tl, tr, br, bl] };
    }

    if (!best) return null;
    const frac = best.area / (w * h);
    if (frac < 0.10 || frac > 0.98) return null;
    return best.corners;
  };

  /** Quadrilátero padrão (margem de 5%) quando a detecção falha. */
  Core.defaultCorners = function (w, h) {
    const mx = w * 0.05, my = h * 0.05;
    return [[mx, my], [w - mx, my], [w - mx, h - my], [mx, h - my]];
  };

  /** Resolve sistema linear 8x8 por eliminação de Gauss com pivotamento parcial. */
  function solve8(A, b) {
    const n = 8;
    const M = A.map((row, i) => [...row, b[i]]);
    for (let c = 0; c < n; c++) {
      let piv = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
      [M[c], M[piv]] = [M[piv], M[c]];
      if (Math.abs(M[c][c]) < 1e-12) throw new Error('Sistema singular');
      for (let r = 0; r < n; r++) {
        if (r === c) continue;
        const f = M[r][c] / M[c][c];
        for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
      }
    }
    return M.map((row, i) => row[n] / row[i]);
  }

  /**
   * Homografia que mapeia cada ponto de src para dst.
   * src e dst: arrays de 4 pontos [x,y]. Retorna os 8 coeficientes h0..h7 (h8 = 1).
   */
  Core.homography = function (src, dst) {
    const A = [], b = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = src[i], [u, v] = dst[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
    }
    return solve8(A, b);
  };

  /** Distância euclidiana entre dois pontos. */
  function dist(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1]); }

  /**
   * Corrige a perspectiva: recorta o quadrilátero `quad` da imagem RGBA de origem
   * e devolve uma imagem retificada { data, w, h }.
   */
  Core.warp = function (rgba, sw, sh, quad, maxSide) {
    maxSide = maxSide || 2480;
    const [tl, tr, br, bl] = quad;
    let w = Math.round(Math.max(dist(tl, tr), dist(bl, br)));
    let h = Math.round(Math.max(dist(tl, bl), dist(tr, br)));
    w = Math.max(2, w); h = Math.max(2, h);
    const k = Math.min(1, maxSide / Math.max(w, h));
    w = Math.max(2, Math.round(w * k)); h = Math.max(2, Math.round(h * k));

    // Mapeia destino (saída) -> origem (entrada) para amostragem inversa.
    const H = Core.homography([[0, 0], [w - 1, 0], [w - 1, h - 1], [0, h - 1]], quad);
    const out = new Uint8ClampedArray(w * h * 4);
    const [h0, h1, h2, h3, h4, h5, h6, h7] = H;

    for (let v = 0; v < h; v++) {
      for (let u = 0; u < w; u++) {
        const d = h6 * u + h7 * v + 1;
        const sx = (h0 * u + h1 * v + h2) / d;
        const sy = (h3 * u + h4 * v + h5) / d;
        const o = (v * w + u) * 4;
        if (sx < 0 || sy < 0 || sx > sw - 1 || sy > sh - 1) {
          out[o] = 255; out[o + 1] = 255; out[o + 2] = 255; out[o + 3] = 255;
          continue;
        }
        const x0 = Math.floor(sx), y0 = Math.floor(sy);
        const x1 = Math.min(sw - 1, x0 + 1), y1 = Math.min(sh - 1, y0 + 1);
        const fx = sx - x0, fy = sy - y0;
        const i00 = (y0 * sw + x0) * 4, i10 = (y0 * sw + x1) * 4;
        const i01 = (y1 * sw + x0) * 4, i11 = (y1 * sw + x1) * 4;
        for (let c = 0; c < 3; c++) {
          const top = rgba[i00 + c] * (1 - fx) + rgba[i10 + c] * fx;
          const bot = rgba[i01 + c] * (1 - fx) + rgba[i11 + c] * fx;
          out[o + c] = top * (1 - fy) + bot * fy + 0.5;
        }
        out[o + 3] = 255;
      }
    }
    return { data: out, w, h };
  };

  /** Escreve string ASCII/latin1 em um array de bytes. */
  function strBytes(s) {
    const b = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 0xff;
    return b;
  }

  /** Escapa texto para string PDF entre parênteses (WinAnsi/latin1). */
  function pdfEscape(s) {
    return String(s).replace(/[^\x00-\xFF]/g, '?').replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  }

  /**
   * Operadores de texto invisível (modo 3) para as palavras reconhecidas.
   * Cada palavra é posicionada na caixa original (coordenadas da imagem, origem no topo),
   * com tamanho de fonte pela altura e escala horizontal (Tz) pela largura.
   */
  function textOps(words, hPt) {
    const lines = [];
    for (const w of words) {
      const txt = pdfEscape(w.text);
      if (!txt) continue;
      const x = w.x0 * 0.75;
      const boxH = (w.y1 - w.y0) * 0.75;
      const boxW = (w.x1 - w.x0) * 0.75;
      const fs = Math.max(1, boxH * 0.9);
      const natW = 0.5 * fs * w.text.length; // estimativa de largura natural (Helvetica)
      let tz = natW > 0 ? boxW / natW * 100 : 100;
      tz = Math.min(400, Math.max(10, tz));
      const y = hPt - w.y1 * 0.75; // linha de base aproximada: base da caixa
      lines.push('BT 3 Tr /F1 ' + fs.toFixed(2) + ' Tf ' + tz.toFixed(1) + ' Tz 1 0 0 1 ' +
        x.toFixed(2) + ' ' + y.toFixed(2) + ' Tm (' + txt + ') Tj ET');
    }
    return lines.join('\n');
  }

  /**
   * Monta um PDF válido: uma imagem JPEG por página e, opcionalmente, uma camada de texto
   * invisível por página (p.words = [{text,x0,y0,x1,y1}] em pixels), tornando o PDF pesquisável.
   * pages: [{ jpeg: Uint8Array, w, h, words? }]. Escala: 1px = 0,75pt (96 dpi).
   * Retorna Uint8Array com tabela xref correta.
   */
  Core.buildPdf = function (pages) {
    if (!pages || !pages.length) throw new Error('Nenhuma página');
    const chunks = [];
    let len = 0;
    const offsets = [];
    const push = (b) => { chunks.push(b); len += b.length; };
    const pushStr = (s) => push(strBytes(s));

    const n = pages.length;
    const hasText = pages.some((p) => p.words && p.words.length);
    const fontNum = 2 + n * 3 + 1;
    const totalObjs = 2 + n * 3 + (hasText ? 1 : 0);
    pushStr('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');

    const startObj = (num) => { offsets[num] = len; pushStr(num + ' 0 obj\n'); };

    startObj(1);
    pushStr('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

    startObj(2);
    const kids = pages.map((_, i) => (3 + i * 3) + ' 0 R').join(' ');
    pushStr('<< /Type /Pages /Kids [' + kids + '] /Count ' + n + ' >>\nendobj\n');

    pages.forEach((p, i) => {
      const pageNum = 3 + i * 3, contentNum = pageNum + 1, imgNum = pageNum + 2;
      const wPt = +(p.w * 0.75).toFixed(2), hPt = +(p.h * 0.75).toFixed(2);
      const withText = !!(p.words && p.words.length);
      const fontRes = withText ? ' /Font << /F1 ' + fontNum + ' 0 R >>' : '';

      startObj(pageNum);
      pushStr('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + wPt + ' ' + hPt + '] ' +
        '/Resources << /XObject << /Im' + i + ' ' + imgNum + ' 0 R >>' + fontRes + ' >> /Contents ' + contentNum + ' 0 R >>\nendobj\n');

      let content = 'q ' + wPt + ' 0 0 ' + hPt + ' 0 0 cm /Im' + i + ' Do Q';
      if (withText) content += '\n' + textOps(p.words, hPt);
      startObj(contentNum);
      pushStr('<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream\nendobj\n');

      startObj(imgNum);
      pushStr('<< /Type /XObject /Subtype /Image /Width ' + p.w + ' /Height ' + p.h +
        ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + p.jpeg.length + ' >>\nstream\n');
      push(p.jpeg);
      pushStr('\nendstream\nendobj\n');
    });

    if (hasText) {
      startObj(fontNum);
      pushStr('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n');
    }

    const xrefPos = len;
    let xref = 'xref\n0 ' + (totalObjs + 1) + '\n0000000000 65535 f \n';
    for (let num = 1; num <= totalObjs; num++) {
      xref += String(offsets[num]).padStart(10, '0') + ' 00000 n \n';
    }
    pushStr(xref);
    pushStr('trailer\n<< /Size ' + (totalObjs + 1) + ' /Root 1 0 R >>\nstartxref\n' + xrefPos + '\n%%EOF\n');

    const out = new Uint8Array(len);
    let pos = 0;
    for (const c of chunks) { out.set(c, pos); pos += c.length; }
    return out;
  };

  /**
   * Normaliza palavras reconhecidas pelo OCR.
   * Aceita {text, bbox:{x0,y0,x1,y1}} ou {text,x0,y0,x1,y1}. Descarta vazias e caixas inválidas,
   * e limita as coordenadas à área da imagem (w x h), quando informada.
   */
  Core.normalizeOcrWords = function (raw, w, h) {
    const maxW = w || Infinity, maxH = h || Infinity;
    const out = [];
    for (const r of raw || []) {
      const text = String(r.text || '').replace(/\s+/g, ' ').trim();
      if (!text) continue;
      const b = r.bbox || r;
      const x0 = Math.max(0, +b.x0), y0 = Math.max(0, +b.y0);
      const x1 = Math.min(maxW, +b.x1), y1 = Math.min(maxH, +b.y1);
      if (!(x1 > x0 && y1 > y0)) continue;
      out.push({ text, x0: +x0.toFixed(1), y0: +y0.toFixed(1), x1: +x1.toFixed(1), y1: +y1.toFixed(1) });
    }
    return out;
  };

  /**
   * Remoção de sombras e manchas de fundo ("borracha inteligente").
   * Estima o fundo (papel) com o máximo por célula de `cell` px, interpolado de forma bilinear,
   * e normaliza cada canal: c * 255 / fundo. Texto escuro permanece escuro.
   */
  Core.removeShadows = function (rgba, w, h, cell, gain, robust) {
    cell = cell || 16;
    gain = gain || 1;
    const gw = Math.ceil(w / cell), gh = Math.ceil(h / cell);
    const bg = new Float32Array(gw * gh * 3);
    // robust: usa o percentil 70 da célula (ignora picos de ruído); senão, o máximo (comportamento antigo)
    const buf = robust ? new Uint8Array(cell * cell) : null;
    for (let gy = 0; gy < gh; gy++) {
      for (let gx = 0; gx < gw; gx++) {
        const mx = [0, 0, 0];
        const y1 = Math.min(h, (gy + 1) * cell), x1 = Math.min(w, (gx + 1) * cell);
        const k = (gy * gw + gx) * 3;
        if (robust) {
          for (let c = 0; c < 3; c++) {
            let m = 0;
            for (let y = gy * cell; y < y1; y++) for (let x = gx * cell; x < x1; x++) buf[m++] = rgba[(y * w + x) * 4 + c];
            const sorted = buf.subarray(0, m).sort();
            bg[k + c] = sorted[Math.floor(m * 0.7)];
          }
          continue;
        }
        for (let y = gy * cell; y < y1; y++) {
          for (let x = gx * cell; x < x1; x++) {
            const i = (y * w + x) * 4;
            if (rgba[i] > mx[0]) mx[0] = rgba[i];
            if (rgba[i + 1] > mx[1]) mx[1] = rgba[i + 1];
            if (rgba[i + 2] > mx[2]) mx[2] = rgba[i + 2];
          }
        }
        bg[k] = mx[0]; bg[k + 1] = mx[1]; bg[k + 2] = mx[2];
      }
    }
    const out = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      const fy = Math.min(gh - 1, Math.max(0, (y + 0.5) / cell - 0.5));
      const gy0 = Math.floor(fy), gy1 = Math.min(gh - 1, gy0 + 1), ty = fy - gy0;
      for (let x = 0; x < w; x++) {
        const fx = Math.min(gw - 1, Math.max(0, (x + 0.5) / cell - 0.5));
        const gx0 = Math.floor(fx), gx1 = Math.min(gw - 1, gx0 + 1), tx = fx - gx0;
        const o = (y * w + x) * 4;
        for (let c = 0; c < 3; c++) {
          const a = bg[(gy0 * gw + gx0) * 3 + c], b = bg[(gy0 * gw + gx1) * 3 + c];
          const d = bg[(gy1 * gw + gx0) * 3 + c], e = bg[(gy1 * gw + gx1) * 3 + c];
          const top = a * (1 - tx) + b * tx, bot = d * (1 - tx) + e * tx;
          const base = Math.max(1, top * (1 - ty) + bot * ty);
          const v = rgba[o + c] * 255 * gain / base;
          out[o + c] = v > 255 ? 255 : v + 0.5;
        }
        out[o + 3] = 255;
      }
    }
    return { data: out, w, h };
  };

  /**
   * Binarização adaptativa: cada pixel é comparado com a média de uma janela local
   * (imagem integral). Sombras deixam de virar preto, e o texto continua escuro.
   * gray: Uint8Array de tons de cinza. Saída: Uint8Array com 0 ou 255.
   */
  Core.adaptiveBinarize = function (gray, w, h, radius, C) {
    radius = radius || Math.max(8, Math.round(Math.min(w, h) / 30));
    C = C == null ? 12 : C;
    const W1 = w + 1;
    const integ = new Float64Array(W1 * (h + 1));
    for (let y = 0; y < h; y++) {
      let row = 0;
      for (let x = 0; x < w; x++) {
        row += gray[y * w + x];
        integ[(y + 1) * W1 + (x + 1)] = integ[y * W1 + (x + 1)] + row;
      }
    }
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - radius), y1 = Math.min(h - 1, y + radius);
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - radius), x1 = Math.min(w - 1, x + radius);
        const area = (x1 - x0 + 1) * (y1 - y0 + 1);
        const sum = integ[(y1 + 1) * W1 + (x1 + 1)] - integ[y0 * W1 + (x1 + 1)]
          - integ[(y1 + 1) * W1 + x0] + integ[y0 * W1 + x0];
        out[y * w + x] = gray[y * w + x] * area > sum - C * area ? 255 : 0;
      }
    }
    return out;
  };

  /**
   * Filtros de digitalização: 'original' | 'gray' | 'bw' | 'contrast'.
   * - gray: tons de cinza.
   * - bw: preto e branco por limiar de Otsu.
   * - contrast: ajuste de níveis entre os percentis 1% e 99% (cor preservada).
   */
  Core.applyFilter = function (rgba, w, h, mode, opts) {
    const n = w * h;
    const out = new Uint8ClampedArray(n * 4);
    if (mode === 'original' || !mode) { out.set(rgba.subarray ? rgba.subarray(0, n * 4) : rgba); return { data: out, w, h }; }
    if (mode === 'auto') {
      // Iluminação corrigida, papel branco e tinta mais escura (curva gama no canal).
      // O papel (255) permanece branco; só os tons médios e escuros são reforçados.
      const cell = Math.max(12, Math.round(Math.min(w, h) / 60));
      const clean = Core.despeckle(rgba, w, h);
      const flat = Core.removeShadows(clean.data, w, h, cell, 1.12, true);
      const wb = Core.paperWhiteBalance(flat.data, w, h);
      const lut = new Uint8ClampedArray(256);
      for (let v = 0; v < 256; v++) lut[v] = 255 * Math.pow(v / 255, 1.8) + 0.5;
      const toned = new Uint8ClampedArray(n * 4);
      for (let i = 0; i < n * 4; i += 4) {
        toned[i] = lut[wb.data[i]];
        toned[i + 1] = lut[wb.data[i + 1]];
        toned[i + 2] = lut[wb.data[i + 2]];
        toned[i + 3] = 255;
      }
      const amount = opts && opts.sharpen != null ? opts.sharpen : 0.6;
      return Core.sharpen(toned, w, h, amount, 6);
    }
    if (mode === 'bw') {
      const clean = Core.despeckle(rgba, w, h);
      const flat = Core.removeShadows(clean.data, w, h, Math.max(12, Math.round(Math.min(w, h) / 60)), 1.0, true);
      const g = Core.toGray(flat.data, w, h);
      const bin = Core.adaptiveBinarize(g, w, h);
      for (let j = 0, o = 0; j < n; j++, o += 4) {
        out[o] = out[o + 1] = out[o + 2] = bin[j];
        out[o + 3] = 255;
      }
      return { data: out, w, h };
    }
    const gray = Core.toGray(rgba, w, h);
    if (mode === 'gray' || mode === 'bw') {
      const t = mode === 'bw' ? Core.otsuThreshold(gray) : -1;
      for (let j = 0, o = 0; j < n; j++, o += 4) {
        const v = mode === 'bw' ? (gray[j] > t ? 255 : 0) : gray[j];
        out[o] = out[o + 1] = out[o + 2] = v;
        out[o + 3] = 255;
      }
      return { data: out, w, h };
    }
    if (mode === 'contrast') {
      const hist = new Array(256).fill(0);
      for (let j = 0; j < n; j++) hist[gray[j]]++;
      let acc = 0, lo = 0, hi = 255;
      for (let t = 0; t < 256; t++) { acc += hist[t]; if (acc >= n * 0.01) { lo = t; break; } }
      acc = 0;
      for (let t = 0; t < 256; t++) { acc += hist[t]; if (acc >= n * 0.99) { hi = t; break; } }
      const scale = 255 / Math.max(1, hi - lo);
      for (let i = 0; i < n * 4; i += 4) {
        for (let c = 0; c < 3; c++) {
          const v = (rgba[i + c] - lo) * scale;
          out[i + c] = v < 0 ? 0 : v > 255 ? 255 : v + 0.5;
        }
        out[i + 3] = 255;
      }
      return { data: out, w, h };
    }
    throw new Error('Filtro desconhecido: ' + mode);
  };

  /**
   * Compõe frente e verso de um documento de identidade em uma única página (um sobre o outro),
   * sobre fundo branco, com margens iguais. Entrada e saída: { data (RGBA), w, h }.
   */
  Core.composeIdentitySheet = function (front, back, margin) {
    margin = margin == null ? 24 : margin;
    const W = Math.max(front.w, back.w) + margin * 2;
    const H = front.h + back.h + margin * 3;
    const out = new Uint8ClampedArray(W * H * 4).fill(255);
    const blit = (src, ox, oy) => {
      for (let y = 0; y < src.h; y++) {
        const si = y * src.w * 4;
        const di = ((oy + y) * W + ox) * 4;
        out.set(src.data.subarray(si, si + src.w * 4), di);
      }
    };
    blit(front, margin, margin);
    blit(back, margin, margin * 2 + front.h);
    for (let i = 3; i < out.length; i += 4) out[i] = 255;
    return { data: out, w: W, h: H };
  };

  /**
   * Restauração de foto (classica, offline):
   * 1) equilíbrio de branco pelo princípio do "mundo cinza" (corrige dominante de cor);
   * 2) remoção de poeira: pixels isolados muito diferentes da mediana 3x3 são corrigidos;
   * 3) ajuste de níveis entre os percentis 0,5% e 99,5%;
   * 4) nitidez por máscara de desfoque (unsharp mask leve).
   */
  Core.restorePhoto = function (rgba, w, h) {
    const n = w * h;
    const out = new Uint8ClampedArray(n * 4);
    out.set(rgba.subarray(0, n * 4));

    // 1) equilíbrio de branco
    let sr = 0, sg = 0, sb = 0;
    for (let i = 0; i < n * 4; i += 4) { sr += out[i]; sg += out[i + 1]; sb += out[i + 2]; }
    const mr = sr / n, mg = sg / n, mb = sb / n, mean = (mr + mg + mb) / 3 || 1;
    const gain = [mean / (mr || 1), mean / (mg || 1), mean / (mb || 1)].map((g) => Math.min(1.4, Math.max(0.7, g)));
    for (let i = 0; i < n * 4; i += 4) {
      for (let c = 0; c < 3; c++) {
        const v = out[i + c] * gain[c];
        out[i + c] = v > 255 ? 255 : v + 0.5;
      }
    }

    // luminância para decisões (poeira, níveis, nitidez)
    const L = new Float32Array(n);
    for (let j = 0, i = 0; j < n; j++, i += 4) L[j] = 0.299 * out[i] + 0.587 * out[i + 1] + 0.114 * out[i + 2];

    // 2) poeira: mediana 3x3 de luminância; corrige pixels com desvio grande
    const med = new Float32Array(n);
    const win = new Float32Array(9);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let k = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = Math.min(h - 1, Math.max(0, y + dy));
          for (let dx = -1; dx <= 1; dx++) {
            const xx = Math.min(w - 1, Math.max(0, x + dx));
            win[k++] = L[yy * w + xx];
          }
        }
        win.sort();
        med[y * w + x] = win[4];
      }
    }
    for (let j = 0; j < n; j++) {
      const diff = L[j] - med[j];
      if (Math.abs(diff) > 45 && L[j] > 1) {
        const ratio = med[j] / L[j];
        const o = j * 4;
        for (let c = 0; c < 3; c++) {
          const v = out[o + c] * ratio;
          out[o + c] = v > 255 ? 255 : v + 0.5;
        }
        L[j] = med[j];
      }
    }

    // 3) níveis pelos percentis 0,5% e 99,5%
    const hist = new Uint32Array(256);
    for (let j = 0; j < n; j++) hist[Math.min(255, Math.max(0, Math.round(L[j])))]++;
    let acc = 0, lo = 0, hi = 255;
    for (let t = 0; t < 256; t++) { acc += hist[t]; if (acc >= n * 0.005) { lo = t; break; } }
    acc = 0;
    for (let t = 0; t < 256; t++) { acc += hist[t]; if (acc >= n * 0.995) { hi = t; break; } }
    // Faixa muito estreita (imagem quase uniforme): não esticar, senão o ruído vira contraste.
    if (hi - lo >= 32) {
      const scale = 255 / (hi - lo);
      for (let i = 0; i < n * 4; i += 4) {
        for (let c = 0; c < 3; c++) {
          const v = (out[i + c] - lo) * scale;
          out[i + c] = v < 0 ? 0 : v > 255 ? 255 : v + 0.5;
        }
      }
    }

    // 4) nitidez: detalhe = luminância - desfoque 3x3 (média), aplicado nos canais
    const L2 = new Float32Array(n);
    for (let j = 0, i = 0; j < n; j++, i += 4) L2[j] = 0.299 * out[i] + 0.587 * out[i + 1] + 0.114 * out[i + 2];
    const amount = 0.6;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let sum = 0, cnt = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= w) continue;
            sum += L2[yy * w + xx]; cnt++;
          }
        }
        const j = y * w + x;
        const detail = L2[j] - sum / cnt;
        const o = j * 4;
        for (let c = 0; c < 3; c++) {
          const v = out[o + c] + amount * detail;
          out[o + c] = v < 0 ? 0 : v > 255 ? 255 : v + 0.5;
        }
      }
    }
    for (let i = 3; i < n * 4; i += 4) out[i] = 255;
    return { data: out, w, h };
  };

  /**
   * Divide uma página dupla (livro aberto) em duas, pela lombada.
   * A lombada é a coluna mais escura no miolo da imagem (30% a 70%), suavizada.
   * Se não houver vale claro, divide ao meio. Retorna { left, right } (RGBA).
   */
  Core.splitSpread = function (rgba, w, h) {
    const n = w * h;
    const colMean = new Float32Array(w);
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let y = 0; y < h; y++) {
        const i = (y * w + x) * 4;
        s += 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
      }
      colMean[x] = s / h;
    }
    const k = 5, sm = new Float32Array(w);
    for (let x = 0; x < w; x++) {
      let s = 0, c = 0;
      for (let d = -k; d <= k; d++) { const xx = x + d; if (xx >= 0 && xx < w) { s += colMean[xx]; c++; } }
      sm[x] = s / c;
    }
    const x0 = Math.floor(w * 0.3), x1 = Math.ceil(w * 0.7);
    let gutter = Math.round(w / 2), best = Infinity;
    for (let x = x0; x <= x1; x++) if (sm[x] < best) { best = sm[x]; gutter = x; }
    // só aceita a lombada se ela for claramente mais escura que as páginas
    let pageMean = 0, pc = 0;
    for (let x = 0; x < w; x++) if (x < x0 || x > x1) { pageMean += sm[x]; pc++; }
    pageMean /= Math.max(1, pc);
    if (pageMean - best < 12) gutter = Math.round(w / 2);

    // Expande a faixa da lombada enquanto as colunas continuarem abaixo da metade do vale.
    let bandL = gutter, bandR = gutter;
    if (pageMean - best >= 12) {
      const thr = (pageMean + best) / 2;
      while (bandL > 0 && sm[bandL - 1] < thr) bandL--;
      while (bandR < w - 1 && sm[bandR + 1] < thr) bandR++;
    }
    const leftW = Math.max(1, bandL);
    const rightStart = Math.min(w - 1, bandR + 1);
    const rightW = Math.max(1, w - rightStart);
    const cut = (x0c, wc) => {
      const out = new Uint8ClampedArray(wc * h * 4);
      for (let y = 0; y < h; y++) {
        out.set(rgba.subarray((y * w + x0c) * 4, (y * w + x0c + wc) * 4), y * wc * 4);
      }
      return { data: out, w: wc, h };
    };
    return { left: cut(0, leftW), right: cut(rightStart, rightW), gutter };
  };

  /**
   * Converte um toque/clique (coordenadas do elemento) para coordenadas normalizadas (0..1)
   * do quadro de vídeo, considerando o modo "contain" (letterbox) do elemento de vídeo.
   * Retorna null se o toque estiver fora do quadro de vídeo.
   */
  Core.tapToVideoNormalized = function (px, py, cw, ch, vw, vh) {
    if (!cw || !ch || !vw || !vh) return null;
    const s = Math.min(cw / vw, ch / vh);
    const ox = (cw - vw * s) / 2, oy = (ch - vh * s) / 2;
    const vx = (px - ox) / s, vy = (py - oy) / s;
    if (vx < 0 || vy < 0 || vx > vw || vy > vh) return null;
    return { x: vx / vw, y: vy / vh };
  };

  /** Escala um quadrilátero de um sistema de coordenadas para outro (ex.: quadro de vídeo -> foto). */
  Core.scaleQuad = function (quad, sx, sy) {
    return quad.map((p) => [p[0] * sx, p[1] * sy]);
  };

  /** Moldura-guia centralizada (margem relativa), usada antes de existir detecção. */
  Core.guideRect = function (w, h, margin) {
    const m = margin == null ? 0.08 : margin;
    return { x: w * m, y: h * m, w: w * (1 - 2 * m), h: h * (1 - 2 * m) };
  };

  /**
   * Classifica uma câmera pelo rótulo (frontal/traseira) e, quando disponíveis, pelas
   * capacidades reais do sensor (zoom e distância mínima de foco).
   * Retorna { facing: 'front'|'back'|'unknown', kind: 'front'|'main'|'wide'|'tele'|'macro'|'back' }.
   * Sem capacidades conhecidas, a câmera traseira fica como 'back' (nome genérico).
   */
  Core.classifyCamera = function (label, caps) {
    const l = String(label || '').toLowerCase();
    const facing = /front|frontal|user/.test(l) ? 'front' : /back|traseira|environment/.test(l) ? 'back' : 'unknown';
    if (facing === 'front') return { facing, kind: 'front' };
    if (!caps) return { facing, kind: 'back' };
    const z = caps.zoom;
    const fd = caps.focusDistance;
    if (fd && typeof fd.min === 'number' && fd.min > 0 && fd.min < 0.12) return { facing: 'back', kind: 'macro' };
    if (z && typeof z.min === 'number' && z.min < 1) return { facing: 'back', kind: 'wide' };
    if (z && typeof z.max === 'number' && z.max >= 2) return { facing: 'back', kind: 'tele' };
    return { facing: 'back', kind: 'main' };
  };

  /**
   * Remoção de poeira e pontos isolados (ruído do sensor) sem apagar traços finos:
   * só altera um pixel quando ele é mais escuro (ou mais claro) que TODOS os 8 vizinhos
   * por uma margem. Traços de texto, com vizinhos escuros, são preservados.
   */
  Core.despeckle = function (rgba, w, h, margin) {
    margin = margin == null ? 22 : margin;
    const n = w * h;
    const out = new Uint8ClampedArray(n * 4);
    out.set(rgba.subarray(0, n * 4));
    const nb = new Float32Array(8);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const j = y * w + x, o = j * 4;
        for (let c = 0; c < 3; c++) {
          let k = 0;
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
            if (dx || dy) nb[k++] = rgba[((y + dy) * w + (x + dx)) * 4 + c];
          }
          let mn = Infinity, mx = -Infinity;
          for (let t = 0; t < 8; t++) { if (nb[t] < mn) mn = nb[t]; if (nb[t] > mx) mx = nb[t]; }
          const v = rgba[o + c];
          if (v < mn - margin || v > mx + margin) {
            // mediana dos 8 vizinhos (média dos dois valores centrais)
            const sorted = Array.from(nb).sort((p, q) => p - q);
            out[o + c] = (sorted[3] + sorted[4]) / 2 + 0.5;
          }
        }
      }
    }
    return { data: out, w, h };
  };

  /**
   * Equilíbrio de branco pelo papel: usa só os pixels claros (o papel), não a imagem inteira.
   * Corrige a dominante de cor da luz ambiente sem distorcer a tinta. Ganhos limitados.
   */
  Core.paperWhiteBalance = function (rgba, w, h) {
    const n = w * h;
    const L = new Float32Array(n);
    for (let j = 0, i = 0; j < n; j++, i += 4) L[j] = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
    const sorted = Float32Array.from(L).sort();
    const thr = sorted[Math.floor(n * 0.6)];
    let sr = 0, sg = 0, sb = 0, cnt = 0;
    for (let j = 0, i = 0; j < n; j++, i += 4) {
      if (L[j] >= thr) { sr += rgba[i]; sg += rgba[i + 1]; sb += rgba[i + 2]; cnt++; }
    }
    const out = new Uint8ClampedArray(n * 4);
    out.set(rgba.subarray(0, n * 4));
    if (!cnt) return { data: out, w, h };
    const mr = sr / cnt, mg = sg / cnt, mb = sb / cnt;
    const mean = (mr + mg + mb) / 3 || 1;
    const gain = [mean / (mr || 1), mean / (mg || 1), mean / (mb || 1)].map((g) => Math.min(1.25, Math.max(0.8, g)));
    for (let i = 0; i < n * 4; i += 4) {
      for (let c = 0; c < 3; c++) {
        const v = out[i + c] * gain[c];
        out[i + c] = v > 255 ? 255 : v + 0.5;
      }
    }
    return { data: out, w, h };
  };

  /**
   * Nitidez com limiar: realça só bordas reais (|detalhe| acima de threshold).
   * Evita amplificar o ruído dos fundos lisos. amount: 0 a 1.
   */
  Core.sharpen = function (rgba, w, h, amount, threshold) {
    const n = w * h;
    const out = new Uint8ClampedArray(n * 4);
    out.set(rgba.subarray(0, n * 4));
    if (!amount) return { data: out, w, h };
    threshold = threshold == null ? 6 : threshold;
    const L = new Float32Array(n);
    for (let j = 0, i = 0; j < n; j++, i += 4) L[j] = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const j = y * w + x;
        let sum = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) sum += L[j + dy * w + dx];
        const detail = L[j] - sum / 9;
        if (Math.abs(detail) < threshold) continue;
        const o = j * 4;
        for (let c = 0; c < 3; c++) {
          const v = out[o + c] + amount * detail;
          out[o + c] = v < 0 ? 0 : v > 255 ? 255 : v + 0.5;
        }
      }
    }
    return { data: out, w, h };
  };

  /** Rotaciona a imagem em torno do centro (bilinear, mesmo tamanho, fundo branco). */
  Core.rotate = function (rgba, w, h, deg) {
    const rad = deg * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad);
    const cx = (w - 1) / 2, cy = (h - 1) / 2;
    const out = new Uint8ClampedArray(w * h * 4).fill(255);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = x - cx, dy = y - cy;
        const sx = cos * dx + sin * dy + cx, sy = -sin * dx + cos * dy + cy;
        if (sx < 0 || sy < 0 || sx > w - 1 || sy > h - 1) continue;
        const x0 = Math.floor(sx), y0 = Math.floor(sy);
        const x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
        const fx = sx - x0, fy = sy - y0;
        const o = (y * w + x) * 4;
        for (let c = 0; c < 3; c++) {
          const top = rgba[(y0 * w + x0) * 4 + c] * (1 - fx) + rgba[(y0 * w + x1) * 4 + c] * fx;
          const bot = rgba[(y1 * w + x0) * 4 + c] * (1 - fx) + rgba[(y1 * w + x1) * 4 + c] * fx;
          out[o + c] = top * (1 - fy) + bot * fy + 0.5;
        }
        out[o + 3] = 255;
      }
    }
    return { data: out, w, h };
  };

  /**
   * Estima a inclinação do texto (em graus) pelo perfil de projeção: o ângulo que
   * concentra mais tinta em linhas nítidas (maior variância do perfil) é o das linhas.
   */
  Core.estimateSkew = function (rgba, w, h, maxDeg) {
    maxDeg = maxDeg || 8;
    const s = Math.min(1, 360 / Math.max(w, h));
    const sw = Math.max(2, Math.round(w * s)), sh = Math.max(2, Math.round(h * s));
    const g = new Float32Array(sw * sh);
    for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
      const sx = Math.min(w - 1, Math.floor(x / s)), sy = Math.min(h - 1, Math.floor(y / s));
      const i = (sy * w + sx) * 4;
      g[y * sw + x] = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
    }
    const bytes = new Uint8Array(sw * sh);
    for (let k = 0; k < bytes.length; k++) bytes[k] = Math.round(g[k]);
    const thr = Core.otsuThreshold(bytes); // separa tinta do papel
    const inkX = [], inkY = [];
    for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
      if (g[y * sw + x] < thr) { inkX.push(x - sw / 2); inkY.push(y - sh / 2); }
    }
    if (inkX.length < 30) return 0;
    const bins = sw + sh + 4, off = bins / 2;
    let best = 0, bestVar = -1;
    for (let a = -maxDeg; a <= maxDeg; a += 0.25) {
      const rad = a * Math.PI / 180, c = Math.cos(rad), sn = Math.sin(rad);
      const prof = new Float64Array(bins);
      for (let k = 0; k < inkX.length; k++) {
        const r = Math.round(-inkX[k] * sn + inkY[k] * c + off);
        if (r >= 0 && r < bins) prof[r]++;
      }
      let mean = 0; for (let b = 0; b < bins; b++) mean += prof[b];
      mean /= bins;
      let v = 0; for (let b = 0; b < bins; b++) v += (prof[b] - mean) * (prof[b] - mean);
      if (v > bestVar) { bestVar = v; best = a; }
    }
    return best;
  };

  /** Corrige a inclinação se for relevante (>= 0,3 graus). Retorna a imagem endireitada. */
  Core.deskew = function (rgba, w, h) {
    const angle = Core.estimateSkew(rgba, w, h);
    if (Math.abs(angle) < 0.3) return { data: rgba, w, h, angle: 0 };
    const r = Core.rotate(rgba, w, h, -angle);
    return { data: r.data, w, h, angle };
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Core;
  else root.Core = Core;
})(typeof self !== 'undefined' ? self : this);
