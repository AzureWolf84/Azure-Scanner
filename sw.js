/* Azure Scanner - service worker. VERSION precisa ser igual a version.js (conferido por build.py).
 * Chrome só instala uma nova versão do service worker quando este arquivo muda; por isso a
 * versão fica escrita aqui, e não importada de outro arquivo. */
const VERSION = '1.61.0';
const CACHE = 'azure-scanner-app-' + VERSION;
const SHARED = 'azure-scanner-share'; // arquivos recebidos pelo Compartilhar, até o app buscá-los
const MODELS = 'azure-scanner-models'; // modelos de OCR/tradução/fórmulas (gerenciados pelo app)
const SHELL = [
  './', './index.html', './styles.css', './version.js', './core.js', './crypt.js', './worker.js', './i18n.js', './ocr.js',
 './translate.js', './latex.js', './backup.js', './codes.js', './boleto.js', './pii.js', './fields.js', './plate.js', './app.js', './manifest.json',
  './icon-192.png', './icon-512.png', './background.jpg', './title-band.webp',
  // motores pequenos (OCR, tradução e ONNX); os arquivos grandes (.wasm) entram no cache dos modelos
  // na primeira vez que são usados, e não são baixados de novo a cada versão do app
  './tesseract.min.js', './worker.min.js', './transformers.min.js', './ort.min.js', './zxing.min.js',
  '/AzureHUB/shared/ponte.js', '/AzureHUB/js/files.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((c) => Promise.all(SHELL.map((u) => c.add(new Request(u, { cache: 'reload' })).catch(() => null))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((k) => k.startsWith('azure-scanner-app-') && k !== CACHE)
      .map((k) => caches.delete(k)));
    await self.clients.claim();
    const clients = await self.clients.matchAll({ type: 'window' });
    clients.forEach((c) => c.postMessage({ type: 'version', version: VERSION }));
  })());
});

const isAppFile = (p) => p === '/' || p.endsWith('/') || /\.(html|js|css|json)$/.test(p);

/** Compartilhar do Android: guarda as imagens recebidas e abre o app, que as busca no cache. */
async function receiveShare(req) {
  const MAX_FILES = 30, MAX_BYTES = 60 * 1024 * 1024;
  let saved = 0;
  try {
    const form = await req.formData();
    const cache = await caches.open(SHARED);
    for (const k of await cache.keys()) await cache.delete(k); // sobras de um compartilhamento anterior
    for (const v of form.getAll('images')) {
      if (saved >= MAX_FILES) break;
      if (!v || typeof v === 'string' || !/^image\//.test(v.type) || v.size > MAX_BYTES) continue;
      await cache.put('./shared/' + saved, new Response(v, { headers: { 'Content-Type': v.type, 'X-Name': encodeURIComponent(v.name || ('foto' + saved)) } }));
      saved++;
    }
  } catch (e) { saved = 0; }
  return Response.redirect('./index.html?shared=' + saved, 303);
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method === 'POST' && new URL(req.url).origin === self.location.origin && new URL(req.url).pathname.endsWith('/share-target')) {
    event.respondWith(receiveShare(req));
    return;
  }
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Modelos baixados pelo app: sempre do cache (são grandes e não mudam entre versões)
  if (url.pathname.includes('/models/')) {
    event.respondWith(caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req)));
    return;
  }

  // Idiomas de OCR publicados com o app: o app os grava no cache dos modelos; não duplicar aqui
  if (/\/lang-[a-z]+\.traineddata\.gz$/.test(url.pathname)) {
    event.respondWith(fetch(req));
    return;
  }

  // Núcleos WASM grandes (Tesseract e ONNX): cache persistente, compartilhado entre versões do app,
  // e modelos de leitura de placas (plate-*.onnx), publicados com o app
  if (/\.wasm(\.js)?$/.test(url.pathname) || /\/plate-(det|ocr)\.onnx$/.test(url.pathname)) {
    event.respondWith(caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok && res.type === 'basic') caches.open(MODELS).then((c) => c.put(req, res.clone()));
      return res;
    })));
    return;
  }

  // Arquivos do app: rede primeiro (sem cache HTTP), cache só se estiver offline
  if (isAppFile(url.pathname)) {
    event.respondWith(
      fetch(new Request(req, { cache: 'no-cache' }))
        .then((res) => {
          if (res.ok) caches.open(CACHE).then((c) => c.put(req, res.clone()));
          return res;
        })
        .catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match('./index.html')))
    );
    return;
  }

  // Demais arquivos (ícones, motores): cache primeiro
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok && res.type === 'basic') caches.open(CACHE).then((c) => c.put(req, res.clone()));
      return res;
    }))
  );
});
