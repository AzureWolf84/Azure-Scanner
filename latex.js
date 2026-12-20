/* Azure Scanner - extração de fórmulas em LaTeX.
 * Modelo: pix2tex (LaTeX-OCR, Lukas Blecher) exportado para ONNX pelo projeto RapidLatexOCR (RapidAI). Licença MIT.
 * Execução local com onnxruntime-web: depois do download único, tudo roda no aparelho.
 *
 * Pipeline (idêntico ao pacote de referência rapid_latex_ocr 0.0.9):
 *   imagem -> recorte justo do texto + múltiplo de 32 -> laço do "image_resizer" (escolhe a largura ideal)
 *   -> encoder (ViT) -> decoder autorregressivo (guloso) -> ids -> texto -> limpeza de espaços.
 * O redimensionamento reproduz o filtro do Pillow (bilinear / Lanczos, com aritmética de 8 bits),
 * porque o modelo foi treinado com essa reamostragem.
 * Dependências injetáveis (cache, fetch, runtime) para testes sem o modelo real. */
(function (root) {
  'use strict';

  const Latex = {};
  Latex.CACHE_NAME = 'azure-scanner-models';
  Latex.DIR = './models/ai/latex/';

  // Fontes dos arquivos, na ordem de tentativa. Cada arquivo é conferido por SHA-256 antes de ser gravado;
  // uma fonte que devolva outro conteúdo é descartada e a próxima é tentada.
  Latex.SOURCES = [
    'https://huggingface.co/inYourOwnBrowser/rapid-latex-ocr-onnx/resolve/main/',
    'https://github.com/RapidAI/RapidLaTeXOCR/releases/download/v0.0.0/'
  ];
  Latex.BASE = Latex.SOURCES[0];

  // Parâmetros do modelo (vêm do config.yaml e do código do pacote de referência).
  Latex.MANIFEST = {
    name: 'rapid-latex-ocr',
    license: 'MIT',
    resizer: 'image_resizer.onnx',
    encoder: 'encoder.onnx',
    decoder: 'decoder.onnx',
    vocab: 'tokenizer.json',
    files: ['image_resizer.onnx', 'encoder.onnx', 'decoder.onnx', 'tokenizer.json'],
    sizes: { 'image_resizer.onnx': 38967751, 'encoder.onnx': 89008136, 'decoder.onnx': 50952726, 'tokenizer.json': 24174 },
    sha256: {
      'image_resizer.onnx': 'e0b075c39700f64d50400f39c8fc186bbb3b5d84d31864008313f376603aca9d',
      'encoder.onnx': '01bf5dc25539ca0cd5b1bd29296ea495977a6ba5f629dc4178277809d26e5e7d',
      'decoder.onnx': 'bd695497bf1b22279b7626f5916c79226e1e244c84355f8da7edfd2d921d0072',
      'tokenizer.json': '1dc27b18d6a518d0d5ff3f4bb7bd98521fe80ad39e5b2a246d4109f1bb9d5019'
    },
    mean: 0.7931, std: 0.1738,
    bos: 1, eos: 2, pad: 0, maxLen: 512,
    maxW: 672, maxH: 192, minW: 32, minH: 32
  };

  const REQUIRED = ['resizer', 'encoder', 'decoder', 'vocab', 'files', 'mean', 'std', 'bos', 'eos', 'maxLen',
    'maxW', 'maxH', 'minW', 'minH'];

  Latex.validateManifest = (m) => {
    for (const k of REQUIRED) if (m[k] === undefined || m[k] === null) throw new Error('Manifesto incompleto: ' + k);
    if (!(m.maxW > 0 && m.maxH > 0 && m.minW > 0 && m.minH > 0)) throw new Error('Manifesto: tamanho de entrada inválido');
    if (!Array.isArray(m.files)) throw new Error('Manifesto: lista de arquivos inválida');
    for (const k of ['resizer', 'encoder', 'decoder', 'vocab']) {
      if (!m.files.includes(m[k])) throw new Error('Manifesto: ' + k + ' fora da lista de arquivos');
    }
    return m;
  };

  Latex.path = (file) => Latex.DIR + file;

  /** Instalado somente com manifesto válido e todos os arquivos listados no cache. */
  Latex.isInstalled = async (cache) => {
    const mres = await cache.match(Latex.path('manifest.json'));
    if (!mres) return false;
    let m;
    try { m = Latex.validateManifest(await mres.clone().json()); } catch (e) { return false; }
    for (const f of m.files) if (!(await cache.match(Latex.path(f)))) return false;
    return true;
  };

  Latex.size = async (cache) => {
    const mres = await cache.match(Latex.path('manifest.json'));
    if (!mres) return 0;
    const m = await mres.clone().json();
    let total = 0;
    for (const f of m.files) {
      const r = await cache.match(Latex.path(f));
      if (r) total += (await r.clone().blob()).size;
    }
    return total;
  };

  const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  async function sha256Of(blob) {
    let subtle = root.crypto && root.crypto.subtle;
    if (!subtle && typeof require === 'function') { try { subtle = require('crypto').webcrypto.subtle; } catch (e) { /* sem verificação */ } }
    if (!subtle) return null; // contexto sem WebCrypto (não seguro): sem como conferir
    return hex(await subtle.digest('SHA-256', await blob.arrayBuffer()));
  }

  /** Lê o corpo da resposta informando o progresso. */
  async function readBlob(res, onChunk) {
    if (res.body && res.body.getReader) {
      const reader = res.body.getReader();
      const parts = [];
      let got = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        got += value.length;
        if (onChunk) onChunk(got);
      }
      return new Blob(parts);
    }
    const blob = await res.blob();
    if (onChunk) onChunk(blob.size);
    return blob;
  }

  /**
   * Baixa todos os arquivos, confere o SHA-256 e só então grava no cache: instalação atômica.
   * base: texto ou lista de textos (fontes alternativas). Retorna o total de bytes.
   */
  Latex.install = async (cache, fetchFn, onProgress, base, manifest) => {
    const m = Latex.validateManifest(manifest || Latex.MANIFEST);
    const sources = base ? (Array.isArray(base) ? base : [base]) : Latex.SOURCES;
    if (!sources.length) throw new Error('Nenhuma fonte configurada para o modelo de fórmulas.');
    const blobs = [];
    let done = 0;
    for (const f of m.files) {
      let blob = null;
      const errors = [];
      for (const b of sources) {
        try {
          const res = await fetchFn(b + f);
          if (!res || !res.ok) throw new Error('Download falhou em ' + f + ' (HTTP ' + (res ? res.status : '?') + ')');
          const got = await readBlob(res, (n) => { if (onProgress) onProgress(done + n); });
          const want = m.sha256 && m.sha256[f];
          if (want) {
            const have = await sha256Of(got);
            if (have !== null && have !== want) throw new Error('Arquivo ' + f + ' não confere com o esperado (SHA-256).');
          }
          blob = got;
          break;
        } catch (e) { errors.push(e.message); }
      }
      if (!blob) throw new Error(errors[0] || ('Download falhou em ' + f));
      blobs.push({ f, blob });
      done += blob.size;
      if (onProgress) onProgress(done);
    }
    for (const { f, blob } of blobs) await cache.put(Latex.path(f), new Response(blob));
    await cache.put(Latex.path('manifest.json'), new Response(JSON.stringify(m)));
    return done;
  };

  Latex.remove = async (cache) => {
    const mres = await cache.match(Latex.path('manifest.json'));
    if (mres) {
      const m = await mres.clone().json();
      for (const f of m.files) await cache.delete(Latex.path(f));
    }
    await cache.delete(Latex.path('manifest.json'));
  };

  /** Carrega manifesto e vocabulário (lista de textos indexada pelo id do token). */
  Latex.load = async (cache) => {
    const mres = await cache.match(Latex.path('manifest.json'));
    if (!mres) throw new Error('Modelo de fórmulas não instalado');
    const m = Latex.validateManifest(await mres.json());
    const vres = await cache.match(Latex.path(m.vocab));
    if (!vres) throw new Error('Vocabulário do modelo ausente');
    return { manifest: m, vocab: Latex.parseVocab(await vres.json()) };
  };

  /** Aceita lista pronta ou o tokenizer.json (BPE) do Hugging Face. */
  Latex.parseVocab = (j) => {
    if (Array.isArray(j)) return j;
    const v = j && j.model && j.model.vocab;
    if (!v || typeof v !== 'object') throw new Error('Vocabulário inválido');
    const out = [];
    for (const [tok, id] of Object.entries(v)) out[id] = tok;
    return out;
  };

  // ---------------------------------------------------------------- reamostragem (Pillow)

  const PREC = 22;
  const filters = {
    bilinear: { support: 1, f: (x) => { x = Math.abs(x); return x < 1 ? 1 - x : 0; } },
    lanczos: {
      support: 3,
      f: (x) => {
        if (x <= -3 || x >= 3) return 0;
        if (x === 0) return 1;
        const px = Math.PI * x;
        return (Math.sin(px) / px) * (Math.sin(px / 3) / (px / 3));
      }
    }
  };

  function coeffs(inSize, outSize, filt) {
    const scale = inSize / outSize;
    const fscale = Math.max(scale, 1);
    const support = filt.support * fscale;
    const out = new Array(outSize);
    for (let xx = 0; xx < outSize; xx++) {
      const center = (xx + 0.5) * scale;
      const xmin = Math.max(Math.trunc(center - support + 0.5), 0);
      const xmax = Math.min(Math.trunc(center + support + 0.5), inSize) - xmin;
      const k = new Array(xmax);
      let sum = 0;
      for (let x = 0; x < xmax; x++) { const w = filt.f((x + xmin - center + 0.5) / fscale); k[x] = w; sum += w; }
      const fixed = new Int32Array(xmax);
      for (let x = 0; x < xmax; x++) {
        const w = sum !== 0 ? k[x] / sum : k[x];
        fixed[x] = Math.trunc(w * (1 << PREC) + (w < 0 ? -0.5 : 0.5));
      }
      out[xx] = { xmin, k: fixed };
    }
    return out;
  }

  const clip8 = (v) => (v <= 0 ? 0 : v >= 255 ? 255 : v);

  /** Reduz/amplia uma imagem de 1 canal (Uint8Array) como o Pillow: horizontal e depois vertical. */
  Latex.resizeL = (src, w, h, nw, nh, name) => {
    if (nw === w && nh === h) return Uint8Array.from(src);
    const filt = filters[name];
    let cur = src, cw = w;
    if (nw !== w) {
      const c = coeffs(w, nw, filt);
      const dst = new Uint8Array(nw * h);
      for (let y = 0; y < h; y++) {
        const row = y * w;
        for (let x = 0; x < nw; x++) {
          const { xmin, k } = c[x];
          let ss = 1 << (PREC - 1);
          for (let i = 0; i < k.length; i++) ss += src[row + xmin + i] * k[i];
          dst[y * nw + x] = clip8(Math.floor(ss / (1 << PREC)));
        }
      }
      cur = dst; cw = nw;
    }
    if (nh !== h) {
      const c = coeffs(h, nh, filt);
      const dst = new Uint8Array(cw * nh);
      for (let y = 0; y < nh; y++) {
        const { xmin, k } = c[y];
        for (let x = 0; x < cw; x++) {
          let ss = 1 << (PREC - 1);
          for (let i = 0; i < k.length; i++) ss += cur[(xmin + i) * cw + x] * k[i];
          dst[y * cw + x] = clip8(Math.floor(ss / (1 << PREC)));
        }
      }
      cur = dst;
    }
    return cur;
  };

  // divisão inteira por decimal como o numpy (npy_divmod)
  function npFloorDiv(a, b) {
    let mod = a % b;
    let div = (a - mod) / b;
    if (mod) { if ((b < 0) !== (mod < 0)) { mod += b; div -= 1; } }
    if (div) { const fl = Math.floor(div); return div - fl > 0.5 ? fl + 1 : fl; }
    return 0;
  }

  // ---------------------------------------------------------------- pré-processamento

  /** RGBA (alpha composto sobre branco) -> cinza de 8 bits (mesma fórmula do Pillow para "L"). */
  Latex.toGray = (img) => {
    const n = img.w * img.h;
    const g = new Uint8Array(n);
    for (let j = 0, i = 0; j < n; j++, i += 4) {
      const a = img.data[i + 3] === undefined ? 255 : img.data[i + 3];
      let r = img.data[i], gg = img.data[i + 1], b = img.data[i + 2];
      if (a !== 255) { r = (r * a + 255 * (255 - a)) / 255; gg = (gg * a + 255 * (255 - a)) / 255; b = (b * a + 255 * (255 - a)) / 255; }
      g[j] = (r * 19595 + gg * 38470 + b * 7471 + 0x8000) >> 16;
    }
    return { data: g, w: img.w, h: img.h };
  };

  /**
   * Recorte justo do texto, com polaridade corrigida (texto escuro sobre fundo claro), e preenchimento
   * até múltiplo de 32. Equivale ao PreProcess.pad do pacote de referência.
   */
  Latex.pad = (g, divable) => {
    divable = divable || 32;
    const { data, w, h } = g;
    let mn = 255, mx = 0;
    for (let i = 0; i < data.length; i++) { const v = data[i]; if (v < mn) mn = v; if (v > mx) mx = v; }
    if (mx === mn) throw new Error('Imagem sem conteúdo: nenhuma fórmula encontrada.');
    const f = new Float64Array(data.length);
    let sum = 0;
    for (let i = 0; i < data.length; i++) { f[i] = (data[i] - mn) / (mx - mn) * 255; sum += f[i]; }
    const lightBg = sum / data.length > 128; // fundo claro: o texto é o que está abaixo do limiar
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0, i = 0; y < h; y++) {
      for (let x = 0; x < w; x++, i++) {
        const on = lightBg ? f[i] < 128 : f[i] > 128;
        if (on) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      }
    }
    if (x1 < 0) throw new Error('Imagem sem conteúdo: nenhuma fórmula encontrada.');
    const rw = x1 - x0 + 1, rh = y1 - y0 + 1;
    const pw = Math.ceil(rw / divable) * divable, ph = Math.ceil(rh / divable) * divable;
    const out = new Uint8Array(pw * ph).fill(255);
    for (let y = 0; y < rh; y++) {
      for (let x = 0; x < rw; x++) {
        let v = f[(y0 + y) * w + (x0 + x)];
        if (!lightBg) v = 255 - v; // texto claro sobre fundo escuro: inverte
        out[y * pw + x] = v <= 0 ? 0 : v >= 255 ? 255 : Math.trunc(v);
      }
    }
    return { data: out, w: pw, h: ph };
  };

  /** Limita ao tamanho máximo (mantendo a proporção) e completa até o mínimo. */
  Latex.minmax = (im, m) => {
    let { data, w, h } = im;
    const r = Math.max(w / m.maxW, h / m.maxH);
    if (r > 1) {
      const nw = Math.max(npFloorDiv(w, r), 1), nh = Math.max(npFloorDiv(h, r), 1);
      data = Latex.resizeL(data, w, h, nw, nh, 'bilinear'); w = nw; h = nh;
    }
    if (w < m.minW || h < m.minH) {
      const pw = Math.max(w, m.minW), ph = Math.max(h, m.minH);
      const out = new Uint8Array(pw * ph).fill(255);
      for (let y = 0; y < h; y++) out.set(data.subarray(y * w, y * w + w), y * pw);
      data = out; w = pw; h = ph;
    }
    return { data, w, h };
  };

  /** Normaliza (float32) -> tensor [1,1,h,w]. */
  Latex.normalize = (im, m) => {
    const mean = Math.fround(Math.fround(m.mean) * 255);
    const inv = Math.fround(1 / Math.fround(Math.fround(m.std) * 255));
    const out = new Float32Array(im.w * im.h);
    for (let i = 0; i < out.length; i++) out[i] = Math.fround(Math.fround(im.data[i] - mean) * inv);
    return out;
  };

  /**
   * Laço do image_resizer: ajusta a largura até estabilizar (no máximo 10 voltas).
   * resizeFn(Float32Array, dims) -> pontuações por largura (índice * 32 + 32).
   * Retorna { data: Float32Array, dims: [1,1,h,w] } já pronto para o encoder.
   */
  Latex.prepare = async (img, m, resizeFn) => {
    const base = Latex.minmax(Latex.pad(Latex.toGray(img)), m);
    let r = 1, w = base.w, h = base.h;
    let final = null;
    for (let i = 0; i < 10; i++) {
      h = Math.trunc(h * r);
      let cur = base;
      if (!(w === base.w && h === base.h)) {
        cur = { data: Latex.resizeL(base.data, base.w, base.h, w, h, r > 1 ? 'bilinear' : 'lanczos'), w, h };
      }
      const padded = Latex.pad(Latex.minmax(cur, m));
      final = { data: Latex.normalize(padded, m), dims: [1, 1, padded.h, padded.w] };
      const scores = await resizeFn(final.data, final.dims);
      let best = 0, bv = -Infinity;
      for (let k = 0; k < scores.length; k++) if (scores[k] > bv) { bv = scores[k]; best = k; }
      w = (best + 1) * 32;
      if (w === padded.w) break;
      r = w / padded.w;
    }
    return final;
  };

  // ---------------------------------------------------------------- decodificação

  /** Decodificação gulosa: escolhe o token de maior logit até eos ou maxLen. */
  Latex.greedyDecode = async (stepFn, m) => {
    const ids = [m.bos];
    for (let i = 0; i < m.maxLen; i++) {
      const logits = await stepFn(ids);
      let best = 0, bv = -Infinity;
      for (let v = 0; v < logits.length; v++) if (logits[v] > bv) { bv = logits[v]; best = v; }
      ids.push(best);
      if (best === m.eos) break;
    }
    return ids.slice(1);
  };

  /** Ids -> texto: junta os tokens, "Ġ" vira espaço e tokens especiais somem. */
  Latex.detokenize = (ids, vocab, m) => {
    const special = new Set([m.bos, m.eos, m.pad].filter((x) => x !== undefined && x !== null));
    const join = m.tokenJoin === undefined ? '' : m.tokenJoin;
    return ids.filter((id) => !special.has(id) && vocab[id] !== undefined)
      .map((id) => vocab[id]).join(join).replace(/Ġ/g, ' ').trim();
  };

  /** Remove espaços desnecessários do LaTeX (mesma limpeza do pacote de referência). */
  Latex.postProcess = (s) => {
    const textReg = /(\\(operatorname|mathrm|text|mathbf)\s?\*? \{.*?\})/g;
    const names = Array.from(s.matchAll(textReg), (x) => x[1].replace(/ /g, ''));
    s = s.replace(textReg, () => names.shift());
    const noLetter = '[\\W_^\\d]', letter = '[a-zA-Z]';
    const r1 = new RegExp('(?!\\\\ )(' + noLetter + ')\\s+?(' + noLetter + ')', 'g');
    const r2 = new RegExp('(?!\\\\ )(' + noLetter + ')\\s+?(' + letter + ')', 'g');
    const r3 = new RegExp('(' + letter + ')\\s+?(' + noLetter + ')', 'g');
    for (;;) {
      let n = s.replace(r1, '$1$2');
      n = n.replace(r2, '$1$2');
      n = n.replace(r3, '$1$2');
      if (n === s) break;
      s = n;
    }
    return s;
  };

  /**
   * Reconhece a fórmula de uma imagem RGBA {data, w, h}.
   * runtime.resize(tensorData, dims) -> pontuações de largura
   * runtime.encode(tensorData, dims) -> memória do encoder
   * runtime.decodeStep(ids, memory)  -> logits (Float32Array) do próximo token
   * runtime.releaseResizer()         -> opcional
   */
  Latex.recognize = async (img, loaded, runtime) => {
    const { manifest: m, vocab } = loaded;
    const input = await Latex.prepare(img, m, (d, dims) => runtime.resize(d, dims));
    if (runtime.releaseResizer) await runtime.releaseResizer();
    const memory = await runtime.encode(input.data, input.dims);
    const ids = await Latex.greedyDecode((soFar) => runtime.decodeStep(soFar, memory), m);
    return Latex.postProcess(Latex.detokenize(ids, vocab, m));
  };

  /**
   * Runtime ONNX (onnxruntime-web). As sessões são criadas só quando usadas e o redimensionador é liberado
   * antes do encoder, para reduzir o pico de memória em aparelhos modestos.
   */
  Latex.createOrtRuntime = async (ort, m) => {
    if (ort.env && ort.env.wasm) {
      ort.env.wasm.wasmPaths = (typeof root.location !== 'undefined' && root.location && root.location.href)
        ? new URL('./', root.location.href).href : './'; // ort-wasm-simd.wasm publicado com o app
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;
    }
    const sessions = {};
    const open = async (key) => {
      if (!sessions[key]) sessions[key] = await ort.InferenceSession.create(Latex.path(m[key]));
      return sessions[key];
    };
    return {
      async resize(data, dims) {
        const s = await open('resizer');
        const out = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', data, dims) });
        return out[s.outputNames[0]].data;
      },
      async releaseResizer() {
        const s = sessions.resizer;
        delete sessions.resizer;
        if (s && s.release) { try { await s.release(); } catch (e) { /* já liberada */ } }
      },
      async encode(data, dims) {
        const s = await open('encoder');
        const out = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', data, dims) });
        return out[s.outputNames[0]];
      },
      async decodeStep(ids, memory) {
        const s = await open('decoder');
        const n = ids.length;
        const feeds = {
          [s.inputNames[0]]: new ort.Tensor('int64', BigInt64Array.from(ids, (x) => BigInt(x)), [1, n]),
          [s.inputNames[1]]: new ort.Tensor('bool', new Uint8Array(n).fill(1), [1, n]),
          [s.inputNames[2]]: memory
        };
        const out = await s.run(feeds);
        const logits = out[s.outputNames[0]];
        const V = logits.dims[logits.dims.length - 1];
        return logits.data.subarray(logits.data.length - V);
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
