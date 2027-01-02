/* Azure Scanner - leitura de placas de veículos (padrão antigo ABC-1234 e Mercosul ABC1D23), no próprio aparelho.
 *
 * Motores (ONNX, executados pelo ONNX Runtime Web que já vai com o app; nada sai do aparelho):
 *  - plate-det.onnx: detector de placas YOLOv9-t 512 px do projeto open-image-models (ankandrew), licença MIT.
 *  - plate-ocr.onnx: leitor de caracteres cct-s-v2-global do projeto fast-plate-ocr (ankandrew), licença MIT.
 *    Treinado com placas de mais de 60 países, Brasil incluído. Devolve, para cada uma das 10 posições,
 *    a probabilidade de cada caractere.
 *
 * A parte pura (formatos, decodificação com as regras das placas brasileiras, correção de OCR, redimensionamento)
 * não usa DOM e é testada em Node. */
(function (root) {
  'use strict';
  const Plate = {};

  Plate.DET_FILE = './plate-det.onnx';
  Plate.OCR_FILE = './plate-ocr.onnx';
  Plate.DET_SIZE = 512;
  Plate.OCR_W = 128;
  Plate.OCR_H = 64;
  Plate.ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_';
  Plate.SLOTS = 10;
  Plate.PAD = '_';
  Plate.DET_MIN_SCORE = 0.25;

  const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const DIGITS = '0123456789';
  /** Padrões brasileiros: L = letra, N = número. */
  Plate.PATTERNS = { antiga: 'LLLNNNN', mercosul: 'LLLNLNN' };

  /* ------------------------------------------------------------------ formatos */

  Plate.clean = (s) => String(s == null ? '' : s).toUpperCase().normalize('NFD').replace(/[^A-Z0-9]/g, '');

  /** 'antiga', 'mercosul' ou null. */
  Plate.kind = (s) => {
    const t = Plate.clean(s);
    if (/^[A-Z]{3}\d{4}$/.test(t)) return 'antiga';
    if (/^[A-Z]{3}\d[A-Z]\d{2}$/.test(t)) return 'mercosul';
    return null;
  };

  /** Forma de exibição: ABC-1234 (antiga) ou ABC1D23 (Mercosul). Texto inválido volta limpo, sem formatação. */
  Plate.format = (s) => {
    const t = Plate.clean(s), k = Plate.kind(t);
    return k === 'antiga' ? t.slice(0, 3) + '-' + t.slice(3) : t;
  };

  /**
   * Regra oficial de conversão: o 2º número da placa antiga vira letra na Mercosul
   * (0=A, 1=B, ... 9=J). ABC-1234 -> ABC1C34. Letras depois do J nunca vêm de uma placa antiga.
   */
  Plate.toMercosul = (s) => {
    const t = Plate.clean(s);
    if (Plate.kind(t) !== 'antiga') return null;
    return t.slice(0, 4) + LETTERS[+t[4]] + t.slice(5);
  };
  Plate.toAntiga = (s) => {
    const t = Plate.clean(s);
    if (Plate.kind(t) !== 'mercosul') return null;
    const i = LETTERS.indexOf(t[4]);
    return i <= 9 ? t.slice(0, 4) + i + t.slice(5) : null;
  };
  /** A outra forma da mesma placa, quando existe (placas Mercosul com K a Z na 5ª posição não têm antiga). */
  Plate.equivalent = (s) => Plate.toMercosul(s) || Plate.toAntiga(s);

  /* ------------------------------------------------------------------ decodificação do leitor */

  const IDX = {};
  for (let i = 0; i < Plate.ALPHABET.length; i++) IDX[Plate.ALPHABET[i]] = i;
  const SET_L = LETTERS.split('').map((c) => IDX[c]);
  const SET_N = DIGITS.split('').map((c) => IDX[c]);

  /**
   * probs: Float32Array (SLOTS x alfabeto), saída "plate" do leitor (softmax por posição).
   * Devolve { raw, best, options } onde cada opção é { plate, kind, conf, chars:[{c, p}], changed }.
   * - raw: leitura sem regras (o caractere mais provável de cada posição).
   * - Para cada padrão brasileiro, escolhe em cada posição só entre letras ou só entre números, e exige que
   *   as posições 8 a 10 estejam vazias. É a correção O/0, I/1, B/8, S/5, Z/2... feita com a probabilidade
   *   do próprio modelo, e não por troca cega de caracteres.
   * - conf: probabilidade conjunta (produto das posições) da leitura naquele padrão.
   * - changed: quantas posições diferem da leitura sem regras.
   */
  Plate.decode = (probs, alphabet) => {
    alphabet = alphabet || Plate.ALPHABET;
    const A = alphabet.length, S = Math.floor(probs.length / A);
    const pad = alphabet.indexOf(Plate.PAD);
    let raw = '';
    const rawIdx = [];
    for (let s = 0; s < S; s++) {
      let bi = 0, bp = -1;
      for (let a = 0; a < A; a++) { const p = probs[s * A + a]; if (p > bp) { bp = p; bi = a; } }
      rawIdx.push(bi);
      raw += alphabet[bi];
    }
    raw = raw.replace(/_+$/, '').replace(/_/g, '');
    const options = [];
    for (const kind of Object.keys(Plate.PATTERNS)) {
      const pat = Plate.PATTERNS[kind];
      let logp = 0, plate = '', changed = 0;
      const chars = [];
      for (let s = 0; s < S; s++) {
        let set;
        if (s < pat.length) set = pat[s] === 'L' ? SET_L : SET_N;
        else set = [pad];
        let bi = set[0], bp = -1;
        for (const a of set) { const p = probs[s * A + a]; if (p > bp) { bp = p; bi = a; } }
        logp += Math.log(Math.max(bp, 1e-12));
        if (s < pat.length) { plate += alphabet[bi]; chars.push({ c: alphabet[bi], p: bp }); }
        if (bi !== rawIdx[s]) changed++;
      }
      options.push({ plate, kind, conf: Math.exp(logp), chars, changed });
    }
    options.sort((a, b) => b.conf - a.conf);
    return { raw, best: options[0], options };
  };

  /* ------------------------------------------------------------------ correção de texto (OCR comum ou digitado) */

  // confusões típicas de OCR, pela forma do caractere
  const TO_LETTER = { 0: 'O', 1: 'I', 2: 'Z', 3: 'B', 4: 'A', 5: 'S', 6: 'G', 7: 'T', 8: 'B', 9: 'G' };
  const TO_DIGIT = { O: '0', Q: '0', D: '0', U: '0', C: '0', I: '1', L: '1', J: '1', T: '7', Z: '2', S: '5', B: '8', G: '6', A: '4', E: '3', H: '4' };

  /** Ajusta 7 caracteres a um padrão; devolve { plate, fixes } ou null se alguma posição não tem correção. */
  function fit(s7, pat) {
    let out = '', fixes = 0;
    for (let i = 0; i < 7; i++) {
      const c = s7[i], want = pat[i];
      const isL = c >= 'A' && c <= 'Z';
      if (want === 'L') {
        if (isL) out += c; else if (TO_LETTER[c]) { out += TO_LETTER[c]; fixes++; } else return null;
      } else if (!isL) out += c;
      else if (TO_DIGIT[c]) { out += TO_DIGIT[c]; fixes++; } else return null;
    }
    return { plate: out, fixes };
  }

  /**
   * Procura placas num texto livre (OCR de documento ou digitação). Aceita separadores (hífen, ponto, espaço).
   * Devolve candidatas [{ plate, kind, fixes }], primeiro as que precisaram de menos correções.
   * Sem dígito verificador: uma placa corrigida é sempre uma sugestão para a pessoa conferir.
   */
  Plate.fromText = (text, maxFixes) => {
    const lim = maxFixes == null ? 2 : maxFixes;
    const up = String(text == null ? '' : text).toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const out = [], seen = new Set();
    // blocos de até 9 caracteres alfanuméricos com separadores simples entre eles
    const re = /[A-Z0-9](?:[ .\-·]?[A-Z0-9]){6,8}/g;
    let m;
    while ((m = re.exec(up))) {
      const s = m[0].replace(/[^A-Z0-9]/g, '');
      for (let st = 0; st + 7 <= s.length; st++) {
        const s7 = s.slice(st, st + 7);
        for (const kind of Object.keys(Plate.PATTERNS)) {
          const r = fit(s7, Plate.PATTERNS[kind]);
          if (!r || r.fixes > lim || seen.has(r.plate)) continue;
          seen.add(r.plate);
          out.push({ plate: r.plate, kind, fixes: r.fixes });
        }
      }
      re.lastIndex = m.index + 1;
    }
    return out.sort((a, b) => a.fixes - b.fixes);
  };

  /* ------------------------------------------------------------------ imagem (RGBA em Uint8ClampedArray) */

  /** Redimensiona por média de área (reduções grandes sem serrilhado). img: {data, width, height} RGBA. */
  Plate.shrink = (img, nw, nh) => {
    const { data, width: w, height: h } = img;
    const out = new Uint8ClampedArray(nw * nh * 4);
    const sx = w / nw, sy = h / nh;
    for (let y = 0; y < nh; y++) {
      const y0 = Math.floor(y * sy), y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
      for (let x = 0; x < nw; x++) {
        const x0 = Math.floor(x * sx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx));
        let r = 0, g = 0, b = 0, n = 0;
        for (let yy = y0; yy < y1 && yy < h; yy++) {
          let o = (yy * w + x0) * 4;
          for (let xx = x0; xx < x1 && xx < w; xx++, o += 4) { r += data[o]; g += data[o + 1]; b += data[o + 2]; n++; }
        }
        const q = (y * nw + x) * 4;
        out[q] = r / n; out[q + 1] = g / n; out[q + 2] = b / n; out[q + 3] = 255;
      }
    }
    return { data: out, width: nw, height: nh };
  };

  /** Bilinear com centros de pixel (como cv2.INTER_LINEAR). Para reduções de mais de 2x, reduz antes por área. */
  Plate.resize = (img, nw, nh) => {
    if (img.width > nw * 2 || img.height > nh * 2) {
      img = Plate.shrink(img, Math.max(nw, Math.min(img.width, nw * 2)), Math.max(nh, Math.min(img.height, nh * 2)));
    }
    const { data, width: w, height: h } = img;
    const out = new Uint8ClampedArray(nw * nh * 4);
    const fx = w / nw, fy = h / nh;
    for (let y = 0; y < nh; y++) {
      let sy = (y + 0.5) * fy - 0.5; if (sy < 0) sy = 0;
      let y0 = Math.floor(sy); if (y0 > h - 1) y0 = h - 1;
      const y1 = Math.min(y0 + 1, h - 1), wy = Math.min(1, sy - y0);
      for (let x = 0; x < nw; x++) {
        let sx = (x + 0.5) * fx - 0.5; if (sx < 0) sx = 0;
        let x0 = Math.floor(sx); if (x0 > w - 1) x0 = w - 1;
        const x1 = Math.min(x0 + 1, w - 1), wx = Math.min(1, sx - x0);
        const a = (y0 * w + x0) * 4, b = (y0 * w + x1) * 4, c = (y1 * w + x0) * 4, d = (y1 * w + x1) * 4, q = (y * nw + x) * 4;
        for (let k = 0; k < 3; k++) {
          const top = data[a + k] + (data[b + k] - data[a + k]) * wx;
          const bot = data[c + k] + (data[d + k] - data[c + k]) * wx;
          out[q + k] = top + (bot - top) * wy; // Uint8ClampedArray já arredonda
        }
        out[q + 3] = 255;
      }
    }
    return { data: out, width: nw, height: nh };
  };

  /** Recorte retangular (limitado à imagem). */
  Plate.crop = (img, x0, y0, x1, y1) => {
    x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0));
    x1 = Math.min(img.width, Math.ceil(x1)); y1 = Math.min(img.height, Math.ceil(y1));
    const w = Math.max(1, x1 - x0), h = Math.max(1, y1 - y0);
    const out = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      const src = ((y0 + y) * img.width + x0) * 4;
      out.set(img.data.subarray(src, src + w * 4), y * w * 4);
    }
    return { data: out, width: w, height: h };
  };

  /** Entrada do detector: letterbox quadrado com cinza 114, RGB 0..1, NCHW. Igual ao pré-processamento original. */
  Plate.letterbox = (img, size) => {
    size = size || Plate.DET_SIZE;
    const r = Math.min(size / img.width, size / img.height);
    const nw = Math.round(img.width * r), nh = Math.round(img.height * r);
    const dw = (size - nw) / 2, dh = (size - nh) / 2;
    const left = Math.round(dw - 0.1), top = Math.round(dh - 0.1);
    const small = Plate.resize(img, nw, nh);
    const n = size * size, t = new Float32Array(3 * n).fill(114 / 255);
    for (let y = 0; y < nh; y++) {
      for (let x = 0; x < nw; x++) {
        const s = (y * nw + x) * 4, p = (y + top) * size + (x + left);
        t[p] = small.data[s] / 255; t[n + p] = small.data[s + 1] / 255; t[2 * n + p] = small.data[s + 2] / 255;
      }
    }
    return { tensor: t, ratio: r, padX: dw, padY: dh };
  };

  /** Saída do detector ([lote, x1, y1, x2, y2, classe, nota] por linha) em caixas na imagem original. */
  Plate.parseDetections = (out, lb, w, h, minScore) => {
    const min = minScore == null ? Plate.DET_MIN_SCORE : minScore;
    const boxes = [];
    for (let i = 0; i + 7 <= out.length; i += 7) {
      const score = out[i + 6];
      if (!(score >= min)) continue;
      const x0 = Math.max(0, (out[i + 1] - lb.padX) / lb.ratio), y0 = Math.max(0, (out[i + 2] - lb.padY) / lb.ratio);
      const x1 = Math.min(w, (out[i + 3] - lb.padX) / lb.ratio), y1 = Math.min(h, (out[i + 4] - lb.padY) / lb.ratio);
      if (x1 - x0 < 4 || y1 - y0 < 3) continue;
      boxes.push({ x0, y0, x1, y1, score });
    }
    return boxes.sort((a, b) => b.score - a.score);
  };

  /** Entrada do leitor: 128 x 64, RGB, uint8, NHWC. */
  Plate.ocrInput = (img) => {
    const r = Plate.resize(img, Plate.OCR_W, Plate.OCR_H);
    const n = Plate.OCR_W * Plate.OCR_H, t = new Uint8Array(n * 3);
    for (let i = 0; i < n; i++) { t[i * 3] = r.data[i * 4]; t[i * 3 + 1] = r.data[i * 4 + 1]; t[i * 3 + 2] = r.data[i * 4 + 2]; }
    return t;
  };

  /* ------------------------------------------------------------------ motor */

  /**
   * Cria as sessões ONNX. `ort` é o ONNX Runtime Web; `load(file)` devolve os bytes do modelo (ArrayBuffer ou
   * Uint8Array). No navegador os modelos vêm da mesma origem do app (o service worker os guarda no cache).
   */
  Plate.createRuntime = async (ort, load) => {
    if (ort.env && ort.env.wasm && typeof root.location !== 'undefined' && root.location && root.location.href) {
      ort.env.wasm.wasmPaths = new URL('./', root.location.href).href; // ort-wasm-simd.wasm publicado com o app
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;
    }
    const opts = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
    const det = await ort.InferenceSession.create(new Uint8Array(await load(Plate.DET_FILE)), opts);
    const ocr = await ort.InferenceSession.create(new Uint8Array(await load(Plate.OCR_FILE)), opts);
    return { ort, det, ocr, async release() { for (const x of [det, ocr]) { try { if (x.release) await x.release(); } catch (e) { /* já liberada */ } } } };
  };

  /**
   * Fração de pixels azuis na faixa de cima do recorte. A placa Mercosul tem a faixa azul "BRASIL";
   * a antiga não tem. Como placa física Mercosul só existe no formato Mercosul, a faixa decide o formato
   * quando os caracteres são ambíguos (ABC1I23 x ABC1123).
   */
  Plate.blueBand = (img) => {
    const rows = Math.max(1, Math.round(img.height * 0.3));
    let blue = 0, n = 0;
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < img.width; x++) {
        const o = (y * img.width + x) * 4, r = img.data[o], g = img.data[o + 1], b = img.data[o + 2];
        n++;
        if (b >= 80 && b - r >= 45 && b - g >= 15) blue++;
      }
    }
    return n ? blue / n : 0;
  };
  Plate.BLUE_BAND_MIN = 0.12;

  /** Aplica a pista visual: com faixa azul, fica com a leitura no formato Mercosul, se ela for plausível. */
  Plate.applyBand = (d, band) => {
    d.band = band;
    if (band >= Plate.BLUE_BAND_MIN && d.best.kind !== 'mercosul') {
      const m = d.options.find((o) => o.kind === 'mercosul');
      if (m && m.conf >= 1e-6) { d.best = m; d.byBand = true; }
    }
    return d;
  };

  /** Lê o recorte de uma placa: tenta o recorte justo e um com folga de 6%, e fica com o mais confiável. */
  Plate.readCrop = async (rt, img, box) => {
    const tries = [0, 0.06];
    let best = null;
    for (const m of tries) {
      const bw = box.x1 - box.x0, bh = box.y1 - box.y0;
      const c = Plate.crop(img, box.x0 - bw * m, box.y0 - bh * m, box.x1 + bw * m, box.y1 + bh * m);
      const input = new rt.ort.Tensor('uint8', Plate.ocrInput(c), [1, Plate.OCR_H, Plate.OCR_W, 3]);
      const out = await rt.ocr.run({ [rt.ocr.inputNames[0]]: input });
      const probs = (out.plate || out[rt.ocr.outputNames[0]]).data;
      const d = Plate.decode(probs);
      if (m === 0) d.bandValue = Plate.blueBand(c);
      if (!best || d.best.conf > best.best.conf) { if (best && best.bandValue != null) d.bandValue = best.bandValue; best = d; }
    }
    return Plate.applyBand(best, best.bandValue || 0);
  };

  async function detect(rt, img) {
    const lb = Plate.letterbox(img, Plate.DET_SIZE);
    const input = new rt.ort.Tensor('float32', lb.tensor, [1, 3, Plate.DET_SIZE, Plate.DET_SIZE]);
    const out = await rt.det.run({ [rt.det.inputNames[0]]: input });
    return Plate.parseDetections(out[rt.det.outputNames[0]].data, lb, img.width, img.height);
  }

  /**
   * Procura e lê as placas de uma imagem RGBA. Devolve [{ box, score, read }] em ordem de confiança.
   * Sem detecção na foto inteira, procura no centro ampliado; sem detecção ainda, trata a imagem inteira como a placa
   * quando o formato lembra uma placa recortada.
   */
  Plate.read = async (rt, img, opts) => {
    const live = !!(opts && opts.live); // câmera ao vivo: uma detecção por quadro, sem as buscas extras
    let boxes = await detect(rt, img);
    if (!boxes.length && !live) {
      // placa pequena no meio da foto: procura de novo só no centro (metade da largura e da altura), ampliado
      const ox = img.width / 4, oy = img.height / 4;
      const center = Plate.crop(img, ox, oy, ox + img.width / 2, oy + img.height / 2);
      boxes = (await detect(rt, center)).map((b) => ({ x0: b.x0 + ox, y0: b.y0 + oy, x1: b.x1 + ox, y1: b.y1 + oy, score: b.score }));
    }
    const found = [];
    for (const b of boxes.slice(0, live ? 2 : 4)) found.push({ box: b, score: b.score, read: await Plate.readCrop(rt, img, b) });
    if (!found.length && !live) {
      const ar = img.width / img.height;
      if (ar >= 1.4 && ar <= 5.5) {
        const b = { x0: 0, y0: 0, x1: img.width, y1: img.height, score: 0 };
        found.push({ box: b, score: 0, whole: true, read: await Plate.readCrop(rt, img, b) });
      }
    }
    return found.sort((a, b) => b.read.best.conf - a.read.best.conf);
  };

  /* ------------------------------------------------------------------ leitura ao vivo (câmera) */

  /** Limites da leitura ao vivo: poupam bateria e evitam aquecer o celular. */
  Plate.LIVE = {
    FPS: 3,            // no máximo 3 quadros analisados por segundo
    MIN_GAP_MS: 150,   // folga mínima entre duas análises, mesmo se a análise for lenta
    FRAME_MAX: 1280,   // lado maior do quadro analisado (px)
    IDLE_MS: 60000     // sem placa por 1 minuto: pausa a análise
  };

  /** Espera antes da próxima análise, descontando o tempo que a análise levou. */
  Plate.liveDelay = (elapsedMs, fps, minGap) => {
    const f = fps || Plate.LIVE.FPS, g = minGap == null ? Plate.LIVE.MIN_GAP_MS : minGap;
    return Math.max(g, Math.round(1000 / f - (elapsedMs || 0)));
  };

  /**
   * Confirmação por repetição: a placa só é confirmada quando a mesma leitura aparece em `hits` dos
   * últimos `window` quadros analisados, cada uma com confiança mínima. Depois de confirmar, a mesma
   * placa fica em espera por `cooldownMs` (não confirma de novo enquanto a câmera continua nela).
   * push(found, agora) recebe o resultado de Plate.read e devolve
   * { state: 'searching' | 'candidate' | 'confirmed' | 'seen', plate, hits, conf, top }.
   */
  Plate.createTracker = (opts) => {
    const o = Object.assign({ window: 6, hits: 3, minConf: 0.5, minScore: 0.35, cooldownMs: 5000 }, opts || {});
    let hist = [], last = null;
    return {
      opts: o,
      push(found, now) {
        const t = now == null ? Date.now() : now;
        const top = (found || []).find((f) => f && f.read && f.read.best && f.read.best.conf >= o.minConf && (f.whole || f.score >= o.minScore)) || null;
        const p = top ? top.read.best.plate : null;
        hist.push({ p, conf: top ? top.read.best.conf : 0 });
        if (hist.length > o.window) hist.shift();
        const count = {};
        for (const h of hist) if (h.p) count[h.p] = (count[h.p] || 0) + 1;
        let cand = null, n = 0;
        for (const k of Object.keys(count)) if (count[k] > n || (count[k] === n && k === p)) { cand = k; n = count[k]; }
        const box = top && top.box;
        if (!cand) return { state: 'searching', plate: null, hits: 0, conf: 0, top: null };
        const confs = hist.filter((h) => h.p === cand).map((h) => h.conf);
        const conf = confs.reduce((a, b) => a + b, 0) / confs.length;
        const candTop = top && p === cand ? top : null;
        if (last && last.plate === cand && t - last.at < o.cooldownMs) {
          last.at = t; // continua vendo a mesma placa: renova a espera
          return { state: 'seen', plate: cand, hits: n, conf, top: candTop, box };
        }
        if (n >= o.hits && candTop) {
          last = { plate: cand, at: t };
          hist = [];
          return { state: 'confirmed', plate: cand, hits: n, conf, top: candTop, box };
        }
        return { state: 'candidate', plate: cand, hits: n, conf, top: candTop, box };
      },
      reset(keepCooldown) { hist = []; if (!keepCooldown) last = null; }
    };
  };

  /** Caixa da foto analisada -> retângulo na tela, para um vídeo exibido com object-fit: cover. */
  Plate.coverRect = (box, vw, vh, cw, ch) => {
    const s = Math.max(cw / vw, ch / vh), ox = (cw - vw * s) / 2, oy = (ch - vh * s) / 2;
    return { x: box.x0 * s + ox, y: box.y0 * s + oy, w: (box.x1 - box.x0) * s, h: (box.y1 - box.y0) * s };
  };

  /* ------------------------------------------------------------------ registro de placas */

  const clip = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);

  /** Normaliza um registro (vindo do formulário ou de um backup). Devolve null se a placa não é válida. */
  Plate.sanitizeRecord = (r, now) => {
    if (!r || typeof r !== 'object') return null;
    const plate = Plate.clean(r.plate);
    if (!Plate.kind(plate)) return null;
    const t = now || Date.now();
    const ano = clip(r.ano, 9);
    const rec = {
      id: /^[A-Za-z0-9_-]{4,40}$/.test(String(r.id || '')) ? String(r.id) : 'pl_' + t.toString(36) + Math.random().toString(36).slice(2, 8),
      plate,
      marca: clip(r.marca, 40), modelo: clip(r.modelo, 60), ano: /^[0-9/ -]*$/.test(ano) ? ano : '',
      cor: clip(r.cor, 30), nota: clip(r.nota, 300),
      createdAt: Number.isFinite(r.createdAt) ? r.createdAt : t,
      updatedAt: Number.isFinite(r.updatedAt) ? r.updatedAt : t
    };
    if (typeof r.thumb === 'string' && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(r.thumb) && r.thumb.length <= 40000) rec.thumb = r.thumb;
    return rec;
  };

  /** Junta registros de um backup aos existentes sem sobrescrever (mesmo id fica o do aparelho). */
  Plate.mergeRecords = (existing, incoming, max) => {
    const lim = max || 5000;
    const out = (Array.isArray(existing) ? existing : []).slice();
    const ids = new Set(out.map((r) => r.id));
    let added = 0;
    for (const r of Array.isArray(incoming) ? incoming : []) {
      const s = Plate.sanitizeRecord(r);
      if (!s || ids.has(s.id) || out.length >= lim) continue;
      ids.add(s.id); out.push(s); added++;
    }
    return { records: out, added };
  };

  /** Busca por placa (em qualquer dos dois formatos), marca, modelo, cor ou nota. */
  Plate.search = (records, q) => {
    const t = String(q || '').trim().toUpperCase();
    if (!t) return records.slice();
    const c = Plate.clean(t), eq = Plate.equivalent(c);
    return records.filter((r) => {
      if (c && (r.plate.includes(c) || (eq && r.plate === eq) || (Plate.equivalent(r.plate) || '').includes(c))) return true;
      return [r.marca, r.modelo, r.cor, r.nota, r.ano].some((v) => String(v || '').toUpperCase().includes(t));
    });
  };

  /** Planilha das placas salvas (';', CRLF, BOM UTF-8), com fórmulas neutralizadas. */
  Plate.CSV_COLUMNS = ['Placa', 'Formato', 'Equivalente', 'Marca', 'Modelo', 'Ano', 'Cor', 'Observação', 'Salva em', 'Alterada em'];
  Plate.cell = (v) => {
    let s = String(v == null ? '' : v);
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+([.,]\d+)?$/.test(s)) s = "'" + s;
    return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  Plate.toCsv = (records) => {
    const iso = (t) => { const d = new Date(t); return isNaN(d) ? '' : d.toISOString().slice(0, 16).replace('T', ' '); };
    const rows = (records || []).map((r) => [Plate.format(r.plate), Plate.kind(r.plate) === 'antiga' ? 'Antiga' : 'Mercosul',
      Plate.format(Plate.equivalent(r.plate) || ''), r.marca, r.modelo, r.ano, r.cor, r.nota, iso(r.createdAt), iso(r.updatedAt)]);
    return '\uFEFF' + [Plate.CSV_COLUMNS, ...rows].map((r) => r.map(Plate.cell).join(';')).join('\r\n') + '\r\n';
  };

  /* ------------------------------------------------------------------ consulta oficial (opcional) */

  /** App oficial e gratuito do governo para consultar veículo pela placa (marca/modelo, ano, cor, roubo e furto). */
  Plate.SINESP_PLAY = 'https://play.google.com/store/apps/details?id=br.gov.sinesp.cidadao.android';
  Plate.SINESP_GOVBR = 'https://www.gov.br/pt-br/servicos/consultar-veiculo';

  root.Plate = Plate;
  if (typeof module !== 'undefined' && module.exports) module.exports = Plate;
})(typeof self !== 'undefined' ? self : this);
