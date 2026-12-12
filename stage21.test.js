const Core = require('./core.js');
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }
// 1) Carimbo: texto limpo, cor válida e posição centrada
{
  const s = Core.makeStamp('  APROVADO   hoje ', '#d63c3c', 0.5, 0.5);
  ok(s.text === 'APROVADO hoje', 'espaços excedentes removidos');
  ok(s.color === '#d63c3c', 'cor válida mantida');
  ok(Core.isStamp(s), 'carimbo é reconhecido como carimbo');
  const centerX = s.x + Math.min(0.9, s.text.length * s.size * 0.62) / 2;
  ok(Math.abs(centerX - 0.5) < 1e-3, 'carimbo centrado horizontalmente');
}
// 2) Texto vazio não gera carimbo
{
  ok(Core.makeStamp('   ', '#111111', 0.5, 0.5) === null, 'texto só com espaços não vira carimbo');
  ok(Core.makeStamp(undefined, '#111111', 0.5, 0.5) === null, 'texto ausente não vira carimbo');
}
// 3) Cor inválida cai para preto; texto longo é limitado
{
  ok(Core.makeStamp('X', 'vermelho', 0.5, 0.5).color === '#111111', 'cor inválida volta para preto');
  ok(Core.makeStamp('A'.repeat(40), '#111111', 0.5, 0.5).text.length === 24, 'texto limitado a 24 caracteres');
}
// 4) Assinatura e lista de traços ignoram carimbos
{
  const stamp = Core.makeStamp('OK', '#111111', 0.5, 0.5);
  const stroke = { color: '#111', width: 0.006, points: [[0.2, 0.3], [0.6, 0.5]] };
  ok(Core.onlyStrokes([stamp, stroke]).length === 1, 'onlyStrokes deixa de fora o carimbo');
  const sig = Core.signatureFromStrokes([stamp, stroke]);
  ok(sig && sig.strokes.length === 1, 'assinatura ignora o carimbo');
  ok(Core.signatureFromStrokes([stamp]) === null, 'só carimbo não vira assinatura');
}
// 5) Rascunho leva carimbos com texto, cor e posição
{
  const stamp = Core.makeStamp('RECEBIDO', '#1f3f8f', 0.5, 0.4);
  const recs = Core.draftRecords([{ orig: { jpeg: new Uint8Array(1), w: 10, h: 10 }, filter: 'auto', strokes: [stamp] }]);
  ok(recs[0].strokes[0].text === 'RECEBIDO' && recs[0].strokes[0].color === '#1f3f8f', 'carimbo preservado no rascunho');
  ok(recs[0].strokes[0].x === stamp.x && recs[0].strokes[0].y === stamp.y, 'posição do carimbo preservada');
  ok(recs[0].strokes[0].points === undefined, 'carimbo não ganha pontos');
}
console.log(`Testes da Etapa 21 (carimbos): ${passes} aprovados, ${fails} falhas`);
process.exit(fails ? 1 : 0);
