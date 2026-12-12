const Core = require('./core.js');
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }
// 1) O rascunho leva os traços com cor, espessura e pontos
{
  const strokes = [{ color: '#d63c3c', width: 0.006, points: [[0.1, 0.2], [0.3, 0.4]] }];
  const recs = Core.draftRecords([{ orig: { jpeg: new Uint8Array(1), w: 10, h: 10 }, filter: 'auto', strokes }]);
  ok(recs[0].strokes.length === 1, 'traço incluído no rascunho');
  ok(recs[0].strokes[0].color === '#d63c3c' && recs[0].strokes[0].width === 0.006, 'cor e espessura preservadas');
  ok(recs[0].strokes[0].points[1][0] === 0.3 && recs[0].strokes[0].points[1][1] === 0.4, 'pontos preservados');
}
// 2) Cópia independente: alterar o rascunho não altera a página original
{
  const strokes = [{ color: '#111', width: 0.006, points: [[0.5, 0.5]] }];
  const recs = Core.draftRecords([{ orig: { jpeg: new Uint8Array(1), w: 10, h: 10 }, strokes }]);
  recs[0].strokes[0].points[0][0] = 0.9;
  ok(strokes[0].points[0][0] === 0.5, 'rascunho não compartilha pontos com a página');
}
// 3) Página sem traços gera lista vazia
{
  const recs = Core.draftRecords([{ orig: { jpeg: new Uint8Array(1), w: 10, h: 10 }, filter: 'auto' }]);
  ok(Array.isArray(recs[0].strokes) && recs[0].strokes.length === 0, 'sem traços, lista vazia');
}
console.log(`Testes da Etapa 19 (anotações): ${passes} aprovados, ${fails} falhas`);
process.exit(fails ? 1 : 0);
