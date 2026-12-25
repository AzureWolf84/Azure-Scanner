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
  /** Marca d'água diagonal, em cinza claro, no centro da página (ASCII; acentos viram '?'). */
  Core.watermarkOps = function (text, wPt, hPt) {
    const t = String(text).replace(/[^\x20-\x7e]/g, '?').replace(/[\\()]/g, '\\$&');
    const fs = Math.max(20, Math.round(Math.min(wPt, hPt) / 9));
    const c = Math.SQRT1_2, s = Math.SQRT1_2;
    const x = wPt / 2 - 0.25 * fs * t.length * c, y = hPt / 2 - 0.25 * fs * t.length * s;
    return 'q BT /F1 ' + fs + ' Tf 0.75 g ' + c.toFixed(4) + ' ' + s.toFixed(4) + ' ' + (-s).toFixed(4) + ' ' + c.toFixed(4) +
      ' ' + x.toFixed(2) + ' ' + y.toFixed(2) + ' Tm (' + t + ') Tj ET Q';
  };

  /**
   * Fase 1 do PDF: descreve os objetos (sem escrever bytes).
   * Cada objeto é {num, dict} (texto) ou {num, stream: true, extra, data} (fluxo com bytes).
   */
  Core.pdfLayout = function (pages) {
    if (!pages || !pages.length) throw new Error('Nenhuma página');
    const n = pages.length;
    const hasText = pages.some((p) => (p.words && p.words.length) || p.watermark || p.extra);
    const fontNum = 2 + n * 3 + 1;
    const objs = [];
    objs.push({ num: 1, dict: '<< /Type /Catalog /Pages 2 0 R >>' });
    const kids = pages.map((_, i) => (3 + i * 3) + ' 0 R').join(' ');
    objs.push({ num: 2, dict: '<< /Type /Pages /Kids [' + kids + '] /Count ' + n + ' >>' });

    pages.forEach((p, i) => {
      const pageNum = 3 + i * 3, contentNum = pageNum + 1, imgNum = pageNum + 2;
      const wPt = +(p.w * 0.75).toFixed(2), hPt = +(p.h * 0.75).toFixed(2);
      const withText = !!(p.words && p.words.length);
      const useFont = withText || !!p.watermark || !!p.extra;
      const fontRes = useFont ? ' /Font << /F1 ' + fontNum + ' 0 R >>' : '';
      objs.push({ num: pageNum, dict: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + wPt + ' ' + hPt + '] ' +
        '/Resources << /XObject << /Im' + i + ' ' + imgNum + ' 0 R >>' + fontRes + ' >> /Contents ' + contentNum + ' 0 R >>' });

      let content = 'q ' + wPt + ' 0 0 ' + hPt + ' 0 0 cm /Im' + i + ' Do Q';
      if (withText) content += '\n' + textOps(p.words, hPt);
      if (p.watermark) content += '\n' + Core.watermarkOps(p.watermark, wPt, hPt);
      if (p.extra) content += '\n' + p.extra; // operadores já prontos (texto invisível, marca d'água) de um PDF do app
      objs.push({ num: contentNum, stream: true, extra: '', data: strBytes(content) });

      objs.push({ num: imgNum, stream: true,
        extra: '/Type /XObject /Subtype /Image /Width ' + p.w + ' /Height ' + p.h +
          ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode',
        data: p.jpeg });
    });

    if (hasText) objs.push({ num: fontNum, dict: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>' });
    return { objs, hasText, n, fontNum };
  };

  /**
   * Extrai as páginas de um PDF gerado por este app: cada página é um JPEG (DCTDecode)
   * desenhado na página inteira, na ordem dos objetos. Devolve [{w, h, jpeg}] ou null
   * se o PDF não seguir esse formato ou estiver criptografado (o JPEG não começa com FF D8).
   * Serve para o visualizador interno: o Chrome do Android não exibe PDF dentro da página.
   */
  Core.extractPdfJpegs = function (bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let txt = '';
    for (let i = 0; i < u8.length; i += 65536) txt += String.fromCharCode.apply(null, u8.subarray(i, Math.min(u8.length, i + 65536)));
    if (txt.indexOf('/Encrypt') >= 0) return null;
    const out = [];
    const re = /<<[^>]*?\/Subtype \/Image[^>]*?\/Width (\d+) \/Height (\d+)[^>]*?\/Filter \/DCTDecode[^>]*?\/Length (\d+) >>\nstream\n/g;
    let m;
    while ((m = re.exec(txt))) {
      const start = m.index + m[0].length, len = +m[3];
      if (start + len > u8.length) return null;
      const jpeg = u8.subarray(start, start + len);
      if (jpeg[0] !== 0xFF || jpeg[1] !== 0xD8) return null;
      out.push({ w: +m[1], h: +m[2], jpeg });
      re.lastIndex = start + len;
    }
    return out.length ? out : null;
  };

  /**
   * Fase 2 do PDF: escreve os objetos, a tabela xref e o trailer.
   * opts (opcional): {id: hexString, encryptNum: número do dicionário /Encrypt}.
   */
  Core.pdfSerialize = function (layout, opts) {
    const chunks = [];
    let len = 0;
    const offsets = [];
    const push = (b) => { chunks.push(b); len += b.length; };
    const pushStr = (s) => push(strBytes(s));
    // AESV3 (AES-256, R6) só existe a partir do PDF 2.0 (ISO 32000-2); sem senha mantém 1.4
    pushStr((opts && opts.encryptNum ? '%PDF-2.0' : '%PDF-1.4') + '\n%\xE2\xE3\xCF\xD3\n');
    let maxNum = 0;
    for (const o of layout.objs) {
      maxNum = Math.max(maxNum, o.num);
      offsets[o.num] = len;
      if (o.stream) {
        pushStr(o.num + ' 0 obj\n<< ' + (o.extra ? o.extra + ' ' : '') + '/Length ' + o.data.length + ' >>\nstream\n');
        push(o.data);
        pushStr('\nendstream\nendobj\n');
      } else {
        pushStr(o.num + ' 0 obj\n' + o.dict + '\nendobj\n');
      }
    }
    const xrefPos = len;
    let xref = 'xref\n0 ' + (maxNum + 1) + '\n0000000000 65535 f \n';
    for (let num = 1; num <= maxNum; num++) {
      xref += String(offsets[num]).padStart(10, '0') + ' 00000 n \n';
    }
    pushStr(xref);
    const enc = opts && opts.encryptNum ? ' /Encrypt ' + opts.encryptNum + ' 0 R /ID [<' + opts.id + '> <' + opts.id + '>]' : '';
    pushStr('trailer\n<< /Size ' + (maxNum + 1) + ' /Root 1 0 R' + enc + ' >>\nstartxref\n' + xrefPos + '\n%%EOF\n');

    const out = new Uint8Array(len);
    let pos = 0;
    for (const c of chunks) { out.set(c, pos); pos += c.length; }
    return out;
  };

  /** PDF sem criptografia (mesmo conteúdo de antes da refatoração). */
  Core.buildPdf = function (pages) {
    return Core.pdfSerialize(Core.pdfLayout(pages));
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
            // mediana dos 8 vizinhos (média dos dois valores centrais); ordenação por inserção (8 valores)
            for (let i = 1; i < 8; i++) {
              const key = nb[i];
              let p = i - 1;
              while (p >= 0 && nb[p] > key) { nb[p + 1] = nb[p]; p--; }
              nb[p + 1] = key;
            }
            out[o + c] = (nb[3] + nb[4]) / 2 + 0.5;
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
    // limiar de 60% por histograma (256 faixas): uma passada, sem ordenar todos os pixels
    const BINS = 4096; // 16 subdivisões por nível de luminância: erro de no máximo 1/16 de nível
    const hist = new Uint32Array(BINS);
    for (let j = 0; j < n; j++) hist[Math.min(BINS - 1, Math.max(0, Math.round(L[j] * 16)))]++;
    const target = Math.floor(n * 0.6);
    let acc = 0, thrBin = BINS - 1;
    for (let b = 0; b < BINS; b++) { acc += hist[b]; if (acc > target) { thrBin = b; break; } }
    const thr = thrBin / 16;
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

  /**
   * Detecção de quadrilátero por bordas e transformada de Hough (folhas e caixas/objetos).
   * 1) bordas (Sobel) em imagem reduzida; 2) Hough: linhas com mais votos;
   * 3) escolhe duas famílias (quase horizontais e quase verticais) e a combinação de 4 cantos
   * convexa, dentro da imagem, com maior pontuação (votos x área). Retorna [TL,TR,BR,BL] ou null.
   */
  Core._detectPass = function (rgba, w, h, flatten) {
    const s = Math.min(1, 320 / Math.max(w, h));
    const sw = Math.max(8, Math.round(w * s)), sh = Math.max(8, Math.round(h * s));
    const g = new Float32Array(sw * sh);
    for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
      const sx = Math.min(w - 1, Math.floor(x / s)), sy = Math.min(h - 1, Math.floor(y / s));
      const i = (sy * w + sx) * 4;
      g[y * sw + x] = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
    }
    // normaliza a iluminação: divide pelo fundo estimado (média em janela grande).
    // Sombras suaves desaparecem e não criam bordas falsas; bordas reais do papel continuam.
    if (flatten) {
      const R = Math.max(4, Math.round(Math.min(sw, sh) / 6));
      const W1 = sw + 1, integ = new Float64Array(W1 * (sh + 1));
      for (let y = 0; y < sh; y++) {
        let row = 0;
        for (let x = 0; x < sw; x++) { row += g[y * sw + x]; integ[(y + 1) * W1 + (x + 1)] = integ[y * W1 + (x + 1)] + row; }
      }
      const flat = new Float32Array(sw * sh);
      for (let y = 0; y < sh; y++) {
        const y0 = Math.max(0, y - R), y1 = Math.min(sh - 1, y + R);
        for (let x = 0; x < sw; x++) {
          const x0 = Math.max(0, x - R), x1 = Math.min(sw - 1, x + R);
          const area = (x1 - x0 + 1) * (y1 - y0 + 1);
          const sum = integ[(y1 + 1) * W1 + (x1 + 1)] - integ[y0 * W1 + (x1 + 1)] - integ[(y1 + 1) * W1 + x0] + integ[y0 * W1 + x0];
          flat[y * sw + x] = (g[y * sw + x] / (sum / area + 1)) * 160;
        }
      }
      for (let k = 0; k < g.length; k++) g[k] = flat[k];
    }
    // suavização 3x3 para reduzir ruído antes das bordas
    const gb = new Float32Array(sw * sh);
    for (let y = 1; y < sh - 1; y++) for (let x = 1; x < sw - 1; x++) {
      let t = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) t += g[(y + dy) * sw + (x + dx)];
      gb[y * sw + x] = t / 9;
    }
    const mag = new Float32Array(sw * sh);
    const mags = [];
    for (let y = 1; y < sh - 1; y++) for (let x = 1; x < sw - 1; x++) {
      const j = y * sw + x;
      const gx = -gb[j - sw - 1] + gb[j - sw + 1] - 2 * gb[j - 1] + 2 * gb[j + 1] - gb[j + sw - 1] + gb[j + sw + 1];
      const gy = -gb[j - sw - 1] - 2 * gb[j - sw] - gb[j - sw + 1] + gb[j + sw - 1] + 2 * gb[j + sw] + gb[j + sw + 1];
      mag[j] = Math.hypot(gx, gy);
      mags.push(mag[j]);
    }
    const sortedM = Float32Array.from(mags).sort();
    // corte da borda: os 10% mais fortes, mas nunca acima de 45% do pico (p99). Em página densa
    // (texto, tabela) as bordas do texto passam de 10% da imagem e são mais fortes que a borda
    // da folha; sem o teto, a borda da folha ficava abaixo do corte e a folha não era detectada.
    const thr = Math.max(40, Math.min(sortedM[Math.floor(sortedM.length * 0.9)], 0.45 * sortedM[Math.floor(sortedM.length * 0.99)]));
    const ex = [], ey = [];
    const edgeMask = new Uint8Array(sw * sh);
    for (let y = 1; y < sh - 1; y++) for (let x = 1; x < sw - 1; x++) {
      if (mag[y * sw + x] >= thr) { ex.push(x); ey.push(y); edgeMask[y * sw + x] = 1; }
    }
    const sideContrast = (q, gray, W, H) => {
      const cx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4;
      let total = 0, n = 0;
      for (let side = 0; side < 4; side++) {
        const a = q[side], b = q[(side + 1) % 4];
        for (let k = 0; k < 20; k++) {
          const t = (k + 0.5) / 20;
          const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
          // normal para dentro e para fora, a 4 px
          let nx = -(b[1] - a[1]), ny = b[0] - a[0];
          const len = Math.hypot(nx, ny) || 1; nx /= len; ny /= len;
          if ((cx - x) * nx + (cy - y) * ny < 0) { nx = -nx; ny = -ny; }
          const xi = Math.round(x + nx * 4), yi = Math.round(y + ny * 4);
          const xo = Math.round(x - nx * 4), yo = Math.round(y - ny * 4);
          if (xi < 0 || yi < 0 || xi >= W || yi >= H || xo < 0 || yo < 0 || xo >= W || yo >= H) continue;
          total += Math.abs(gray[yi * W + xi] - gray[yo * W + xo]);
          n++;
        }
      }
      return n ? total / n : 0;
    };
    const support = (a, b) => {
      // fração de pontos ao longo do lado que têm borda real a até 2 px
      let hit = 0, n = 40;
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n;
        const x = Math.round(a[0] + (b[0] - a[0]) * t), y = Math.round(a[1] + (b[1] - a[1]) * t);
        let ok = false;
        for (let dy = -2; dy <= 2 && !ok; dy++) for (let dx = -2; dx <= 2 && !ok; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx >= 0 && yy >= 0 && xx < sw && yy < sh && edgeMask[yy * sw + xx]) ok = true;
        }
        if (ok) hit++;
      }
      return hit / n;
    };
    if (ex.length < 20) return null;

    // Hough: theta 0..179 graus, rho em pixels
    const rhoMax = Math.ceil(Math.hypot(sw, sh));
    const nRho = 2 * rhoMax + 1;
    const cosT = new Float32Array(180), sinT = new Float32Array(180);
    for (let t = 0; t < 180; t++) { cosT[t] = Math.cos(t * Math.PI / 180); sinT[t] = Math.sin(t * Math.PI / 180); }
    const acc = new Float32Array(180 * nRho);
    for (let k = 0; k < ex.length; k++) {
      const x = ex[k], y = ey[k];
      for (let t = 0; t < 180; t++) {
        const r = Math.round(x * cosT[t] + y * sinT[t]) + rhoMax;
        acc[t * nRho + r] += 1;
      }
    }
    // picos com supressão de vizinhança (linhas parecidas contam uma vez)
    const minVotes = Math.max(18, 0.35 * Math.min(sw, sh));
    const cells = [];
    for (let t = 0; t < 180; t++) for (let r = 0; r < nRho; r++) {
      const v = acc[t * nRho + r];
      if (v >= minVotes) cells.push([v, t, r]);
    }
    cells.sort((a, b) => b[0] - a[0]);
    const lines = [];
    for (const c of cells) {
      if (lines.length >= 140) break;
      let near = false;
      for (const l of lines) {
        const dt = Math.min(Math.abs(l.t - c[1]), 180 - Math.abs(l.t - c[1]));
        if (dt <= 2 && Math.abs(l.r - (c[2] - rhoMax)) <= 3) { near = true; break; }
      }
      if (!near) lines.push({ v: c[0], t: c[1], r: c[2] - rhoMax });
    }
    // famílias: horizontais (normal perto de 90°) e verticais (normal perto de 0° ou 180°)
    const onBorder = (l) => {
      const a = Math.abs(l.r);
      if (Math.min(l.t, Math.abs(180 - l.t)) <= 40) return a <= 4 || Math.abs(a - (sw - 1)) <= 4; // vertical
      return a <= 4 || Math.abs(a - (sh - 1)) <= 4; // horizontal
    };
    const usable = lines.filter((l) => !onBorder(l));
    // 12 candidatos por família: linhas de texto não podem tomar todas as vagas
    const H = usable.filter((l) => Math.abs(l.t - 90) <= 40).slice(0, 12);
    const V = usable.filter((l) => Math.min(l.t, Math.abs(180 - l.t)) <= 40).slice(0, 12);
    const inter = (a, b) => {
      const ta = a.t * Math.PI / 180, tb = b.t * Math.PI / 180;
      const ca = Math.cos(ta), sa = Math.sin(ta), cb = Math.cos(tb), sb = Math.sin(tb);
      const det = ca * sb - sa * cb;
      if (Math.abs(det) < 0.25) return null;
      const x = (a.r * sb - sa * b.r) / det;
      const y = (ca * b.r - a.r * cb) / det;
      return [x, y];
    };
    const minSep = 0.2 * Math.min(sw, sh);
    const cands = [];
    const minArea = 0.12 * sw * sh;
    for (let i = 0; i < H.length; i++) for (let j = i + 1; j < H.length; j++) {
      if (Math.abs(H[i].r - H[j].r) < minSep) continue;
      for (let k = 0; k < V.length; k++) for (let m = k + 1; m < V.length; m++) {
        if (Math.abs(V[k].r - V[m].r) < minSep) continue;
        const pts = [inter(H[i], V[k]), inter(H[i], V[m]), inter(H[j], V[k]), inter(H[j], V[m])];
        if (pts.some((p) => !p)) continue;
        // cantos não podem encostar na borda da imagem (1 px na escala de análise); contorno que sai da foto é descartado
        if (pts.some((p) => p[0] < 1 || p[0] > sw - 2 || p[1] < 1 || p[1] > sh - 2)) continue;
        // ordena em sentido horário a partir do canto superior esquerdo
        const cx = pts.reduce((a, p) => a + p[0], 0) / 4, cy = pts.reduce((a, p) => a + p[1], 0) / 4;
        const ord = pts.slice().sort((p, q) => Math.atan2(p[1] - cy, p[0] - cx) - Math.atan2(q[1] - cy, q[0] - cx));
        let start = 0;
        for (let q = 1; q < 4; q++) if (ord[q][0] + ord[q][1] < ord[start][0] + ord[start][1]) start = q;
        const quad = [0, 1, 2, 3].map((q) => ord[(start + q) % 4]);
        // convexo
        let sign = 0, convex = true;
        for (let q = 0; q < 4 && convex; q++) {
          const a = quad[q], b = quad[(q + 1) % 4], c = quad[(q + 2) % 4];
          const cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
          if (Math.abs(cr) < 1e-6) { convex = false; break; }
          const sg = Math.sign(cr);
          if (sign === 0) sign = sg; else if (sg !== sign) convex = false;
        }
        if (!convex) continue;
        let area = 0;
        for (let q = 0; q < 4; q++) { const a = quad[q], b = quad[(q + 1) % 4]; area += a[0] * b[1] - b[0] * a[1]; }
        area = Math.abs(area) / 2;
        if (area < minArea || area > 0.98 * sw * sh) continue;
        // nenhum lado pode ser uma faixa fina (evita falsos contornos de linhas de texto)
        const minSide = 0.15 * Math.min(sw, sh);
        if (quad.some((p, q) => Math.hypot(quad[(q + 1) % 4][0] - p[0], quad[(q + 1) % 4][1] - p[1]) < minSide)) continue;
        let sup = 0;
        for (let q = 0; q < 4; q++) sup += support(quad[q], quad[(q + 1) % 4]);
        sup /= 4;
        if (sup < 0.35) continue;
        // ângulos internos próximos de 90 graus (folhas e caixas são retangulares)
        let rectOk = true;
        for (let q = 0; q < 4 && rectOk; q++) {
          const a = quad[(q + 3) % 4], b = quad[q], c = quad[(q + 1) % 4];
          const v1 = [a[0] - b[0], a[1] - b[1]], v2 = [c[0] - b[0], c[1] - b[1]];
          const cos = (v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(...v1) * Math.hypot(...v2) + 1e-9);
          if (Math.abs(cos) > 0.5) rectOk = false; // |cos| > 0,5 = ângulo fora de 60..120 graus
        }
        if (!rectOk) continue;
        // contraste nas bordas: o lado de dentro do quadrilátero deve ser visivelmente diferente do lado de fora
        const contrast = sideContrast(quad, g, sw, sh);
        if (contrast < 18) continue;
        const score = (H[i].v + H[j].v + V[k].v + V[m].v) * Math.sqrt(area / (sw * sh)) * (0.5 + sup);
        cands.push({ quad, score });
      }
    }
    if (!cands.length) return null;
    // ordena pela pontuação e remove só candidatos quase idênticos (IoU por bounding box > 0,85)
    cands.sort((a, b) => b.score - a.score);
    const boxOf = (q) => [Math.min(...q.map((p) => p[0])), Math.min(...q.map((p) => p[1])), Math.max(...q.map((p) => p[0])), Math.max(...q.map((p) => p[1]))];
    const iou = (A, B) => {
      const ix = Math.max(0, Math.min(A[2], B[2]) - Math.max(A[0], B[0])), iy = Math.max(0, Math.min(A[3], B[3]) - Math.max(A[1], B[1]));
      const inter = ix * iy, ua = (A[2] - A[0]) * (A[3] - A[1]) + (B[2] - B[0]) * (B[3] - B[1]) - inter;
      return ua > 0 ? inter / ua : 0;
    };
    const kept = [];
    for (const c of cands) {
      const bx = boxOf(c.quad);
      if (kept.every((k) => iou(bx, k.box) <= 0.85)) kept.push({ quad: c.quad, score: c.score, box: bx });
      if (kept.length >= 8) break;
    }
    const f = 1 / s;
    return kept.map((k) => {
      const r = k.quad.map((p) => [p[0] * f, p[1] * f]);
      r.score = k.score;
      return r;
    });
  };

  /**
   * Detecção de quadrilátero: roda com e sem normalização de iluminação e
   * fica com o contorno de maior pontuação. Sombra forte e fundo limpo são tratados.
   */
  /** Todos os contornos plausíveis (sem duplicatas), do melhor para o pior. Cada um é [TL,TR,BR,BL]. */
  Core.detectQuads = function (rgba, w, h) {
    const all = [...(Core._detectPass(rgba, w, h, false) || []), ...(Core._detectPass(rgba, w, h, true) || [])];
    if (!all.length) return [];
    all.sort((x, y) => y.score - x.score);
    const boxOf = (q) => [Math.min(...q.map((p) => p[0])), Math.min(...q.map((p) => p[1])), Math.max(...q.map((p) => p[0])), Math.max(...q.map((p) => p[1]))];
    const iou = (A, B) => {
      const ix = Math.max(0, Math.min(A[2], B[2]) - Math.max(A[0], B[0])), iy = Math.max(0, Math.min(A[3], B[3]) - Math.max(A[1], B[1]));
      const inter = ix * iy, ua = (A[2] - A[0]) * (A[3] - A[1]) + (B[2] - B[0]) * (B[3] - B[1]) - inter;
      return ua > 0 ? inter / ua : 0;
    };
    const kept = [];
    for (const q of all) {
      const bx = boxOf(q);
      if (kept.every((k) => iou(bx, k.box) <= 0.85)) kept.push({ quad: q, box: bx });
    }
    return kept.map((k) => k.quad);
  };

  /** Contorno principal: o de maior pontuação (escolha padrão do app). */
  Core.detectQuad = function (rgba, w, h) {
    const list = Core.detectQuads(rgba, w, h);
    return list.length ? list[0] : null;
  };

  /** Recorte de margens escuras (mesa, fundo) nas bordas: só remove faixas escuras, até maxFrac. */
  Core.trimMargins = function (rgba, w, h, maxFrac) {
    maxFrac = maxFrac == null ? 0.08 : maxFrac;
    const lum = (x, y) => { const i = (y * w + x) * 4; return 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]; };
    const rowDark = (y) => { let t = 0; for (let x = 0; x < w; x++) t += lum(x, y); return t / w < 60; };
    const colDark = (x) => { let t = 0; for (let y = 0; y < h; y++) t += lum(x, y); return t / h < 60; };
    let top = 0, bottom = h - 1, left = 0, right = w - 1;
    const maxH = Math.floor(h * maxFrac), maxW = Math.floor(w * maxFrac);
    while (top < maxH && top < bottom && rowDark(top)) top++;
    while (h - 1 - bottom < maxH && bottom > top && rowDark(bottom)) bottom--;
    while (left < maxW && left < right && colDark(left)) left++;
    while (w - 1 - right < maxW && right > left && colDark(right)) right--;
    const nw = right - left + 1, nh = bottom - top + 1;
    const out = new Uint8ClampedArray(nw * nh * 4);
    for (let y = 0; y < nh; y++) out.set(rgba.subarray(((y + top) * w + left) * 4, ((y + top) * w + left + nw) * 4), y * nw * 4);
    return { data: out, w: nw, h: nh, trimmed: { top, bottom: h - 1 - bottom, left, right: w - 1 - right } };
  };

  /**
   * Remoção de pele (mão ou dedo na imagem): pixels de cor de pele (YCbCr) são trocados
   * pela média dos vizinhos que não são pele, numa janela 7x7. Pixels sem vizinho limpo ficam.
   */
  Core.removeSkin = function (rgba, w, h) {
    // Só remove o que tem forma de dedo: mancha sólida de tom de pele que entra pela borda
    // da página recortada (quem segura a folha cobre a margem). Pixels soltos com cor parecida
    // (papel bege ou envelhecido, cartões, fotos de pessoas no documento) ficam intactos.
    const n = w * h;
    const out = new Uint8ClampedArray(n * 4);
    out.set(rgba.subarray(0, n * 4));
    const skin = new Uint8Array(n);
    for (let j = 0, i = 0; j < n; j++, i += 4) {
      const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
      const cb = 128 - 0.1687 * r - 0.3313 * g + 0.5 * b;
      const cr = 128 + 0.5 * r - 0.4187 * g - 0.0813 * b;
      skin[j] = (cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173 && r > g && r > 95) ? 1 : 0;
    }
    // abertura morfológica (erosão + dilatação) com janela proporcional ao tamanho:
    // ruído e textura somem, regiões sólidas ficam
    const rr = Math.max(1, Math.round(Math.max(w, h) / 600));
    const W1 = w + 1;
    const integ = (m) => {
      const I = new Uint32Array(W1 * (h + 1));
      for (let y = 0; y < h; y++) {
        let row = 0;
        for (let x = 0; x < w; x++) { row += m[y * w + x]; I[(y + 1) * W1 + x + 1] = I[y * W1 + x + 1] + row; }
      }
      return I;
    };
    const boxSum = (I, x, y, r) => {
      const x0 = Math.max(0, x - r), y0 = Math.max(0, y - r), x1 = Math.min(w - 1, x + r), y1 = Math.min(h - 1, y + r);
      return { s: I[(y1 + 1) * W1 + x1 + 1] - I[y0 * W1 + x1 + 1] - I[(y1 + 1) * W1 + x0] + I[y0 * W1 + x0], a: (x1 - x0 + 1) * (y1 - y0 + 1) };
    };
    const Is = integ(skin);
    const er = new Uint8Array(n);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const b = boxSum(Is, x, y, rr); er[y * w + x] = b.s === b.a ? 1 : 0; }
    const Ie = integ(er);
    const mask = new Uint8Array(n);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) mask[y * w + x] = boxSum(Ie, x, y, rr).s > 0 ? 1 : 0;
    // componentes conexos; fica só o que toca a borda, é compacto e não é a página inteira
    const label = new Int32Array(n).fill(-1);
    const stack = new Int32Array(n);
    let filled = 0;
    for (let start = 0; start < n; start++) {
      if (!mask[start] || label[start] >= 0) continue;
      let sp = 0, cnt = 0, touches = false;
      let bx0 = w, by0 = h, bx1 = -1, by1 = -1;
      const members = [];
      stack[sp++] = start; label[start] = start;
      while (sp) {
        const j = stack[--sp];
        members.push(j);
        cnt++;
        const x = j % w, y = (j / w) | 0;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touches = true;
        if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y;
        if (x > 0 && mask[j - 1] && label[j - 1] < 0) { label[j - 1] = start; stack[sp++] = j - 1; }
        if (x < w - 1 && mask[j + 1] && label[j + 1] < 0) { label[j + 1] = start; stack[sp++] = j + 1; }
        if (y > 0 && mask[j - w] && label[j - w] < 0) { label[j - w] = start; stack[sp++] = j - w; }
        if (y < h - 1 && mask[j + w] && label[j + w] < 0) { label[j + w] = start; stack[sp++] = j + w; }
      }
      const density = cnt / ((bx1 - bx0 + 1) * (by1 - by0 + 1));
      if (!touches || cnt < 0.0005 * n || cnt > 0.15 * n || density < 0.3) continue;
      // cor de preenchimento: média dos pixels sem pele numa faixa em volta da mancha
      const pad = 3 * rr + 2;
      let sr = 0, sg = 0, sb = 0, c = 0;
      for (let y = Math.max(0, by0 - pad); y <= Math.min(h - 1, by1 + pad); y++) {
        for (let x = Math.max(0, bx0 - pad); x <= Math.min(w - 1, bx1 + pad); x++) {
          const k = y * w + x;
          if (skin[k] || label[k] === start) continue;
          sr += rgba[k * 4]; sg += rgba[k * 4 + 1]; sb += rgba[k * 4 + 2]; c++;
        }
      }
      if (!c) continue;
      sr /= c; sg /= c; sb /= c;
      for (const j of members) { const o = j * 4; out[o] = sr; out[o + 1] = sg; out[o + 2] = sb; }
      filled += members.length;
    }
    return { data: out, w, h, skinPixels: filled };
  };

  /** Perfis de saída do PDF: lado máximo em pixels e qualidade JPEG. */
  Core.PDF_PROFILES = {
    leve: { maxSide: 1400, quality: 0.7, label: 'Leve (para e-mail)' },
    padrao: { maxSide: 2480, quality: 0.85, label: 'Padrão' },
    impressao: { maxSide: 3500, quality: 0.93, label: 'Impressão (máxima)' }
  };

  /** Ids de documentos da lixeira vencidos (mais de `days` dias desde deletedAt). */
  Core.expiredTrashIds = function (docs, now, days) {
    const limit = (days == null ? 30 : days) * 24 * 3600 * 1000;
    return docs.filter((d) => d.deletedAt && now - d.deletedAt > limit).map((d) => d.id);
  };

  /** Monta um arquivo ZIP sem compressão (método store) com CRC-32. files: [{name, data}]. */
  Core.buildZip = function (files) {
    const crcTable = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
    const crc32 = (d) => { let c = 0xFFFFFFFF; for (let i = 0; i < d.length; i++) c = crcTable[(c ^ d[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
    const enc = new TextEncoder();
    const parts = [], central = [];
    let offset = 0;
    for (const f of files) {
      const name = enc.encode(f.name), data = f.data, crc = crc32(data);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
      lh.setUint16(8, 0, true); lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true);
      lh.setUint32(22, data.length, true); lh.setUint16(26, name.length, true);
      parts.push(new Uint8Array(lh.buffer), name, data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true);
      ch.setUint16(8, 0x0800, true); ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true);
      ch.setUint32(24, data.length, true); ch.setUint16(28, name.length, true); ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), name);
      offset += 30 + name.length + data.length;
    }
    const cdSize = central.reduce((a, p) => a + p.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
    end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
    const all = [...parts, ...central, new Uint8Array(end.buffer)];
    const total = all.reduce((a, p) => a + p.length, 0);
    const out = new Uint8Array(total);
    let pos = 0;
    for (const p of all) { out.set(p, pos); pos += p.length; }
    return out;
  };

  /** Gira a imagem em 90 graus: dir > 0 = sentido horário; dir < 0 = anti-horário. */
  Core.rotate90 = function (rgba, w, h, dir) {
    const out = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const nx = dir > 0 ? h - 1 - y : y;
      const ny = dir > 0 ? x : w - 1 - x;
      const si = (y * w + x) * 4, di = (ny * h + nx) * 4;
      out[di] = rgba[si]; out[di + 1] = rgba[si + 1]; out[di + 2] = rgba[si + 2]; out[di + 3] = rgba[si + 3];
    }
    return { data: out, w: h, h: w };
  };

  /**
   * Gira o quadrilátero junto com a imagem. A ordem [TL, TR, BR, BL] é mantida:
   * ao girar no sentido horário, o novo TL é o antigo BL; no anti-horário, o novo TL é o antigo TR.
   */
  Core.rotateQuad = function (quad, w, h, dir) {
    const map = (p) => (dir > 0 ? [h - 1 - p[1], p[0]] : [p[1], w - 1 - p[0]]);
    const q = quad.map(map);
    return dir > 0 ? [q[3], q[0], q[1], q[2]] : [q[1], q[2], q[3], q[0]];
  };

  /** Ajuste de tom: brilho (-100..100) e contraste (-100..100), em torno do cinza médio. */
  Core.adjustTone = function (rgba, w, h, brightness, contrast) {
    const n = w * h;
    const out = new Uint8ClampedArray(n * 4);
    const b = brightness || 0, c = contrast || 0;
    if (!b && !c) { out.set(rgba.subarray(0, n * 4)); return { data: out, w, h }; }
    const k = (100 + c) / 100;
    for (let i = 0; i < n * 4; i += 4) {
      for (let ch = 0; ch < 3; ch++) {
        const v = (rgba[i + ch] - 128) * k + 128 + b * 2.55;
        out[i + ch] = v < 0 ? 0 : v > 255 ? 255 : v + 0.5;
      }
      out[i + 3] = 255;
    }
    return { data: out, w, h };
  };

  /**
   * Pipeline de uma página (mesma ordem do app): restauração, sombras, filtro e ajuste de tom.
   * Usado pelo worker, para não travar a tela. opts: {filter, shadows, restore, tone, sharpen}.
   */
  Core.processPage = function (rgba, w, h, opts) {
    let cur = { data: rgba, w, h };
    if (opts.restore) cur = Core.restorePhoto(cur.data, cur.w, cur.h);
    if (opts.shadows) cur = Core.removeShadows(cur.data, cur.w, cur.h);
    const f = Core.applyFilter(cur.data, cur.w, cur.h, opts.filter, { sharpen: opts.sharpen });
    const t = opts.tone;
    return t && (t.b || t.c) ? Core.adjustTone(f.data, f.w, f.h, t.b, t.c) : f;
  };

  /**
   * Análise de um quadro da câmera ao vivo (pequeno, ~320 px): contorno principal e,
   * se pedido, a versão tratada para a prévia. Roda no worker.
   */
  Core.liveAnalyze = function (px, ww, hh, wantEnh) {
    const cands = Core._detectPass(px, ww, hh, false);
    const corners = cands && cands.length ? cands[0].map((p) => [p[0], p[1]]) : null;
    const enh = wantEnh ? Core.applyFilter(px, ww, hh, 'auto', { sharpen: 0 }).data : null;
    return { corners, enh };
  };

  /** Destino de um arrasto: índice cujo centro vertical está mais perto do ponto atual. */
  Core.dragTarget = function (centersY, y) {
    let best = 0, dist = Infinity;
    centersY.forEach((c, k) => {
      const d = Math.abs(c - y);
      if (d < dist) { dist = d; best = k; }
    });
    return best;
  };

  /** Move um item de uma posição para outra, devolvendo um novo array. */
  Core.moveItem = function (arr, from, to) {
    const out = arr.slice();
    if (from < 0 || from >= out.length || to < 0 || to >= out.length || from === to) return out;
    const [item] = out.splice(from, 1);
    out.splice(to, 0, item);
    return out;
  };

  /** Mantém na seleção só os ids que ainda aparecem na lista (ex.: após filtrar ou apagar). */
  Core.pruneSelection = function (selectedIds, visibleIds) {
    const visible = new Set(visibleIds);
    return selectedIds.filter((id) => visible.has(id));
  };

  /** Página de impressão: uma imagem tratada por folha, cada uma em sua própria página. urls: URLs das imagens. */
  Core.printHtml = function (urls) {
    const imgs = urls.map((u) => '<img src="' + u + '" alt="">').join('\n');
    return '<!doctype html><html><head><meta charset="utf-8"><title>Impressão</title><style>' +
      '@page{margin:0}html,body{margin:0;padding:0}' +
      'img{display:block;width:100%;height:auto;page-break-after:always;break-after:page}' +
      'img:last-child{page-break-after:auto;break-after:auto}' +
      '</style></head><body>' + imgs + '</body></html>';
  };

  /** Rascunho da digitalização: só o que é preciso para recriar as páginas (sem miniaturas nem cache). */
  Core.draftRecords = function (session) {
    return session.map((p) => ({
      jpeg: p.orig.jpeg,
      w: p.orig.w,
      h: p.orig.h,
      filter: p.filter,
      shadows: !!p.shadows,
      restore: !!p.restore,
      tone: p.tone ? { b: p.tone.b || 0, c: p.tone.c || 0 } : { b: 0, c: 0 },
      strokes: (p.strokes || []).map((s) => {
        if (Core.isStamp(s)) return { text: s.text, color: s.color, size: s.size, x: s.x, y: s.y };
        if (s.sigItem) return { sigItem: true, bw: s.bw, bh: s.bh, x: s.x, y: s.y, w: s.w, strokes: s.strokes.map((t) => ({ color: t.color, width: t.width, points: t.points.map((q) => [q[0], q[1]]) })) };
        return { color: s.color, width: s.width, points: s.points.map((q) => [q[0], q[1]]) };
      })
    }));
  };

  /**
   * Converte traços desenhados em uma assinatura reutilizável: coordenadas relativas à caixa da assinatura
   * (0..1) e o tamanho da caixa, em fração da página. Devolve null se não houver traço útil.
   */
  Core.signatureFromStrokes = function (strokes) {
    strokes = Core.onlyStrokes(strokes);
    const pts = strokes.flatMap((s) => s.points);
    if (!pts.length) return null;
    const minX = Math.min(...pts.map((p) => p[0])), maxX = Math.max(...pts.map((p) => p[0]));
    const minY = Math.min(...pts.map((p) => p[1])), maxY = Math.max(...pts.map((p) => p[1]));
    const bw = maxX - minX, bh = maxY - minY;
    if (bw < 0.01 && bh < 0.01) return null;
    const w = Math.max(bw, 0.01), h = Math.max(bh, 0.01);
    return {
      bw: w,
      bh: h,
      strokes: strokes.map((s) => ({
        color: s.color,
        width: s.width,
        points: s.points.map((p) => [(p[0] - minX) / w, (p[1] - minY) / h])
      }))
    };
  };

  /** Posiciona a assinatura numa página: canto superior esquerdo em (x0, y0), largura targetW (fração da página). */
  Core.placeSignature = function (sig, x0, y0, targetW) {
    const k = targetW / sig.bw;
    return sig.strokes.map((s) => ({
      color: s.color,
      width: Math.max(0.002, s.width * k),
      points: s.points.map((p) => [x0 + p[0] * targetW, y0 + p[1] * (sig.bh * k)])
    }));
  };

  /** Carimbo de texto: item de anotação com texto, cor e posição (canto superior esquerdo, relativo à página). */
  Core.makeStamp = function (text, color, centerX, centerY) {
    const t = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 24);
    if (!t) return null;
    const size = 0.055; // altura da fonte, relativa à largura da página
    const w = Math.min(0.9, t.length * size * 0.62);
    return {
      text: t,
      color: /^#[0-9a-f]{6}$/i.test(color) ? color : '#111111',
      size,
      x: +(centerX - w / 2).toFixed(4),
      y: +(centerY - size / 2).toFixed(4)
    };
  };

  /** Indica se um item de anotação é um carimbo (e não um traço). */
  Core.isStamp = function (item) {
    return !!item && typeof item.text === 'string';
  };

  /** Só os traços (sem carimbos), para cálculos que dependem de pontos. */
  Core.onlyStrokes = function (items) {
    return items.filter((s) => !Core.isStamp(s) && Array.isArray(s.points));
  };

  /**
   * Junta duas imagens RGBA uma sobre a outra (frente e verso), centralizadas, com um espaço branco entre elas.
   * Devolve {data, w, h}. O fundo fora das imagens fica branco.
   */
  Core.stackImages = function (a, b, gap) {
    const W = Math.max(a.w, b.w);
    const g = Math.max(0, Math.round(gap || 0));
    const H = a.h + g + b.h;
    const out = new Uint8ClampedArray(W * H * 4);
    out.fill(255);
    const copy = (img, y0) => {
      const x0 = Math.round((W - img.w) / 2);
      for (let y = 0; y < img.h; y++) {
        const src = y * img.w * 4;
        const dst = ((y0 + y) * W + x0) * 4;
        out.set(img.data.subarray(src, src + img.w * 4), dst);
      }
    };
    copy(a, 0);
    copy(b, a.h + g);
    return { data: out, w: W, h: H };
  };

  /** Tamanho legível: B, KB ou MB, com uma casa decimal quando necessário. */
  Core.formatBytes = function (n) {
    const v = Math.max(0, +n || 0);
    if (v < 1024) return Math.round(v) + ' B';
    if (v < 1024 * 1024) return (v / 1024).toFixed(1) + ' KB';
    if (v < 1024 * 1024 * 1024) return (v / (1024 * 1024)).toFixed(1) + ' MB';
    return (v / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
  };

  /** Soma os bytes guardados por documentos: PDF e imagens tratadas de cada página. */
  /** Ação pedida pelo atalho do ícone (?action=...). Só aceita valores conhecidos; qualquer outro retorna null. */
  Core.parseLaunchAction = function (search) {
    let v = null;
    try { v = new URLSearchParams(String(search || '')).get('action'); } catch (e) { return null; }
    return v === 'scan' || v === 'import' || v === 'search' ? v : null;
  };

  /**
   * Lê um PDF gerado por este app e devolve [{w, h, jpeg, extra}] por página, em ordem.
   * `extra` são os operadores de conteúdo além do desenho da imagem (camada de texto do OCR e
   * marca d'água), reaproveitados sem alteração ao juntar/dividir. Devolve null se o PDF for
   * criptografado, de outra origem ou estiver fora do formato do app.
   */
  Core.extractPdfPages = function (bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let txt = '';
    for (let i = 0; i < u8.length; i += 65536) txt += String.fromCharCode.apply(null, u8.subarray(i, Math.min(u8.length, i + 65536)));
    if (txt.indexOf('/Encrypt') >= 0) return null;
    const pages = [];
    let pend = null; // conteúdo da página aguardando a imagem
    const re = /obj\n<< ((?:\/Type \/XObject \/Subtype \/Image \/Width (\d+) \/Height (\d+) \/ColorSpace \/DeviceRGB \/BitsPerComponent 8 \/Filter \/DCTDecode )|)\/Length (\d+) >>\nstream\n/g;
    let m;
    while ((m = re.exec(txt))) {
      const start = m.index + m[0].length, len = +m[4];
      if (start + len > u8.length) return null;
      if (m[1]) {
        const jpeg = u8.subarray(start, start + len);
        if (!pend || jpeg[0] !== 0xFF || jpeg[1] !== 0xD8) return null;
        pages.push({ w: +m[2], h: +m[3], jpeg, extra: pend.extra });
        pend = null;
      } else {
        const content = txt.substr(start, len);
        const nl = content.indexOf('\n');
        const first = nl < 0 ? content : content.slice(0, nl);
        if (!/^q [\d.]+ 0 0 [\d.]+ 0 0 cm \/Im\d+ Do Q$/.test(first)) return null;
        pend = { extra: nl < 0 ? '' : content.slice(nl + 1) };
      }
      re.lastIndex = start + len;
    }
    if (pend || !pages.length) return null;
    return pages;
  };

  /** Mesmo formato do texto salvo por documento: várias páginas ganham marcador "— página N —". */
  Core.joinPageTexts = function (texts) {
    if (texts.length === 1) return texts[0];
    return texts.map((t, i) => '— página ' + (i + 1) + ' —\n' + t).join('\n\n');
  };

  /** Separa o texto de um documento em n textos por página; null se não for possível com certeza. */
  Core.splitPageTexts = function (text, n) {
    text = String(text || '');
    if (n === 1) return [text];
    if (!text) return new Array(n).fill('');
    const re = /(?:^|\n\n)— página (\d+) —\n/g;
    const marks = [];
    let m;
    while ((m = re.exec(text))) marks.push({ k: +m[1], at: m.index, end: m.index + m[0].length });
    if (marks.length !== n || marks.some((x, i) => x.k !== i + 1)) return null;
    return marks.map((x, i) => text.slice(x.end, i + 1 < n ? marks[i + 1].at : text.length));
  };

  /**
   * Interpreta "1-3, 4, 6-8" (ou "todas") em grupos de páginas (base 1) para dividir um documento
   * de n páginas. Páginas não citadas formam um último grupo. Erro em intervalo inválido, fora de
   * 1..n ou com página repetida.
   */
  Core.parsePageRanges = function (input, n) {
    const s = String(input == null ? '' : input).trim().toLowerCase();
    if (!s) return { error: 'empty' };
    if (s === 'todas' || s === 'all' || s === '*') return { groups: Array.from({ length: n }, (_, i) => [i + 1]) };
    const used = new Set();
    const groups = [];
    for (const part of s.split(/[;,]/)) {
      const t = part.trim();
      if (!t) continue;
      const m = /^(\d+)\s*(?:-\s*(\d+))?$/.exec(t);
      if (!m) return { error: 'syntax', at: t };
      const a = +m[1], b = m[2] === undefined ? a : +m[2];
      if (a < 1 || b > n || a > b) return { error: 'range', at: t };
      const g = [];
      for (let p = a; p <= b; p++) {
        if (used.has(p)) return { error: 'repeat', at: t };
        used.add(p);
        g.push(p);
      }
      groups.push(g);
    }
    if (!groups.length) return { error: 'empty' };
    const rest = [];
    for (let p = 1; p <= n; p++) if (!used.has(p)) rest.push(p);
    if (rest.length) groups.push(rest);
    return { groups };
  };

  /** Bytes que um lote de documentos ocupa ao ser gravado (PDF + páginas + miniatura + texto). */
  Core.estimateDocBytes = function (docs) {
    const size = (x) => (!x ? 0 : typeof x.byteLength === 'number' ? x.byteLength : typeof x.size === 'number' ? x.size : typeof x.length === 'number' ? x.length : 0);
    let total = 0;
    for (const d of docs || []) {
      total += size(d.pdf) + size(d.thumb) + size(d.ocrText) * 2;
      for (const img of d.images || []) total += size(img);
    }
    return total;
  };

  /**
   * Decide se cabe gravar `needed` bytes. est = {usage, quota} de navigator.storage.estimate().
   * level: 'ok' | 'warn' (cabe, mas sobra pouco) | 'block' (não cabe) | 'unknown' (sem estimativa).
   * Margem: 25% do necessário + 10 MB (sobrecarga do IndexedDB e outros dados do app).
   */
  Core.storageCheck = function (needed, est) {
    const quota = est && Number(est.quota), usage = (est && Number(est.usage)) || 0;
    if (!quota || !isFinite(quota) || quota <= 0) return { level: 'unknown', free: null, needed };
    const free = Math.max(0, quota - usage);
    const margin = Math.round(needed * 0.25) + 10 * 1024 * 1024;
    const level = free < needed ? 'block' : free < needed + margin ? 'warn' : 'ok';
    return { level, free, needed, margin };
  };

  /** Reconhece falta de espaço do navegador (nomes e códigos variam entre Chrome, Firefox e Safari). */
  Core.isQuotaError = function (e) {
    if (!e) return false;
    return e.name === 'QuotaExceededError' || e.code === 22 || e.code === 1014 || /quota|disk (is )?full|no space/i.test(String(e.message || ''));
  };

  Core.sumDocumentBytes = function (docs) {
    const size = (x) => {
      if (!x) return 0;
      if (typeof x.byteLength === 'number') return x.byteLength;
      if (typeof x.size === 'number') return x.size;
      return typeof x.length === 'number' ? x.length : 0;
    };
    let total = 0;
    for (const d of docs || []) {
      total += size(d.pdf);
      for (const img of d.images || []) total += size(img);
    }
    return total;
  };

  /** Assinatura inserida como um único item, com posição e largura próprias (pode ser arrastada). */
  Core.makeSignatureItem = function (sig, x, y, w) {
    return { sigItem: true, bw: sig.bw, bh: sig.bh, strokes: sig.strokes, x, y, w };
  };

  /** Caixa de um item arrastável (carimbo ou assinatura), em fração da página. Traços não são arrastáveis. */
  Core.itemBox = function (item) {
    if (Core.isStamp(item)) {
      const w = Math.min(0.9, item.text.length * item.size * 0.62);
      return { x: item.x, y: item.y, w, h: item.size };
    }
    if (item.sigItem) return { x: item.x, y: item.y, w: item.w, h: item.bh * (item.w / item.bw) };
    return null;
  };

  /** Índice do item arrastável mais por cima que contém o ponto (px, py), ou -1. Margem para toque com o dedo. */
  Core.hitItem = function (items, px, py) {
    const m = 0.02;
    for (let k = items.length - 1; k >= 0; k--) {
      const b = Core.itemBox(items[k]);
      if (!b) continue;
      if (px >= b.x - m && px <= b.x + b.w + m && py >= b.y - m && py <= b.y + b.h + m) return k;
    }
    return -1;
  };

  /** Desloca um item arrastável, devolvendo uma cópia. Traços não são alterados. */
  Core.translateItem = function (item, dx, dy) {
    const out = Object.assign({}, item);
    out.x = +(item.x + dx).toFixed(5);
    out.y = +(item.y + dy).toFixed(5);
    return out;
  };

  /**
   * Imagem com leitura preguiçosa: o canvas já está desenhado; os pixels (getImageData, caro) são lidos
   * na primeira vez que `data` for usado, e depois reaproveitados.
   */
  Core.lazyImage = function (canvas, w, h) {
    let cache = null;
    return {
      canvas,
      w,
      h,
      get data() {
        if (!cache) cache = canvas.getContext('2d').getImageData(0, 0, w, h).data;
        return cache;
      }
    };
  };

  /** Reduz a imagem para que o maior lado caiba em maxSide (amostragem simples, rápida). */

  /**
   * Avalia a nitidez e o reflexo de uma página já recortada.
   * Nitidez: p99 do gradiente dividido pelo contraste (p95 - p5) da página, medido em até ~1400 px
   * (média em blocos), o que torna o valor independente da resolução e da cor do papel.
   * Calibrado com texto de 11 pt a 300 dpi desfocado: sem desfoque ~1,0; sigma 2 px ~0,5; sigma 4 px ~0,27.
   * Reflexo: blocos de 16 px quase todos saturados (todos os canais >= 252) e eles somam entre 3% e 60% da página;
   * papel todo estourado (mais de 60% dos blocos ou mediana >= 245) é superexposição, não reflexo localizado.
   * Retorna {sharpness, glare, blurry, glared, issues:[]}; sharpness é null quando a página não tem
   * contraste suficiente para medir (folha em branco).
   */
  Core.QUALITY = { blurBelow: 0.28, glareCells: 0.03, glareMax: 0.6, washedMedian: 245, minContrast: 35 };
  Core.qualityCheck = function (rgba, w, h) {
    const Q = Core.QUALITY;
    const k = Math.max(1, Math.floor(Math.max(w, h) / 1400));
    const sw = Math.floor(w / k), sh = Math.floor(h / k);
    const out = { sharpness: null, glare: 0, blurry: false, glared: false, issues: [] };
    if (sw < 16 || sh < 16) return out;
    const g = new Float32Array(sw * sh);
    const n2 = k * k;
    for (let y = 0; y < sh; y++) {
      for (let x = 0; x < sw; x++) {
        let acc = 0;
        for (let yy = 0; yy < k; yy++) {
          let i = ((y * k + yy) * w + x * k) * 4;
          for (let xx = 0; xx < k; xx++, i += 4) acc += rgba[i] * 0.299 + rgba[i + 1] * 0.587 + rgba[i + 2] * 0.114;
        }
        g[y * sw + x] = acc / n2;
      }
    }
    // percentis por histograma
    const hist = new Uint32Array(256);
    for (let i = 0; i < g.length; i++) hist[Math.min(255, g[i] | 0)]++;
    const pct = (p) => { let c = 0; const t = p * g.length; for (let v = 0; v < 256; v++) { c += hist[v]; if (c >= t) return v; } return 255; };
    const contrast = pct(0.95) - pct(0.05);
    const median = pct(0.5);
    if (contrast >= Q.minContrast) {
      const gh = new Uint32Array(512); // gradiente em passos de 0,5 (máx. 255 * 1,414 / 2 * 2)
      let cnt = 0;
      for (let y = 1; y < sh - 1; y++) {
        for (let x = 1; x < sw - 1; x++) {
          const i = y * sw + x;
          const gx = (g[i + 1] - g[i - 1]) / 2, gy = (g[i + sw] - g[i - sw]) / 2;
          gh[Math.min(511, Math.round(Math.hypot(gx, gy) * 2))]++;
          cnt++;
        }
      }
      let c = 0, p99 = 0;
      for (let v = 0; v < 512; v++) { c += gh[v]; if (c >= 0.99 * cnt) { p99 = v / 2; break; } }
      out.sharpness = p99 / contrast;
      out.blurry = out.sharpness < Q.blurBelow;
    }
    // reflexo: blocos de 16 px (no tamanho reduzido) quase todos estourados
    const B = 16, bx = Math.floor(sw / B), by = Math.floor(sh / B);
    let blown = 0;
    for (let cy = 0; cy < by; cy++) {
      for (let cx = 0; cx < bx; cx++) {
        let hit = 0;
        for (let y = 0; y < B; y++) {
          for (let x = 0; x < B; x++) {
            const i = ((cy * B + y) * k) * w * 4 + ((cx * B + x) * k) * 4;
            if (rgba[i] >= 252 && rgba[i + 1] >= 252 && rgba[i + 2] >= 252) hit++;
          }
        }
        if (hit >= B * B * 0.85) blown++;
      }
    }
    out.glare = bx * by ? blown / (bx * by) : 0;
    out.glared = out.glare >= Q.glareCells && out.glare <= Q.glareMax && median < Q.washedMedian;
    if (out.blurry) out.issues.push('blur');
    if (out.glared) out.issues.push('glare');
    return out;
  };

  /** Filtra o que chegou pelo Compartilhar: só imagens, até `max` arquivos. Retorna {files, rejected}. */
  Core.acceptSharedFiles = function (list, opts) {
    const max = (opts && opts.max) || 30;
    const good = [];
    let rejected = 0;
    for (const f of list || []) {
      if (f && typeof f.type === 'string' && f.type.startsWith('image/') && f.size > 0 && good.length < max) good.push(f);
      else rejected++;
    }
    return { files: good, rejected };
  };

  /**
   * Nome automático a partir de um modelo. Campos: {data} 2026-12-20, {hora} 1243, {aaaa}, {mm}, {dd}, {seq} (3 dígitos).
   * Campos desconhecidos ficam como escritos; caracteres que o sistema de arquivos não aceita viram "_".
   * Retorna null se o resultado ficar vazio.
   */
  Core.expandName = function (template, date, seq) {
    const p = (n, l) => String(n).padStart(l || 2, '0');
    const f = {
      data: date.getFullYear() + '-' + p(date.getMonth() + 1) + '-' + p(date.getDate()),
      hora: p(date.getHours()) + p(date.getMinutes()),
      aaaa: String(date.getFullYear()), mm: p(date.getMonth() + 1), dd: p(date.getDate()),
      seq: p(seq, 3)
    };
    const out = String(template || '').replace(/\{(\w+)\}/g, (m, k) => (Object.prototype.hasOwnProperty.call(f, k) ? f[k] : m))
      .replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80);
    return out || null;
  };

  /** Valida um perfil de digitalização vindo do armazenamento ou do formulário; retorna null se inválido. */
  Core.sanitizeProfile = function (p) {
    if (!p || typeof p !== 'object') return null;
    const clean = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
    const name = clean(p.name, 30), template = clean(p.template, 80);
    if (!name || !template) return null;
    return {
      id: clean(p.id, 40) || ('p' + Date.now().toString(36)),
      name, template, folder: clean(p.folder, 40),
      pdfProfile: ['leve', 'padrao', 'impressao'].includes(p.pdfProfile) ? p.pdfProfile : 'padrao',
      mode: p.mode === 'single' ? 'single' : 'multi',
      seq: Number.isInteger(p.seq) && p.seq >= 0 && p.seq < 1e9 ? p.seq : 0
    };
  };

  Core.downsample = function (rgba, w, h, maxSide) {
    const k = Math.min(1, maxSide / Math.max(w, h));
    const sw = Math.max(2, Math.round(w * k)), sh = Math.max(2, Math.round(h * k));
    const out = new Uint8ClampedArray(sw * sh * 4);
    for (let y = 0; y < sh; y++) {
      const sy = Math.min(h - 1, Math.floor((y + 0.5) * h / sh));
      for (let x = 0; x < sw; x++) {
        const sx = Math.min(w - 1, Math.floor((x + 0.5) * w / sw));
        const si = (sy * w + sx) * 4, di = (y * sw + x) * 4;
        out[di] = rgba[si]; out[di + 1] = rgba[si + 1]; out[di + 2] = rgba[si + 2]; out[di + 3] = 255;
      }
    }
    return { data: out, w: sw, h: sh };
  };

  /**
   * Refinamento subpixel de um contorno na resolução real da imagem.
   * A detecção roda em ~320 px; aqui cada lado é reajustado: perfis de luminância
   * perpendiculares ao lado (média ao longo do lado, o que apaga texto e mantém a borda
   * contínua do papel), pico da derivada com interpolação parabólica, ajuste de reta
   * por mínimos quadrados totais com rejeição de pontos fora da reta, e os cantos
   * viram as interseções das retas. Duas passadas: busca larga e depois estreita.
   * Lado que não tiver borda confiável mantém a reta original; resultado implausível
   * devolve o contorno de entrada sem mudança.
   */
  Core.refineQuad = function (rgba, w, h, quad, opts) {
    const o = opts || {};
    const maxSide = Math.max(w, h);
    const lum = (x, y) => {
      if (x < 0 || y < 0 || x > w - 1 || y > h - 1) return NaN;
      const x0 = Math.floor(x), y0 = Math.floor(y);
      const x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
      const fx = x - x0, fy = y - y0;
      const L = (xx, yy) => { const i = (yy * w + xx) * 4; return 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]; };
      return (L(x0, y0) * (1 - fx) + L(x1, y0) * fx) * (1 - fy) + (L(x0, y1) * (1 - fx) + L(x1, y1) * fx) * fy;
    };
    const fitSide = (a, b, cx, cy, R) => {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 8) return null;
      const dx = (b[0] - a[0]) / len, dy = (b[1] - a[1]) / len;
      let nx = -dy, ny = dx;
      const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
      if ((mx - cx) * nx + (my - cy) * ny < 0) { nx = -nx; ny = -ny; } // normal para fora
      const N = 48, T = 7, half = Math.max(2, R * 0.5);
      const prof = new Float64Array(2 * R + 1);
      const der = new Float64Array(2 * R + 1);
      const picks = [];
      for (let k = 0; k < N; k++) {
        const t = 0.08 + 0.84 * (k + 0.5) / N;
        const px = a[0] + (b[0] - a[0]) * t, py = a[1] + (b[1] - a[1]) * t;
        let bad = false;
        for (let s = -R; s <= R && !bad; s++) {
          let acc = 0, cnt = 0;
          for (let u = 0; u < T; u++) {
            const off = -half + (2 * half) * u / (T - 1);
            const v = lum(px + nx * s + dx * off, py + ny * s + dy * off);
            if (v === v) { acc += v; cnt++; }
          }
          if (cnt < T - 2) bad = true; else prof[s + R] = acc / cnt;
        }
        if (bad) continue;
        const sm = (j) => (prof[j - 1] + 2 * prof[j] + prof[j + 1]) / 4;
        for (let i = 2; i < 2 * R - 1; i++) der[i] = sm(i + 1) - sm(i - 1);
        // pontua pela mudança de patamar (média de fora - média de dentro), não pela derivada:
        // uma linha de texto ou de tabela tem papel claro dos dois lados e quase não muda o patamar;
        // a borda da folha separa papel de fundo e muda
        const m = Math.max(3, Math.round(R / 3));
        const P = new Float64Array(2 * R + 2);
        for (let i = 0; i <= 2 * R; i++) P[i + 1] = P[i] + prof[i];
        let best = -1, bestV = 0, bestStep = 0;
        for (let i = m + 1; i < 2 * R - m; i++) {
          const inner = (P[i] - P[i - m]) / m, outer = (P[i + 1 + m] - P[i + 1]) / m;
          const step = outer - inner;
          const wgt = Math.exp(-Math.pow((i - R) / (1.5 * R), 2)); // leve preferência pela posição atual
          const v = Math.abs(step) * wgt;
          if (v > bestV) { bestV = v; best = i; bestStep = step; }
        }
        if (best < 0) continue;
        // posição exata: pico da derivada com o mesmo sentido do patamar, a até 2 amostras
        const sg = Math.sign(bestStep) || 1;
        let pk = best;
        for (let i = Math.max(2, best - 2); i <= Math.min(2 * R - 2, best + 2); i++) if (der[i] * sg > der[pk] * sg) pk = i;
        if (pk < 3 || pk > 2 * R - 3) continue;
        picks.push({ px, py, best: pk, sign: sg, mag: Math.abs(bestStep), d: Array.from(der.subarray(pk - 1, pk + 2)) });
      }
      if (picks.length < N * 0.4) return null;
      // sinal dominante: a borda do papel tem o mesmo sentido (claro→escuro ou o contrário) ao longo do lado
      let sw = 0;
      for (const p of picks) sw += p.sign * p.mag;
      const dom = Math.sign(sw) || 1;
      const mags = picks.filter((p) => p.sign === dom).map((p) => p.mag).sort((x, y) => x - y);
      if (!mags.length) return null;
      const minMag = Math.max(4, 0.35 * mags[Math.floor(mags.length / 2)]);
      const pts = [];
      for (const p of picks) {
        if (p.sign !== dom || p.mag < minMag) continue;
        const [l, c, r] = p.d.map((v) => v * dom);
        const den = l - 2 * c + r;
        const sub = den < 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (l - r) / den)) : 0;
        const s = p.best - R + sub;
        pts.push([p.px + nx * s, p.py + ny * s]);
      }
      if (pts.length < N * 0.35) return null;
      const strength = picks.filter((p) => p.sign === dom && p.mag >= minMag).reduce((t, p) => t + p.mag, 0) / N;
      const fit = (P) => {
        let sx = 0, sy = 0;
        for (const p of P) { sx += p[0]; sy += p[1]; }
        const ux = sx / P.length, uy = sy / P.length;
        let xx = 0, xy = 0, yy = 0;
        for (const p of P) { const ex = p[0] - ux, ey = p[1] - uy; xx += ex * ex; xy += ex * ey; yy += ey * ey; }
        const ang = 0.5 * Math.atan2(2 * xy, xx - yy);
        return { x: ux, y: uy, dx: Math.cos(ang), dy: Math.sin(ang) };
      };
      let L = fit(pts);
      const res = pts.map((p) => Math.abs((p[0] - L.x) * -L.dy + (p[1] - L.y) * L.dx));
      const med = res.slice().sort((x, y) => x - y)[Math.floor(res.length / 2)];
      const keep = pts.filter((p, i) => res[i] <= Math.max(1, 2.5 * med));
      if (keep.length < N * 0.3) return null;
      L = fit(keep);
      L.strength = strength; // força média da borda (0 = sem borda), usada para comparar contornos
      return L;
    };
    const inter = (A, B) => {
      const det = A.dx * B.dy - A.dy * B.dx;
      if (Math.abs(det) < 0.2) return null; // retas quase paralelas
      const t = ((B.x - A.x) * B.dy - (B.y - A.y) * B.dx) / det;
      return [A.x + A.dx * t, A.y + A.dy * t];
    };
    const lineOf = (a, b) => {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      return { x: a[0], y: a[1], dx: (b[0] - a[0]) / len, dy: (b[1] - a[1]) / len };
    };
    const convex = (q) => {
      let sign = 0;
      for (let i = 0; i < 4; i++) {
        const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
        const cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
        if (Math.abs(cr) < 1e-6) return false;
        const sg = Math.sign(cr);
        if (sign === 0) sign = sg; else if (sg !== sign) return false;
      }
      return true;
    };
    const pass = (q, R) => {
      const cx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4;
      const lines = [0, 1, 2, 3].map((i) => fitSide(q[i], q[(i + 1) % 4], cx, cy, R) || Object.assign(lineOf(q[i], q[(i + 1) % 4]), { strength: 0 }));
      edge = Math.min(...lines.map((l) => l.strength));
      const out = [0, 1, 2, 3].map((i) => inter(lines[(i + 3) % 4], lines[i]));
      if (out.some((p) => !p || !(p[0] === p[0]) || !(p[1] === p[1]))) return null;
      // nenhum canto pode andar mais que a faixa de busca (com folga para a extrapolação da reta)
      if (out.some((p, i) => Math.hypot(p[0] - q[i][0], p[1] - q[i][1]) > 3 * R)) return null;
      if (out.some((p) => p[0] < -2 || p[1] < -2 || p[0] > w + 1 || p[1] > h + 1)) return null;
      if (!convex(out)) return null;
      return out.map((p) => [Math.max(0, Math.min(w - 1, p[0])), Math.max(0, Math.min(h - 1, p[1]))]);
    };
    let edge = 0;
    const R1 = o.radius || Math.max(6, Math.round(maxSide * 0.02));
    const q1 = pass(quad, R1) || quad.map((p) => p.slice());
    const e1 = edge;
    const q2 = pass(q1, Math.max(4, Math.round(R1 / 3)));
    const out = q2 || q1;
    // edge: força do lado mais fraco; contorno com um lado sem borda real (texto, moldura interna) fica baixo
    out.edge = q2 ? edge : e1;
    return out;
  };

  /** Refina vários contornos (ou um) de uma vez, numa só ida ao worker. */
  Core.refineQuads = function (rgba, w, h, quads) {
    return quads.map((q) => Core.refineQuad(rgba, w, h, q));
  };

  /**
   * Detecção em versão reduzida + refinamento subpixel dos 4 melhores contornos na imagem real.
   * A ordem do detector é mantida, salvo quando o primeiro tem um lado claramente sem borda
   * (menos da metade da força do melhor alternativo): aí o alternativo sobe para o topo.
   */
  Core.detectRefined = function (rgba, w, h, maxSide) {
    const list = Core.detectSmall(rgba, w, h, maxSide);
    const ref = list.map((q, i) => (i < 4 ? Core.refineQuad(rgba, w, h, q) : q));
    if (ref.length > 1) {
      let bi = 0;
      for (let i = 1; i < Math.min(4, ref.length); i++) if ((ref[i].edge || 0) > (ref[bi].edge || 0)) bi = i;
      if (bi > 0 && (ref[0].edge || 0) < 0.5 * ref[bi].edge) ref.unshift(ref.splice(bi, 1)[0]);
    }
    return ref.map((q) => q.map((p) => [p[0], p[1]]));
  };

  /** Detecta os contornos numa versão reduzida e devolve as coordenadas na imagem original. */
  Core.detectSmall = function (rgba, w, h, maxSide) {
    const s = Core.downsample(rgba, w, h, maxSide);
    const list = Core.detectQuads(s.data, s.w, s.h);
    const kx = w / s.w, ky = h / s.h;
    return list.map((q) => q.map((p) => [p[0] * kx, p[1] * ky]));
  };


  /* ---------- Pasta sincronizada (File System Access) ---------- */
  const WIN_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

  /** Nome de arquivo seguro para qualquer sistema (sem extensão): troca caracteres proibidos, corta pontos e espaços do fim, evita nomes reservados do Windows. */
  Core.folderFileName = function (name) {
    let n = String(name == null ? '' : name).replace(/[\u0000-\u001f\\/:*?"<>|]+/g, '_').replace(/\s+/g, ' ').trim().replace(/[. ]+$/g, '');
    if (!n || /^_+$/.test(n)) n = 'documento';
    if (WIN_RESERVED.test(n)) n = n + '_';
    if (n.length > 120) n = n.slice(0, 120).replace(/[. ]+$/g, '');
    return n;
  };

  /** Primeiro nome livre: "Nome.pdf", "Nome (2).pdf", ... Nunca devolve um nome que já existe. */
  Core.uniqueFileName = async function (base, ext, exists) {
    for (let i = 1; i <= 999; i++) {
      const candidate = i === 1 ? `${base}.${ext}` : `${base} (${i}).${ext}`;
      if (!(await exists(candidate))) return candidate;
    }
    throw new Error('Não há nome livre na pasta para ' + base);
  };

  /** Grava um arquivo novo na pasta (FileSystemDirectoryHandle). Nunca sobrescreve; se a gravação falhar, não deixa arquivo pela metade. */
  Core.writeToFolder = async function (dir, rawName, blob, ext) {
    const extension = ext || 'pdf';
    const name = await Core.uniqueFileName(Core.folderFileName(rawName), extension, async (n) => {
      try { await dir.getFileHandle(n); return true; } catch (e) {
        if (e && e.name === 'NotFoundError') return false;
        throw e;
      }
    });
    const fh = await dir.getFileHandle(name, { create: true });
    let w = null;
    try {
      w = await fh.createWritable();
      await w.write(blob);
      await w.close();
    } catch (e) {
      try { if (w) await w.abort(); } catch (e2) { /* melhor esforço */ }
      try { await dir.removeEntry(name); } catch (e3) { /* melhor esforço */ }
      throw e;
    }
    return name;
  };

  /** Garante permissão de escrita na pasta. Com request=true pede ao usuário (só funciona dentro de um toque). */
  Core.folderPermission = async function (handle, request) {
    if (!handle) return false;
    const opts = { mode: 'readwrite' };
    try {
      if (handle.queryPermission && (await handle.queryPermission(opts)) === 'granted') return true;
      if (request && handle.requestPermission) return (await handle.requestPermission(opts)) === 'granted';
    } catch (e) { /* permissão indisponível */ }
    return false;
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Core;
  else root.Core = Core;
})(typeof self !== 'undefined' ? self : this);
