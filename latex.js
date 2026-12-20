/* Azure Scanner - extração de fórmulas em LaTeX (Etapa 5).
 * Modelo: pix2tex (LaTeX-OCR), licença MIT, convertido para ONNX e executado com onnxruntime-web.
 * Os parâmetros (tamanho de entrada, normalização, tokens especiais, limite de tamanho) vêm do
 * manifest.json publicado com o modelo: nada disso é fixo no código.
 * Dependências injetáveis (cache, fetch, runtime) para testes sem o modelo real. */
(function (root) {
  'use strict';

  const Latex = {};
  Latex.CACHE_NAME = 'azure-scanner-models';
  Latex.DIR = './models/ai/latex/';
  // Base de publicação do modelo convertido. Ainda não publicada: enquanto for null,
  // a instalação recusa com mensagem clara (sem URL inventada).
  Latex.BASE = null;

  const REQUIRED = ['inputH', 'inputW', 'mean', 'std', 'bos', 'eos', 'maxLen', 'files', 'vocab', 'encoder', 'decoder'];

  Latex.validateManifest = (m) => {
    for (const k of REQUIRED) if (m[k] === undefined || m[k] === null) throw new Error('Manifesto incompleto: ' + k);
    if (!(m.inputH > 0 && m.inputW > 0)) throw new Error('Manifesto: tamanho de entrada inválido');
    if (!Array.isArray(m.files) || !m.files.includes(m.vocab)) throw new Error('Manifesto: vocabulário fora dos arquivos');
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

  /** Baixa manifesto e arquivos antes de gravar: instalação atômica. */
  Latex.install = async (cache, fetchFn, onProgress, base) => {
    const b = base || Latex.BASE;
    if (!b) throw new Error('Modelo de fórmulas ainda não publicado. Aguarde a publicação do modelo convertido.');
    const mres = await fetchFn(b + 'manifest.json');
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
    await cache.put(Latex.path('manifest.json'), new Response(manifestText));
    return received;
  };

  Latex.remove = async (cache) => {
    const mres = await cache.match(Latex.path('manifest.json'));
    if (mres) {
      const m = await mres.clone().json();
      for (const f of m.files) await cache.delete(Latex.path(f));
    }
    await cache.delete(Latex.path('manifest.json'));
  };

  /** Carrega manifesto e vocabulário do cache. */
  Latex.load = async (cache) => {
    const mres = await cache.match(Latex.path('manifest.json'));
    if (!mres) throw new Error('Modelo de fórmulas não instalado');
    const m = Latex.validateManifest(await mres.json());
    const vres = await cache.match(Latex.path(m.vocab));
    if (!vres) throw new Error('Vocabulário do modelo ausente');
    const vocab = await vres.json();
    if (!Array.isArray(vocab)) throw new Error('Vocabulário inválido');
    return { manifest: m, vocab };
  };

  /**
   * Pré-processamento: escala de cinza, redimensiona mantendo a proporção, preenche com branco,
   * normaliza com média e desvio do manifesto. Saída: Float32Array [1,1,inputH,inputW].
   */
  Latex.preprocess = (img, m) => {
    const H = m.inputH, W = m.inputW;
    const gray = new Float32Array(img.w * img.h);
    for (let j = 0, i = 0; j < img.w * img.h; j++, i += 4) {
      gray[j] = (0.299 * img.data[i] + 0.587 * img.data[i + 1] + 0.114 * img.data[i + 2]) / 255;
    }
    const scale = Math.min(H / img.h, W / img.w);
    const nh = Math.max(1, Math.min(H, Math.round(img.h * scale)));
    const nw = Math.max(1, Math.min(W, Math.round(img.w * scale)));
    const out = new Float32Array(H * W).fill(1); // branco
    for (let y = 0; y < nh; y++) {
      const sy = Math.max(0, Math.min(img.h - 1, (y + 0.5) / scale - 0.5));
      const y0 = Math.max(0, Math.floor(sy)), y1 = Math.min(img.h - 1, y0 + 1), ty = sy - y0;
      for (let x = 0; x < nw; x++) {
        const sx = Math.max(0, Math.min(img.w - 1, (x + 0.5) / scale - 0.5));
        const x0 = Math.max(0, Math.floor(sx)), x1 = Math.min(img.w - 1, x0 + 1), tx = sx - x0;
        const a = gray[y0 * img.w + x0], b = gray[y0 * img.w + x1];
        const c = gray[y1 * img.w + x0], d = gray[y1 * img.w + x1];
        out[y * W + x] = (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
      }
    }
    for (let i = 0; i < out.length; i++) out[i] = (out[i] - m.mean) / m.std;
    return out;
  };

  /** Decodificação gulosa: escolhe o token de maior logit até eos ou maxLen. */
  Latex.greedyDecode = (stepFn, m) => {
    const ids = [m.bos];
    for (let i = 0; i < m.maxLen; i++) {
      const logits = stepFn(ids);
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

  /**
   * Reconhece a fórmula de uma imagem RGBA.
   * runtime.encode(tensorData, dims) -> memória do encoder
   * runtime.decodeStep(ids, memory)  -> logits (Float32Array) do próximo token
   */
  Latex.recognize = (img, loaded, runtime) => {
    const { manifest: m, vocab } = loaded;
    const input = Latex.preprocess(img, m);
    const memory = runtime.encode(input, [1, 1, m.inputH, m.inputW]);
    const ids = Latex.greedyDecode((soFar) => runtime.decodeStep(soFar, memory), m);
    return Latex.detokenize(ids, vocab, m);
  };

  /** Runtime ONNX (onnxruntime-web). Carrega as sessões a partir do cache do app (via service worker). */
  Latex.createOrtRuntime = async (ort, m) => {
    if (ort.env && ort.env.wasm) {
      ort.env.wasm.wasmPaths = (typeof root.location !== 'undefined' && root.location && root.location.href)
        ? new URL('./', root.location.href).href : './'; // ort-wasm-simd.wasm publicado com o app
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;
    }
    const enc = await ort.InferenceSession.create(Latex.path(m.encoder));
    const dec = await ort.InferenceSession.create(Latex.path(m.decoder));
    return {
      encode(data, dims) {
        const t = new ort.Tensor('float32', data, dims);
        return enc.run({ [enc.inputNames[0]]: t });
      },
      decodeStep(ids, memory) {
        const t = new ort.Tensor('int64', BigInt64Array.from(ids.map((x) => BigInt(x))), [1, ids.length]);
        const feeds = {};
        feeds[dec.inputNames[0]] = t;
        feeds[dec.inputNames[1]] = memory[Object.keys(memory)[0]];
        const out = dec.run(feeds);
        const logits = out[Object.keys(out)[0]];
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
