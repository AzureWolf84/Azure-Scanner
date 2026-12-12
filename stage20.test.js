const Core = require('./core.js');
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }
const stroke = (pts, w = 0.006) => ({ color: '#111', width: w, points: pts });
// 1) Traço vazio ou quase sem área não vira assinatura
{
  ok(Core.signatureFromStrokes([]) === null, 'sem traços não há assinatura');
  ok(Core.signatureFromStrokes([stroke([[0.5, 0.5]])]) === null, 'um ponto só não é assinatura');
}
// 2) Coordenadas normalizadas à caixa (0..1) e tamanho da caixa preservado
{
  const sig = Core.signatureFromStrokes([stroke([[0.2, 0.3], [0.6, 0.5]])]);
  ok(sig.bw > 0.39 && sig.bw < 0.41 && sig.bh > 0.19 && sig.bh < 0.21, 'tamanho da caixa correto');
  const xs = sig.strokes[0].points.map((p) => p[0]), ys = sig.strokes[0].points.map((p) => p[1]);
  ok(Math.min(...xs) === 0 && Math.max(...xs) === 1 && Math.min(...ys) === 0 && Math.max(...ys) === 1, 'pontos ocupam a caixa de 0 a 1');
}
// 3) Inserção mantém a proporção e fica dentro da largura pedida
{
  const sig = Core.signatureFromStrokes([stroke([[0.2, 0.3], [0.6, 0.5]])]);
  const placed = Core.placeSignature(sig, 0.6, 0.8, 0.3);
  const xs = placed[0].points.map((p) => p[0]);
  ok(Math.abs((Math.max(...xs) - Math.min(...xs)) - 0.3) < 1e-9, 'largura da assinatura inserida é a pedida');
  const ys = placed[0].points.map((p) => p[1]);
  const ratioOrig = sig.bh / sig.bw, ratioNew = (Math.max(...ys) - Math.min(...ys)) / 0.3;
  ok(Math.abs(ratioOrig - ratioNew) < 1e-9, 'proporção da assinatura preservada');
  ok(placed[0].width > 0 && placed[0].width < 0.006 * 2, 'espessura proporcional ao tamanho');
}
// 4) Assinatura guardada não depende da página de origem: inserir duas vezes gera o mesmo traço
{
  const sig = Core.signatureFromStrokes([stroke([[0.1, 0.1], [0.9, 0.4]])]);
  const a = Core.placeSignature(sig, 0.5, 0.5, 0.25);
  const b = Core.placeSignature(sig, 0.5, 0.5, 0.25);
  ok(JSON.stringify(a) === JSON.stringify(b), 'inserções repetidas são idênticas');
  ok(sig.strokes[0].points[0][0] === 0, 'assinatura guardada não é alterada pela inserção');
}
console.log(`Testes da Etapa 20 (assinatura): ${passes} aprovados, ${fails} falhas`);
process.exit(fails ? 1 : 0);
