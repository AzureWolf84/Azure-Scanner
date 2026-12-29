// OCR travado não pode travar o salvamento: limites de tempo na abertura e em cada página.
global.Core = require('./core.js');
const { Ocr } = require('./ocr.js');
let f = 0, p = 0; const ok = (c, m) => { if (c) p++; else { f++; console.log('FALHA:', m); } };

ok(Ocr.pageTimeoutMs(1000, 1000) === 55000, '1 MP = 55 s');
ok(Ocr.pageTimeoutMs(4000, 3000) === 220000, '12 MP = 220 s');
ok(Ocr.pageTimeoutMs(20000, 20000) === 300000 && Ocr.pageTimeoutMs() === 40000, 'teto de 300 s e entrada vazia');

(async () => {
  Ocr.START_TIMEOUT_MS = 40;
  // 1) o motor nunca termina de iniciar
  let terminated = false;
  const never = { createWorker: () => new Promise((res) => setTimeout(() => res({ terminate: async () => { terminated = true; } }), 120)) };
  let err = null; const t0 = Date.now();
  try { await Ocr.openSession('por', never); } catch (e) { err = e; }
  ok(err && err.timeout && Date.now() - t0 < 110, 'abertura desiste no prazo');
  await new Promise((r) => setTimeout(r, 200));
  ok(terminated, 'worker que subiu atrasado é encerrado');

  // 2) página que nunca termina: falha, encerra o worker e as páginas seguintes falham na hora
  let term2 = 0;
  const hang = { createWorker: async () => ({ recognize: () => new Promise(() => {}), terminate: async () => { term2++; } }) };
  const s = await Ocr.openSession('por', hang);
  Ocr.pageTimeoutMs = () => 40;
  let e1 = null; try { await s.recognize(new Blob(['x']), 100, 100); } catch (e) { e1 = e; }
  ok(e1 && e1.timeout, 'página presa falha por tempo');
  ok(term2 === 1, 'worker preso encerrado uma vez');
  const t1 = Date.now(); let e2 = null; try { await s.recognize(new Blob(['x']), 100, 100); } catch (e) { e2 = e; }
  ok(e2 && !e2.timeout && Date.now() - t1 < 20, 'páginas seguintes falham de imediato');
  await s.close(); ok(term2 === 1, 'close não encerra duas vezes');

  // 3) caminho normal continua funcionando
  const good = { createWorker: async () => ({ recognize: async () => ({ data: { text: ' oi ', words: [{ text: 'oi', bbox: { x0: 1, y0: 1, x1: 9, y1: 9 } }] } }), terminate: async () => {} }) };
  const g = await Ocr.openSession('por', good);
  const r = await g.recognize(new Blob(['x']), 100, 100);
  ok(r.text === 'oi' && r.words.length === 1, 'reconhecimento normal');
  await g.close();
  console.log(`ocrtimeout.test.js: ${p} aprovados, ${f} falhas`); process.exit(f ? 1 : 0);
})();
