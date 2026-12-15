/* Azure Scanner - worker de processamento.
 * Guarda a foto capturada (cache) e processa nela, para a thread principal nunca ler os pixels.
 * Mensagens: {op:'cachePut'|'cacheRun'|'cacheDrop'} ou o formato antigo {id, fn, args}.
 * Na versão HTML única, este código é embutido junto com o core (sem importScripts). */
importScripts('./core.js');
const cache = new Map(); // cacheId -> {data, w, h}; mantém só a foto atual
function fromBitmap(bitmap) {
  const cv = new OffscreenCanvas(bitmap.width, bitmap.height);
  const cx = cv.getContext('2d');
  cx.drawImage(bitmap, 0, 0);
  if (bitmap.close) bitmap.close();
  const d = cx.getImageData(0, 0, cv.width, cv.height);
  return { data: d.data, w: cv.width, h: cv.height };
}
self.onmessage = (e) => {
  const m = e.data;
  try {
    if (m.op === 'cachePut') {
      const img = m.bitmap ? fromBitmap(m.bitmap) : { data: m.data, w: m.w, h: m.h };
      cache.clear();
      cache.set(m.cacheId, img);
      self.postMessage({ id: m.id, ok: true, out: { w: img.w, h: img.h } });
      return;
    }
    if (m.op === 'cacheRun') {
      const c = cache.get(m.cacheId);
      if (!c) throw new Error('Foto não está mais disponível.');
      const out = self.Core[m.fn](c.data, c.w, c.h, ...m.args);
      if (m.replace) {
        cache.set(m.cacheId, { data: out.data, w: out.w, h: out.h });
        self.postMessage({ id: m.id, ok: true, out: { w: out.w, h: out.h } });
        return;
      }
      const transfer = out && out.data && out.data.buffer ? [out.data.buffer] : [];
      self.postMessage({ id: m.id, ok: true, out }, transfer);
      return;
    }
    if (m.op === 'cacheDrop') {
      cache.delete(m.cacheId);
      self.postMessage({ id: m.id, ok: true });
      return;
    }
    const { id, fn, args } = m;
    if (typeof self.Core[fn] !== 'function') throw new Error('Função desconhecida: ' + fn);
    const out = self.Core[fn](...args);
    const transfer = out && out.data && out.data.buffer ? [out.data.buffer] : [];
    self.postMessage({ id, ok: true, out }, transfer);
  } catch (err) {
    self.postMessage({ id: m.id, ok: false, error: String((err && err.message) || err) });
  }
};
