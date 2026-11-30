global.Core = require('./core.js');
const Core = global.Core;
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }

// Imagem 4x3 com um pixel marcado em (0,0) (canto superior esquerdo)
const W = 4, H = 3;
const img = new Uint8ClampedArray(W * H * 4);
for (let i = 0; i < img.length; i += 4) { img[i] = 0; img[i + 1] = 0; img[i + 2] = 0; img[i + 3] = 255; }
img[0] = 255; // R marcado no canto superior esquerdo

// 1) Horário: canto TL vai para o canto TR; dimensões trocam
{
  const r = Core.rotate90(img, W, H, 1);
  ok(r.w === H && r.h === W, 'girar troca largura e altura');
  ok(r.data[(0 * r.w + (r.w - 1)) * 4] === 255, 'canto superior esquerdo vai para o superior direito (horário)');
}
// 2) Anti-horário: canto TL vai para o canto inferior esquerdo
{
  const r = Core.rotate90(img, W, H, -1);
  ok(r.data[((r.h - 1) * r.w + 0) * 4] === 255, 'canto superior esquerdo vai para o inferior esquerdo (anti-horário)');
}
// 3) Quatro giros horários devolvem a imagem original
{
  let cur = { data: img, w: W, h: H };
  for (let k = 0; k < 4; k++) cur = Core.rotate90(cur.data, cur.w, cur.h, 1);
  ok(cur.w === W && cur.h === H && cur.data.every((v, i) => v === img[i]), 'quatro giros horários devolvem a imagem original');
}
// 4) Quadrilátero acompanha a imagem (coordenadas de pixel: cantos nos centros, 0 a W-1 e 0 a H-1)
{
  const quad = [[0, 0], [W - 1, 0], [W - 1, H - 1], [0, H - 1]];
  const q = Core.rotateQuad(quad, W, H, 1);
  ok(Math.abs(q[1][0] - (H - 1)) < 1e-9 && Math.abs(q[1][1]) < 1e-9, 'TL antigo passa a ser TR no quadrilátero (horário)');
  const back = Core.rotateQuad(q, H, W, -1);
  ok(JSON.stringify(back) === JSON.stringify(quad), 'horário seguido de anti-horário restaura o quadrilátero');
}
// 5) Cantos girados caem dentro da nova imagem e batem com o pixel marcado
{
  const r = Core.rotate90(img, W, H, 1);
  const q = Core.rotateQuad([[0, 0], [W - 1, 0], [W - 1, H - 1], [0, H - 1]], W, H, 1);
  ok(q.every((p) => p[0] >= 0 && p[0] <= r.w - 1 && p[1] >= 0 && p[1] <= r.h - 1), 'todos os cantos dentro da imagem girada');
  const tr = q[1];
  ok(r.data[(Math.round(tr[1]) * r.w + Math.round(tr[0])) * 4] === 255, 'o canto marcado continua no mesmo canto físico após o giro');
}

console.log(`Testes da Etapa 11 (rotação): ${passes} aprovados, ${fails} falhas`);
process.exit(fails ? 1 : 0);
