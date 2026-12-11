/* Azure Scanner - worker de processamento (Etapa 2).
 * Executa funções puras do Core fora da tela principal. Recebe {id, fn, args} e responde {id, ok, out|error}.
 * Na versão HTML única, este código é embutido junto com o core (sem importScripts). */
importScripts('./core.js');
self.onmessage = (e) => {
  const { id, fn, args } = e.data;
  try {
    if (typeof self.Core[fn] !== 'function') throw new Error('Função desconhecida: ' + fn);
    const out = self.Core[fn](...args);
    const transfer = out && out.data && out.data.buffer ? [out.data.buffer] : [];
    self.postMessage({ id, ok: true, out }, transfer);
  } catch (err) {
    self.postMessage({ id, ok: false, error: String((err && err.message) || err) });
  }
};
