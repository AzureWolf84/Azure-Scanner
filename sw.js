/* Azure Scanner - service worker (modo offline). Etapas 1 a 3. */
const CACHE = 'azure-scanner-v8';
const MODELS = 'azure-scanner-models'; // idiomas de OCR gerenciados pelo app (ocr.js)
const SHELL = [
  './',
  './index.html',
  './styles.css',
  './core.js',
  './i18n.js',
  './ocr.js',
  './identity.js',
  './translate.js',
  './latex.js',
  './app.js',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './tesseract.min.js',
  './worker.min.js',
  './tesseract-core-simd-lstm.wasm.js',
  './tesseract-core-lstm.wasm.js'
];

self.addEventListener('install', (event) => {
  // Arquivos opcionais (motor de OCR) não devem impedir a instalação do app.
  event.waitUntil(
    caches.open(CACHE)
      .then((c) => Promise.all(SHELL.map((u) => c.add(u).catch(() => null))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  const keep = new Set([CACHE, MODELS]);
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => !keep.has(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req).then((res) => {
      if (res && res.status === 200 && res.type === 'basic') {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
      }
      return res;
    }).catch(() => caches.match('./index.html')))
  );
});
