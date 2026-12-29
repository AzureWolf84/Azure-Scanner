/* Azure Scanner - OCR offline (Etapa 3).
 * Models: gerencia os idiomas (traineddata) no Cache Storage, com download inicial.
 * Ocr: sessão do motor Tesseract.js (arquivos publicados junto com o app) sobre o núcleo Core.
 * Dependências injetáveis (cache, fetch, Tesseract) para permitir testes sem navegador. */
(function (root) {
  'use strict';

  const CACHE_NAME = 'azure-scanner-models';

  const Models = {};
  Models.CACHE_NAME = CACHE_NAME;

  // Idiomas disponíveis. `local` é o arquivo publicado junto com o app (mesma origem, sem CDN);
  // `url` é o reserva no jsDelivr (pacote npm @tesseract.js-data, versão 4.0.0_best_int).
  Models.LANGS = {
    por: { label: 'Português', local: './lang-por.traineddata.gz', url: 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/por/4.0.0_best_int/por.traineddata.gz' },
    eng: { label: 'Inglês', local: './lang-eng.traineddata.gz', url: 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz' }
  };

  Models.path = (lang) => './models/' + lang + '.traineddata.gz';

  Models.isInstalled = async (cache, lang) => !!(await cache.match(Models.path(lang)));

  Models.size = async (cache, lang) => {
    const res = await cache.match(Models.path(lang));
    if (!res) return 0;
    return (await res.clone().blob()).size;
  };

  /** Lê o corpo da resposta acumulando o progresso. */
  async function readBody(res, onProgress) {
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
    return new Blob(chunks);
  }

  /** O arquivo precisa ser gzip de verdade (magia 1F 8B): evita gravar uma página de erro como idioma. */
  async function isGzip(blob) {
    if (blob.size < 2) return false;
    const head = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
    return head[0] === 0x1f && head[1] === 0x8b;
  }

  /**
   * Baixa o idioma com progresso e grava no cache. Tenta primeiro o arquivo publicado com o app
   * e, se não estiver lá, o reserva na internet.
   * onProgress(recebido, total) é chamado a cada pedaço (total pode ser 0 se desconhecido).
   */
  Models.install = async (cache, lang, fetchFn, onProgress) => {
    const info = Models.LANGS[lang];
    if (!info) throw new Error('Idioma não suportado: ' + lang);
    const sources = [info.local, info.url].filter(Boolean);
    let blob = null;
    let lastErr = null;
    for (const src of sources) {
      try {
        const res = await fetchFn(src);
        if (!res.ok) { lastErr = new Error('Download falhou (HTTP ' + res.status + ')'); continue; }
        const b = await readBody(res, onProgress);
        if (!(await isGzip(b))) { lastErr = new Error('Arquivo de idioma inválido recebido de ' + src); continue; }
        blob = b;
        break;
      } catch (e) {
        lastErr = e;
      }
    }
    if (!blob) throw lastErr || new Error('Download falhou');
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
      s.onerror = () => reject(new Error('Motor de OCR (tesseract.min.js) não encontrado nesta instalação do app.'));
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
  /** Espera `p`, mas desiste depois de `ms`. O trabalho em si não é cancelado: quem chama encerra o worker. */
  function withTimeout(p, ms, msg) {
    let t;
    const guard = new Promise((_, rej) => { t = setTimeout(() => { const e = new Error(msg); e.timeout = true; rej(e); }, ms); });
    return Promise.race([p, guard]).finally(() => clearTimeout(t));
  }
  Ocr.withTimeout = withTimeout;
  Ocr.START_TIMEOUT_MS = 60000;
  /** Tempo máximo por página: 40 s fixos + 15 s por megapixel (foto de 12 MP = 220 s), no máximo 300 s. */
  Ocr.pageTimeoutMs = (w, h) => Math.min(300000, 40000 + Math.round(((w || 0) * (h || 0)) / 1e6) * 15000);

  Ocr.openSession = async function (lang, Tess) {
    const T = Tess || await Ocr.loadEngine();
    const starting = T.createWorker(lang, 1, {
      workerPath: absUrl('./worker.min.js'),
      corePath: absUrl('./'),
      langPath: absUrl('./models/'),
      gzip: true,
      cacheMethod: 'none',
      logger: () => {}
    });
    let worker;
    try { worker = await withTimeout(starting, Ocr.START_TIMEOUT_MS, 'O motor de OCR não iniciou a tempo'); }
    catch (e) {
      // se ele ainda terminar de subir depois do prazo, derruba o worker para não ficar processando em segundo plano
      Promise.resolve(starting).then((w) => w && w.terminate && w.terminate()).catch(() => {});
      throw e;
    }
    let closed = false;
    const stop = async () => { if (closed) return; closed = true; try { await worker.terminate(); } catch (e) { /* já encerrado */ } };
    return {
      async recognize(blob, w, h) {
        if (closed) throw new Error('Sessão de OCR já encerrada');
        let res;
        try { res = await withTimeout(worker.recognize(blob), Ocr.pageTimeoutMs(w, h), 'O reconhecimento de texto demorou demais'); }
        catch (e) { if (e && e.timeout) await stop(); throw e; } // worker preso: encerra, as páginas seguintes falham de imediato
        const data = res.data;
        const raw = (data.words || []).map((x) => ({ text: x.text, bbox: x.bbox }));
        return { text: String(data.text || '').trim(), words: Core.normalizeOcrWords(raw, w, h) };
      },
      async close() { await stop(); }
    };
  };

  root.Models = Models;
  root.Ocr = Ocr;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { Models, Ocr };
  }
})(typeof self !== 'undefined' ? self : this);
