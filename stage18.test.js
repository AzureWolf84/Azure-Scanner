const Core = require('./core.js');
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }
// 1) O rascunho guarda só o necessário para recriar as páginas
{
  const jpeg = new Uint8Array([1, 2, 3]);
  const recs = Core.draftRecords([{ orig: { jpeg, w: 800, h: 1100 }, thumbUrl: 'blob:x', filter: 'bw', shadows: true, restore: false, tone: { b: 5, c: -10 }, rendered: { jpeg: new Uint8Array(9) } }]);
  ok(recs.length === 1, 'uma página vira um registro');
  ok(recs[0].jpeg === jpeg && recs[0].w === 800 && recs[0].h === 1100, 'JPEG e dimensões preservados');
  ok(recs[0].filter === 'bw' && recs[0].shadows === true && recs[0].restore === false, 'filtro, sombras e restauração preservados');
  ok(recs[0].tone.b === 5 && recs[0].tone.c === -10, 'tom preservado');
  ok(!('thumbUrl' in recs[0]) && !('rendered' in recs[0]), 'miniatura e cache não entram no rascunho');
}
// 2) Página sem tom recebe tom neutro; sessão vazia gera lista vazia
{
  const recs = Core.draftRecords([{ orig: { jpeg: new Uint8Array(1), w: 10, h: 10 }, filter: 'auto' }]);
  ok(recs[0].tone.b === 0 && recs[0].tone.c === 0, 'tom padrão quando ausente');
  ok(Core.draftRecords([]).length === 0, 'sessão vazia gera rascunho vazio');
}
// 3) A conversão não altera a sessão original
{
  const session = [{ orig: { jpeg: new Uint8Array(1), w: 10, h: 10 }, thumbUrl: 'blob:y', filter: 'auto', tone: { b: 1, c: 1 } }];
  Core.draftRecords(session);
  ok(session[0].thumbUrl === 'blob:y' && session[0].tone.b === 1, 'sessão original não é alterada');
}
console.log(`Testes da Etapa 18 (retomada): ${passes} aprovados, ${fails} falhas`);
process.exit(fails ? 1 : 0);
