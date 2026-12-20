/* Azure Scanner - extração de fórmulas em LaTeX (Etapa 5).
 * Modelo: pix2tex (LaTeX-OCR), licença MIT, convertido para ONNX (encoder, resizer e decoder) e
 * executado com onnxruntime-web. O pré-processamento replica pix2tex (recorte pela tinta, escala
 * máxima, preenchimento, redimensionamento previsto pelo resizer) e o pós-processamento replica
 * post_process do pix2tex. Os parâmetros vêm do manifesto publicado com o modelo.
 * Dependências injetáveis (cache, fetch, runtime) para testes sem o modelo real. */
(function (root) {
  'use strict';

  const Latex = {};
  Latex.CACHE_NAME = 'azure-scanner-models';
  Latex.DIR = './models/ai/latex/'; // chaves no Cache Storage (padrão dos modelos do app)
  // Modelo publicado junto com o app, na raiz (o build não aceita subpastas).
  Latex.BASE = './';
  Latex.MANIFEST = 'latex-manifest.json';

  const REQUIRED = ['mean', 'std', 'bos', 'eos', 'maxLen', 'maxW', 'maxH', 'minW', 'minH', 'step', 'bins',
    'files', 'vocab', 'encoder', 'resizer', 'decoder'];

  Latex.validateManifest = (m) => {
    for (const k of REQUIRED) if (m[k] === undefined || m[k] === null) throw new Error('Manifesto incompleto: ' + k);
    for (const k of ['maxW', 'maxH', 'minW', 'minH', 'step', 'bins', 'maxLen']) {
      if (!(m[k] > 0)) throw new Error('Manifesto: valor inválido em ' + k);
    }
    if (!Array.isArray(m.files)) throw new Error('Manifesto: lista de arquivos inválida');
    for (const k of ['vocab', 'encoder', 'resizer', 'decoder']) {
      if (!m.files.includes(m[k])) throw new Error('Manifesto: ' + k + ' fora dos arquivos');
    }
    return m;
  };

  Latex.path = (file) => Latex.DIR + file;

  /** Instalado somente com manifesto válido e todos os arquivos listados no cache. */
  Latex.isInstalled = async (cache) => {
    const mres = await cache.match(Latex.path(Latex.MANIFEST));
    if (!mres) return false;
    let m;
    try { m = Latex.validateManifest(await mres.clone().json()); } catch (e) { return false; }
    for (const f of m.files) if (!(await cache.match(Latex.path(f)))) return false;
    return true;
  };

  Latex.size = async (cache) => {
    const mres = await cache.match(Latex.path(Latex.MANIFEST));
    if (!mres) return 0;
    const m = await mres.clone().json();
    let total = 0;
    for (const f of m.files) {
      const r = await cache.match(Latex.path(f));
      if (r) total += (await r.clone().blob()).size;
    }
    return total;
  };

  /** Baixa manifesto e arquivos antes de gravar: instalação atômica. */
  Latex.install = async (cache, fetchFn, onProgress, base) => {
    const b = base || Latex.BASE;
    if (!b) throw new Error('Modelo de fórmulas ainda não publicado. Aguarde a publicação do modelo convertido.');
    const mres = await fetchFn(b + Latex.MANIFEST);
    if (!mres.ok) throw new Error('Manifesto indisponível (HTTP ' + mres.status + ')');
    const manifestText = await mres.text();
    const m = Latex.validateManifest(JSON.parse(manifestText));
    const blobs = [];
    let received = 0;
    for (const f of m.files) {
      const res = await fetchFn(b + f);
      if (!res.ok) throw new Error('Download falhou em ' + f + ' (HTTP ' + res.status + ')');
      const blob = await res.blob();
      blobs.push({ f, blob });
      received += blob.size;
      if (onProgress) onProgress(received);
    }
    for (const { f, blob } of blobs) await cache.put(Latex.path(f), new Response(blob));
    await cache.put(Latex.path(Latex.MANIFEST), new Response(manifestText));
    return received;
  };

  Latex.remove = async (cache) => {
    const mres = await cache.match(Latex.path(Latex.MANIFEST));
    if (mres) {
      const m = await mres.clone().json();
      for (const f of m.files) await cache.delete(Latex.path(f));
    }
    await cache.delete(Latex.path(Latex.MANIFEST));
  };

  /** Carrega manifesto e vocabulário do cache. */
  Latex.load = async (cache) => {
    const mres = await cache.match(Latex.path(Latex.MANIFEST));
    if (!mres) throw new Error('Modelo de fórmulas não instalado');
    const m = Latex.validateManifest(await mres.json());
    const vres = await cache.match(Latex.path(m.vocab));
    if (!vres) throw new Error('Vocabulário do modelo ausente');
    const vocab = await vres.json();
    if (!Array.isArray(vocab)) throw new Error('Vocabulário inválido');
    return { manifest: m, vocab };
  };

  /** Arredondamento half-to-even, igual ao np.round do Python usado na referência. */
  const roundEven = (x) => {
    const f = Math.floor(x), d = x - f;
    if (d > 0.5) return f + 1;
    if (d < 0.5) return f;
    return f % 2 === 0 ? f : f + 1;
  };

  /** Escala de cinza igual ao cv2.cvtColor usado pelo pix2tex (luminância, arredondada). */
  Latex.grayscale = (img) => {
    const n = img.w * img.h;
    const g = new Float64Array(n);
    for (let j = 0, i = 0; j < n; j++, i += 4) {
      g[j] = roundEven(0.299 * img.data[i] + 0.587 * img.data[i + 1] + 0.114 * img.data[i + 2]);
    }
    return { data: g, w: img.w, h: img.h };
  };

  /** Amostragem bilinear (centro do pixel), usada para escalar a imagem. */
  Latex.resizeBilinear = (src, nw, nh) => {
    const { data, w, h } = src;
    const out = new Float64Array(nw * nh);
    const xi0 = new Int32Array(nw), xi1 = new Int32Array(nw), xt = new Float64Array(nw);
    for (let x = 0; x < nw; x++) {
      const p = Math.min(w - 1, Math.max(0, (x + 0.5) * w / nw - 0.5));
      xi0[x] = Math.floor(p); xi1[x] = Math.min(w - 1, xi0[x] + 1); xt[x] = p - xi0[x];
    }
    for (let y = 0; y < nh; y++) {
      const p = Math.min(h - 1, Math.max(0, (y + 0.5) * h / nh - 0.5));
      const y0 = Math.floor(p), y1 = Math.min(h - 1, y0 + 1), ty = p - y0;
      for (let x = 0; x < nw; x++) {
        const a = data[y0 * w + xi0[x]], b = data[y0 * w + xi1[x]];
        const c = data[y1 * w + xi0[x]], d = data[y1 * w + xi1[x]];
        const tx = xt[x];
        out[y * nw + x] = (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
      }
    }
    return { data: out, w: nw, h: nh };
  };

  /**
   * Equivalente a pix2tex.utils.pad: normaliza, inverte para tinta escura em fundo claro,
   * recorta pela caixa da tinta e completa com branco até múltiplos de 32.
   */
  Latex.inkPad = (img) => {
    const { data: g, w, h } = img;
    const n = w * h;
    let mn = Infinity, mx = -Infinity;
    for (let i = 0; i < n; i++) { if (g[i] < mn) mn = g[i]; if (g[i] > mx) mx = g[i]; }
    if (!(mx > mn)) throw new Error('Imagem sem contraste para a fórmula');
    const d = new Float64Array(n);
    let sum = 0;
    for (let i = 0; i < n; i++) { d[i] = (g[i] - mn) / (mx - mn) * 255; sum += d[i]; }
    const light = sum / n > 128;
    const ink = new Uint8Array(n);
    let x0 = w, x1 = -1, y0 = h, y1 = -1;
    for (let i = 0; i < n; i++) {
      const isInk = light ? d[i] < 128 : d[i] > 128;
      if (!light) d[i] = 255 - d[i];
      if (isInk) {
        ink[i] = 1;
        const y = (i / w) | 0, x = i - y * w;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
    if (x1 < 0) throw new Error('Nenhuma tinta encontrada na área selecionada');
    const ch = y1 - y0 + 1, cw = x1 - x0 + 1;
    const H = Math.ceil(ch / 32) * 32, W = Math.ceil(cw / 32) * 32;
    const out = new Float64Array(H * W).fill(255);
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        const v = roundEven(d[(y0 + y) * w + x0 + x]);
        out[y * W + x] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
    }
    return { data: out, w: W, h: H };
  };

  /** Equivalente a pix2tex.utils.minmax_size: reduz se passar do máximo e completa o mínimo. */
  Latex.minMax = (img, m) => {
    let cur = img;
    const r = Math.max(img.w / m.maxW, img.h / m.maxH);
    if (r > 1) cur = Latex.resizeBilinear(img, Math.floor(img.w / r), Math.floor(img.h / r));
    const H = Math.max(cur.h, m.minH), W = Math.max(cur.w, m.minW);
    if (H === cur.h && W === cur.w) return cur;
    const out = new Float64Array(H * W).fill(255);
    for (let y = 0; y < cur.h; y++) for (let x = 0; x < cur.w; x++) out[y * W + x] = cur.data[y * cur.w + x];
    return { data: out, w: W, h: H };
  };

  /** Tensor [1,1,h,w] normalizado com média e desvio do manifesto. */
  Latex.toTensor = (img, m) => {
    const t = new Float32Array(img.w * img.h);
    for (let i = 0; i < t.length; i++) t[i] = (img.data[i] / 255 - m.mean) / m.std;
    return t;
  };

  /** Decodificação gulosa: escolhe o token de maior logit até eos ou maxLen. */
  Latex.greedyDecode = async (stepFn, m) => {
    const ids = [m.bos];
    for (let i = 0; i < m.maxLen; i++) {
      const logits = await stepFn(ids);
      let best = 0, bv = -Infinity;
      for (let v = 0; v < logits.length; v++) if (logits[v] > bv) { bv = logits[v]; best = v; }
      if (best === m.eos) break;
      ids.push(best);
    }
    return ids.slice(1);
  };

  /** Converte ids em texto LaTeX, ignorando tokens especiais. */
  Latex.detokenize = (ids, vocab, m) => {
    const special = new Set([m.bos, m.eos, m.pad].filter((x) => x !== undefined && x !== null));
    const join = m.tokenJoin === undefined ? ' ' : m.tokenJoin;
    return ids.filter((id) => !special.has(id) && vocab[id] !== undefined)
      .map((id) => vocab[id]).join(join).replace(/\s+/g, ' ').trim();
  };

  /** Equivalente a pix2tex.post_process: remove espaços dentro de \operatorname, \text etc. e entre símbolos. */
  Latex.postProcess = (s) => {
    const textRe = /(\\(?:operatorname|mathrm|text|mathbf)\s?\*? \{.*?\})/g;
    const noletter = '[^\\p{L}]';
    const letter = '[a-zA-Z]';
    let news = s.replace(textRe, (m0) => m0.replace(/ /g, ''));
    for (;;) {
      const cur = news;
      news = news.replace(new RegExp('(?!\\\\ )(' + noletter + ')\\s+?(' + noletter + ')', 'gu'), '$1$2');
      news = news.replace(new RegExp('(?!\\\\ )(' + noletter + ')\\s+?(' + letter + ')', 'gu'), '$1$2');
      news = news.replace(new RegExp('(' + letter + ')\\s+?(' + noletter + ')', 'gu'), '$1$2');
      if (news === cur) return cur;
    }
  };

  /**
   * Reconhece a fórmula de uma imagem RGBA {data, w, h}.
   * runtime.predictBin(tensor, dims) -> índice da faixa de largura (resizer)
   * runtime.encode(tensor, dims)     -> memória do encoder (assíncrono)
   * runtime.decodeStep(ids, memory)  -> logits (Float32Array) do próximo token (assíncrono)
   */
  Latex.recognize = async (img, loaded, runtime) => {
    const { manifest: m, vocab } = loaded;
    const base = Latex.minMax(Latex.inkPad(Latex.grayscale(img)), m);
    let W = base.w, Hh = base.h, r = 1, cur = null, input = null;
    for (let it = 0; it < 10; it++) {
      Hh = Math.trunc(Hh * r);
      cur = Latex.inkPad(Latex.minMax(Latex.resizeBilinear(base, W, Hh), m));
      input = Latex.toTensor(cur, m);
      const newW = (await runtime.predictBin(input, [1, 1, cur.h, cur.w]) + 1) * m.step;
      W = newW;
      if (newW === cur.w) break;
      r = newW / cur.w;
    }
    const memory = await runtime.encode(input, [1, 1, cur.h, cur.w]);
    const ids = await Latex.greedyDecode((soFar) => runtime.decodeStep(soFar, memory), m);
    return Latex.postProcess(Latex.detokenize(ids, vocab, m));
  };

  /**
   * Runtime ONNX (onnxruntime-web). source(file) devolve a URL ou o buffer do arquivo:
   * no app, a URL em ./models/ai/latex/ (atendida pelo cache do service worker).
   */
  Latex.createOrtRuntime = async (ort, m, source) => {
    const src = source || ((f) => Latex.path(f));
    if (ort.env && ort.env.wasm) {
      ort.env.wasm.wasmPaths = (typeof root.location !== 'undefined' && root.location && root.location.href)
        ? new URL('./', root.location.href).href : './'; // ort-wasm-simd.wasm publicado com o app
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;
    }
    const enc = await ort.InferenceSession.create(src(m.encoder));
    const rz = await ort.InferenceSession.create(src(m.resizer));
    const dec = await ort.InferenceSession.create(src(m.decoder));
    const firstOut = (out) => out[Object.keys(out)[0]];
    return {
      async predictBin(data, dims) {
        const out = await rz.run({ image: new ort.Tensor('float32', data, dims) });
        const logits = firstOut(out).data;
        let best = 0;
        for (let i = 1; i < logits.length; i++) if (logits[i] > logits[best]) best = i;
        return best;
      },
      async encode(data, dims) {
        const out = await enc.run({ image: new ort.Tensor('float32', data, dims) });
        return firstOut(out);
      },
      async decodeStep(ids, memory) {
        const feeds = {
          ids: new ort.Tensor('int64', BigInt64Array.from(ids.map((x) => BigInt(x))), [1, ids.length]),
          memory
        };
        const out = await dec.run(feeds);
        const logits = firstOut(out);
        const V = logits.dims[logits.dims.length - 1];
        return logits.data.slice(logits.data.length - V);
      }
    };
  };

  Latex.VENDOR_SCRIPT = './ort.min.js';
  Latex.loadEngine = function (doc) {
    doc = doc || root.document;
    if (root.ort) return Promise.resolve(root.ort);
    return new Promise((resolve, reject) => {
      const s = doc.createElement('script');
      s.src = Latex.VENDOR_SCRIPT;
      s.onload = () => (root.ort ? resolve(root.ort) : reject(new Error('Motor ONNX indisponível')));
      s.onerror = () => reject(new Error('Motor ONNX (ort.min.js) não encontrado nesta instalação do app.'));
      doc.head.appendChild(s);
    });
  };

  root.Latex = Latex;
  if (typeof module !== 'undefined' && module.exports) module.exports = Latex;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this));
