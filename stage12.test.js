global.Core = require('./core.js');
const Core = global.Core;
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }
const W = 20, H = 20;
const img = new Uint8ClampedArray(W * H * 4);
for (let i = 0; i < img.length; i += 4) { img[i] = 100; img[i + 1] = 150; img[i + 2] = 200; img[i + 3] = 255; }
// 1) Sem ajuste, a imagem fica igual
{
  const r = Core.adjustTone(img, W, H, 0, 0);
  ok(r.data.every((v, i) => v === img[i]), 'sem ajuste a imagem é idêntica');
}
// 2) Brilho positivo clareia; negativo escurece
{
  const up = Core.adjustTone(img, W, H, 30, 0);
  const down = Core.adjustTone(img, W, H, -30, 0);
  ok(up.data[0] > img[0] && down.data[0] < img[0], 'brilho positivo clareia e negativo escurece');
}
// 3) Contraste aumenta a distância dos tons ao cinza médio
{
  const r = Core.adjustTone(img, W, H, 0, 50);
  ok(r.data[0] < img[0] && r.data[2] > img[2], 'contraste positivo afasta os tons do cinza médio');
}
// 4) Limites e alfa
{
  const r = Core.adjustTone(img, W, H, 100, 100);
  ok(r.data.every((v, i) => i % 4 === 3 ? v === 255 : v >= 0 && v <= 255), 'valores dentro de 0..255 e alfa 255');
}
console.log(`Testes da Etapa 12 (tom): ${passes} aprovados, ${fails} falhas`);
process.exit(fails ? 1 : 0);
