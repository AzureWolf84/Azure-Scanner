const Core = require('./core.js');
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }
// canvas falso que conta quantas vezes os pixels foram lidos
function fakeCanvas(w, h) {
  const st = { reads: 0 };
  const canvas = { getContext() { return { getImageData(x, y, W, H) { st.reads++; return { data: new Uint8ClampedArray(W * H * 4) }; } }; } };
  return { canvas, st };
}
// 1) Criar a imagem não lê os pixels (a revisão abre sem o custo)
{
  const { canvas, st } = fakeCanvas(100, 80);
  const img = Core.lazyImage(canvas, 100, 80);
  ok(st.reads === 0, 'criar a imagem não lê os pixels');
  ok(img.w === 100 && img.h === 80 && img.canvas === canvas, 'dimensões e canvas expostos');
}
// 2) Pedir os pixels lê uma vez e reaproveita
{
  const { canvas, st } = fakeCanvas(100, 80);
  const img = Core.lazyImage(canvas, 100, 80);
  const d1 = img.data, d2 = img.data;
  ok(st.reads === 1, 'pixels lidos uma única vez');
  ok(d1 === d2 && d1.length === 100 * 80 * 4, 'mesma leitura reaproveitada, tamanho correto');
}
console.log(`Testes da Etapa 26 (captura instantânea): ${passes} aprovados, ${fails} falhas`);
process.exit(fails ? 1 : 0);
