const Core = require('./core.js');
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }
const sig = Core.signatureFromStrokes([{ color: '#111', width: 0.006, points: [[0.2, 0.3], [0.6, 0.5]] }]);
// 1) Toque dentro de um carimbo ou assinatura acerta o item certo
{
  const stamp = Core.makeStamp('OK', '#111111', 0.5, 0.5);
  const item = Core.makeSignatureItem(sig, 0.6, 0.8, 0.3);
  const items = [stamp, item];
  ok(Core.hitItem(items, stamp.x + 0.001, stamp.y + 0.001) === 0, 'toque no carimbo acerta o carimbo');
  ok(Core.hitItem(items, 0.75, 0.9) === 1, 'toque na assinatura acerta a assinatura');
  ok(Core.hitItem(items, 0.05, 0.05) === -1, 'toque fora de tudo não acerta nada');
}
// 2) Traços não são arrastáveis
{
  const stroke = { color: '#111', width: 0.006, points: [[0.1, 0.1], [0.2, 0.2]] };
  ok(Core.hitItem([stroke], 0.15, 0.15) === -1, 'traço não responde ao arrasto');
  ok(Core.itemBox(stroke) === null, 'traço não tem caixa de arrasto');
}
// 3) Arrastar desloca a posição e não altera o original
{
  const item = Core.makeSignatureItem(sig, 0.6, 0.8, 0.3);
  const moved = Core.translateItem(item, 0.1, -0.2);
  ok(Math.abs(moved.x - 0.7) < 1e-5 && Math.abs(moved.y - 0.6) < 1e-5, 'deslocamento aplicado');
  ok(item.x === 0.6 && item.y === 0.8, 'item original preservado');
  ok(moved.w === 0.3 && moved.strokes === item.strokes, 'tamanho mantido');
}
// 4) Caixa da assinatura mantém a proporção
{
  const item = Core.makeSignatureItem(sig, 0, 0, 0.3);
  const box = Core.itemBox(item);
  ok(Math.abs(box.h / box.w - sig.bh / sig.bw) < 1e-9, 'caixa da assinatura proporcional');
}
// 5) Rascunho leva assinatura e carimbo como itens completos
{
  const item = Core.makeSignatureItem(sig, 0.6, 0.8, 0.3);
  const recs = Core.draftRecords([{ orig: { jpeg: new Uint8Array(1), w: 10, h: 10 }, filter: 'auto', strokes: [item] }]);
  ok(recs[0].strokes[0].sigItem === true && recs[0].strokes[0].w === 0.3, 'assinatura preservada no rascunho');
  ok(recs[0].strokes[0].strokes[0].points.length === 2, 'traços da assinatura preservados');
  ok(recs[0].strokes[0].strokes !== item.strokes, 'rascunho não compartilha a assinatura');
}
console.log(`Testes da Etapa 25 (itens arrastáveis): ${passes} aprovados, ${fails} falhas`);
process.exit(fails ? 1 : 0);
