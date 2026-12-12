const Core = require('./core.js');
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }
const solid = (w, h, v) => ({ w, h, data: new Uint8ClampedArray(w * h * 4).fill(v) });
// 1) Dimensões: largura é a maior; altura é a soma mais o espaço
{
  const out = Core.stackImages(solid(100, 50, 10), solid(80, 40, 20), 10);
  ok(out.w === 100 && out.h === 50 + 10 + 40, 'dimensões corretas');
  ok(out.data.length === out.w * out.h * 4, 'tamanho do buffer correto');
}
// 2) Frente no topo, verso embaixo, ambos centralizados
{
  const out = Core.stackImages(solid(100, 50, 10), solid(80, 40, 20), 10);
  const px = (x, y) => out.data[(y * out.w + x) * 4];
  ok(px(0, 0) === 10 && px(99, 49) === 10, 'frente ocupa o topo inteiro');
  ok(px(10, 60) === 20 && px(89, 99) === 20, 'verso centralizado embaixo');
  ok(px(0, 60) === 255, 'verso não ocupa a faixa lateral (fundo branco)');
}
// 3) Espaço entre as duas imagens é branco
{
  const out = Core.stackImages(solid(60, 20, 0), solid(60, 20, 0), 6);
  const px = (y) => out.data[(y * out.w) * 4];
  ok(px(20) === 255 && px(25) === 255, 'faixa de separação é branca');
  ok(px(19) === 0 && px(26) === 0, 'bordas das imagens não são brancas');
}
// 4) Sem espaço entre elas e entradas não são alteradas
{
  const a = solid(10, 10, 5), b = solid(10, 10, 9);
  const out = Core.stackImages(a, b, 0);
  ok(out.h === 20, 'sem espaço, altura é a soma');
  ok(a.data[0] === 5 && b.data[0] === 9, 'entradas não são alteradas');
}
console.log(`Testes da Etapa 22 (frente e verso): ${passes} aprovados, ${fails} falhas`);
process.exit(fails ? 1 : 0);
