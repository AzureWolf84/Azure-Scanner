/* Azure Scanner - tradução offline PT <-> EN (Etapa 5).
 * Modelos Opus-MT executados no navegador com Transformers.js (publicado junto com o app), guardados no
 * Cache Storage do app (./models/ai/<modelo>/...). Dependências injetáveis para testes. */
(function (root) {
  'use strict';

  const Translator = {};
  Translator.CACHE_NAME = 'azure-scanner-models';
  Translator.MAX_CHARS = 400; // tamanho máximo de cada trecho enviado ao modelo

  // Arquivos de cada direção (conferidos na lista de arquivos dos repositórios Xenova/opus-mt-ROMANCE-en
  // e Xenova/opus-mt-en-ROMANCE no Hugging Face). O mesmo layout é usado no cache e no runtime.
  const FILES = [
    'config.json',
    'generation_config.json',
    'tokenizer.json',
    'tokenizer_config.json',
    'onnx/encoder_model_quantized.onnx',
    'onnx/decoder_model_merged_quantized.onnx'
  ];

  // Não existem modelos Xenova/opus-mt-pt-en nem opus-mt-en-pt: o português é coberto pelos modelos
  // multilíngues das línguas românicas (Helsinki-NLP/opus-mt-ROMANCE-en e opus-mt-en-ROMANCE).
  // O modelo en-ROMANCE escolhe o idioma de saída pelo marcador no início do texto: >>pt_br<<.
  Translator.PAIRS = {
    'pt-en': { label: 'Português → Inglês', model: 'opus-mt-ROMANCE-en', base: 'https://huggingface.co/Xenova/opus-mt-ROMANCE-en/resolve/main/', files: FILES, prefix: '' },
    'en-pt': { label: 'Inglês → Português', model: 'opus-mt-en-ROMANCE', base: 'https://huggingface.co/Xenova/opus-mt-en-ROMANCE/resolve/main/', files: FILES, prefix: '>>pt_br<< ' }
  };


  Translator.path = (pair, file) => './models/ai/' + Translator.PAIRS[pair].model + '/' + file;

  /** Instalado somente se todos os arquivos estiverem no cache. */
  Translator.isInstalled = async (cache, pair) => {
    for (const f of Translator.PAIRS[pair].files) {
      if (!(await cache.match(Translator.path(pair, f)))) return false;
    }
    return true;
  };

  Translator.size = async (cache, pair) => {
    let total = 0;
    for (const f of Translator.PAIRS[pair].files) {
      const r = await cache.match(Translator.path(pair, f));
      if (r) total += (await r.clone().blob()).size;
    }
    return total;
  };

  /** Baixa todos os arquivos antes de gravar: não deixa modelo pela metade no cache. */
  Translator.install = async (cache, pair, fetchFn, onProgress) => {
    const info = Translator.PAIRS[pair];
    if (!info) throw new Error('Par não suportado: ' + pair);
    const blobs = [];
    let received = 0;
    for (const f of info.files) {
      let res;
      try {
        res = await fetchFn(info.base + f);
      } catch (e) {
        throw new Error('Sem conexão com o Hugging Face. Verifique a internet e tente de novo.');
      }
      if (!res.ok) throw new Error('Download falhou em ' + f + ' (HTTP ' + res.status + ')');
      const blob = await res.blob();
      blobs.push({ f, blob });
      received += blob.size;
      if (onProgress) onProgress(received, 0);
    }
    for (const { f, blob } of blobs) {
      await cache.put(Translator.path(pair, f), new Response(blob));
    }
    return received;
  };

  Translator.remove = async (cache, pair) => {
    for (const f of Translator.PAIRS[pair].files) await cache.delete(Translator.path(pair, f));
  };

  /** Divide o texto em trechos de até MAX_CHARS, em fronteiras de frase quando possível. */
  Translator.chunk = (text, max) => {
    max = max || Translator.MAX_CHARS;
    const clean = String(text || '').replace(/[ \t]+/g, ' ').trim();
    if (!clean) return [];
    const sentences = clean.match(/[^.!?\n]+[.!?]*\s*|\n+/g) || [clean];
    const out = [];
    let cur = '';
    for (let s of sentences) {
      s = s.replace(/\s+$/, '');
      if (!s) continue;
      while (s.length > max) { // frase longa demais: corta em espaço
        let cut = s.lastIndexOf(' ', max);
        if (cut <= 0) cut = max;
        if (cur) { out.push(cur); cur = ''; }
        out.push(s.slice(0, cut).trim());
        s = s.slice(cut).trim();
      }
      if ((cur + ' ' + s).trim().length > max) {
        if (cur) out.push(cur);
        cur = s;
      } else {
        cur = (cur + ' ' + s).trim();
      }
    }
    if (cur) out.push(cur);
    return out.filter(Boolean);
  };

  Translator.VENDOR_SCRIPT = './transformers.min.js';

  const absUrl = (p) => ((typeof root.location !== 'undefined' && root.location && root.location.href)
    ? new URL(p, root.location.href).href : p);

  /**
   * Carrega o Transformers.js. O arquivo é um módulo ES (termina em `export {...}`): um <script>
   * comum falha com erro de sintaxe, então ele é carregado com import() dinâmico.
   * `importFn` é injetável para testes.
   */
  Translator.loadEngine = async function (importFn) {
    if (root.transformers) return root.transformers;
    const imp = typeof importFn === 'function' ? importFn : (u) => import(u);
    let mod;
    try {
      mod = await imp(absUrl(Translator.VENDOR_SCRIPT));
    } catch (e) {
      throw new Error('Não foi possível carregar o motor de tradução (' + (e && e.message ? e.message : e) + '). Atualize o app e tente de novo.');
    }
    if (!mod || typeof mod.pipeline !== 'function') throw new Error('Motor de tradução carregado, mas indisponível');
    root.transformers = mod;
    return mod;
  };

  /** Aponta o Transformers.js para os arquivos do próprio app: nada é buscado em CDN. */
  Translator.configure = (T) => {
    T.env.allowRemoteModels = false;
    T.env.allowLocalModels = true;
    T.env.useBrowserCache = false;
    T.env.localModelPath = absUrl('./models/ai/');
    const wasm = T.env.backends && T.env.backends.onnx && T.env.backends.onnx.wasm;
    if (wasm) {
      wasm.wasmPaths = absUrl('./'); // ort-wasm-simd.wasm publicado junto com o app
      wasm.numThreads = 1;           // sem isolamento de origem não há threads (SharedArrayBuffer)
      wasm.proxy = false;
    }
    return T;
  };

  /** Carrega o pipeline de tradução a partir dos arquivos locais (sem rede). */
  const pipelines = {};
  Translator.pipeline = async (pair, lib) => {
    if (pipelines[pair]) return pipelines[pair];
    const T = lib || root.transformers;
    if (!T) throw new Error('O motor de tradução ainda não foi carregado.');
    Translator.configure(T);
    pipelines[pair] = await T.pipeline('translation', Translator.PAIRS[pair].model, { quantized: true });
    return pipelines[pair];
  };

  /** Traduz o texto. `pipe` é o pipeline (ou qualquer função compatível, usada em testes). */
  Translator.translate = async (text, pair, pipe) => {
    if (!Translator.PAIRS[pair]) throw new Error('Par não suportado: ' + pair);
    const parts = Translator.chunk(text);
    const prefix = Translator.PAIRS[pair].prefix || '';
    const out = [];
    for (const p of parts) {
      const res = await pipe(prefix + p);
      const t = Array.isArray(res) ? (res[0] && res[0].translation_text) : (res && res.translation_text);
      out.push(String(t || '').trim());
    }
    return out.join(' ');
  };

  root.Translator = Translator;
  if (typeof module !== 'undefined' && module.exports) module.exports = Translator;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this));
