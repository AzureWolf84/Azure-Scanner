/* Azure Scanner - OCR offline (Etapa 3).
 * Models: gerencia os idiomas (traineddata) no Cache Storage, com download inicial.
 * Ocr: sessão do motor Tesseract.js (carregado de ./vendor) sobre o núcleo Core.
 * Dependências injetáveis (cache, fetch, Tesseract) para permitir testes sem navegador. */
(function (root) {
  'use strict';

  const CACHE_NAME = 'azure-scanner-models';

  const Models = {};
  Models.CACHE_NAME = CACHE_NAME;

  // Idiomas disponíveis. As URLs devem ser verificadas no ambiente de publicação.
  Models.LANGS = {
    por: { label: 'Português', url: 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/por/4.0.0_best_int/por.traineddata.gz' },
    eng: { label: 'Inglês', url: 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz' }
  };

  Models.path = (lang) => './models/' + lang + '.traineddata.gz';

  Models.isInstalled = async (cache, lang) => !!(await cache.match(Models.path(lang)));

  Models.size = async (cache, lang) => {
    const res = await cache.match(Models.path(lang));
    if (!res) return 0;
    return (await res.clone().blob()).size;
  };

  /**
   * Baixa o idioma com progresso e grava no cache.
   * onProgress(recebido, total) é chamado a cada pedaço (total pode ser 0 se desconhecido).
   */
  Models.install = async (cache, lang, fetchFn, onProgress) => {
    const info = Models.LANGS[lang];
    if (!info) throw new Error('Idioma não suportado: ' + lang);
    const res = await fetchFn(info.url);
    if (!res.ok) throw new Error('Download falhou (HTTP ' + res.status + ')');
    const total = +res.headers.get('content-length') || 0;
    const chunks = [];
    let received = 0;
    if (res.body && res.body.getReader) {
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        received += value.byteLength;
        if (onProgress) onProgress(received, total);
      }
    } else {
      const buf = new Uint8Array(await res.arrayBuffer());
      chunks.push(buf);
      received = buf.byteLength;
      if (onProgress) onProgress(received, total || received);
    }
    const blob = new Blob(chunks);
    await cache.put(Models.path(lang), new Response(blob, { headers: { 'Content-Type': 'application/gzip' } }));
    return blob.size;
  };

  Models.remove = (cache, lang) => cache.delete(Models.path(lang));

  /* ---------- Motor ---------- */
  const Ocr = {};
  Ocr.VENDOR_SCRIPT = './tesseract.min.js';

  /** Carrega o script do Tesseract.js sob demanda. Lança erro claro se os arquivos não existirem. */
  Ocr.loadEngine = function (doc) {
    doc = doc || root.document;
    if (root.Tesseract) return Promise.resolve(root.Tesseract);
    return new Promise((resolve, reject) => {
      const s = doc.createElement('script');
      s.src = Ocr.VENDOR_SCRIPT;
      s.onload = () => (root.Tesseract ? resolve(root.Tesseract)
        : reject(new Error('Motor de OCR carregado, mas indisponível')));
      s.onerror = () => reject(new Error('Motor de OCR não encontrado. Execute fetch-vendor.sh.'));
      doc.head.appendChild(s);
    });
  };

  /**
   * Caminhos absolutos no navegador. O worker resolve URLs relativas a partir do próprio script
   * (na mesma pasta do app), então ./models/ precisa ser convertido para a URL da página.
   */
  function absUrl(p) {
    return (typeof root.location !== 'undefined' && root.location && root.location.href)
      ? new URL(p, root.location.href).href
      : p;
  }

  /**
   * Abre uma sessão de reconhecimento para um idioma (um worker por lote).
   * Retorna { recognize(blob, w, h) -> {text, words}, close() }.
   * O idioma deve estar instalado no cache; o worker busca ./models/<lang>.traineddata.gz,
   * que o service worker entrega a partir do cache.
   */
  Ocr.openSession = async function (lang, Tess) {
    const T = Tess || await Ocr.loadEngine();
    const worker = await T.createWorker(lang, 1, {
      workerPath: absUrl('./worker.min.js'),
      corePath: absUrl('./'),
      langPath: absUrl('./models/'),
      gzip: true,
      cacheMethod: 'none',
      logger: () => {}
    });
    let closed = false;
    return {
      async recognize(blob, w, h) {
        if (closed) throw new Error('Sessão de OCR já encerrada');
        const { data } = await worker.recognize(blob);
        const raw = (data.words || []).map((x) => ({ text: x.text, bbox: x.bbox }));
        return { text: String(data.text || '').trim(), words: Core.normalizeOcrWords(raw, w, h) };
      },
      async close() {
        if (closed) return;
        closed = true;
        await worker.terminate();
      }
    };
  };

  root.Models = Models;
  root.Ocr = Ocr;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { Models, Ocr };
  }
})(typeof self !== 'undefined' ? self : this);
