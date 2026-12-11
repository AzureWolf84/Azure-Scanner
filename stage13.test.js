global.self = {};
const Core = require('./core.js');
self.Core = Core;
const fs = require('fs');
const sent = [];
self.postMessage = (msg, transfer) => sent.push({ msg, transfer });
new Function('self', 'importScripts', fs.readFileSync('./worker.js', 'utf-8'))(self, () => {});
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }
const W = 120, H = 90;
const img = new Uint8ClampedArray(W * H * 4);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const o = (y * W + x) * 4; const v = (x > 20 && x < 100 && y > 15 && y < 75) ? 235 : 30;
  img[o] = v; img[o + 1] = v; img[o + 2] = v; img[o + 3] = 255;
}
// 1) Worker responde a detecção com a mesma lista que o núcleo
{
  self.onmessage({ data: { id: 1, fn: 'detectQuads', args: [img, W, H] } });
  const r = sent.pop();
  const direct = Core.detectQuads(img, W, H);
  ok(r.msg.ok === true, 'worker responde ok na detecção');
  ok(JSON.stringify(r.msg.out) === JSON.stringify(direct), 'resultado do worker igual ao do núcleo');
}
// 2) Função inexistente volta como erro, sem derrubar o worker
{
  self.onmessage({ data: { id: 2, fn: 'naoExiste', args: [] } });
  const r = sent.pop();
  ok(r.msg.ok === false && /desconhecida/.test(r.msg.error), 'função desconhecida responde erro controlado');
}
// 3) Saídas com buffer são transferidas (sem cópia extra)
{
  self.onmessage({ data: { id: 3, fn: 'processPage', args: [img, W, H, { filter: 'auto', shadows: false, restore: false, tone: { b: 0, c: 0 }, sharpen: 0.6 }] } });
  const r = sent.pop();
  ok(r.msg.ok === true && r.transfer && r.transfer.length === 1, 'imagem processada volta com o buffer transferido');
}
// 4) processPage do núcleo bate com a composição direta das funções
{
  const opts = { filter: 'bw', shadows: true, restore: false, tone: { b: 10, c: 20 }, sharpen: 0.6 };
  const a = Core.processPage(img, W, H, opts);
  let cur = { data: img, w: W, h: H };
  cur = Core.removeShadows(cur.data, cur.w, cur.h);
  const f = Core.applyFilter(cur.data, cur.w, cur.h, 'bw', { sharpen: 0.6 });
  const b = Core.adjustTone(f.data, f.w, f.h, 10, 20);
  ok(JSON.stringify(Array.from(a.data)) === JSON.stringify(Array.from(b.data)), 'processPage igual à composição das funções');
}
// 5) liveAnalyze não é necessário aqui; warp via worker com cantos válidos
{
  self.onmessage({ data: { id: 5, fn: 'warp', args: [img, W, H, [[21, 16], [99, 16], [99, 74], [21, 74]], 3500] } });
  const r = sent.pop();
  ok(r.msg.ok && r.msg.out.w > 0 && r.msg.out.h > 0, 'recorte via worker devolve imagem com dimensões');
}
// 6) Análise ao vivo: devolve contorno e, quando pedido, a prévia tratada do tamanho certo
{
  const r = Core.liveAnalyze(img, W, H, true);
  ok(r.enh && r.enh.length === W * H * 4, 'prévia tratada tem o tamanho do quadro');
  ok(r.corners === null || r.corners.length === 4, 'contorno, quando existe, tem 4 cantos');
  const r2 = Core.liveAnalyze(img, W, H, false);
  ok(r2.enh === null, 'sem pedido de prévia, não gera a imagem tratada');
  self.onmessage({ data: { id: 6, fn: 'liveAnalyze', args: [img, W, H, true] } });
  const m = sent.pop();
  ok(m.msg.ok === true && m.msg.out.enh.length === W * H * 4, 'worker responde à análise ao vivo');
}
console.log(`Testes da Etapa 13 (worker): ${passes} aprovados, ${fails} falhas`);
process.exit(fails ? 1 : 0);
