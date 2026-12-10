global.Core = require('./core.js');
const Core = global.Core;
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }

function scene(W, H, quad, paper, bg) {
  const d = new Uint8ClampedArray(W * H * 4);
  const inside = (x, y) => {
    let c = false;
    for (let i = 0, j = 3; i < 4; j = i++) {
      const [xi, yi] = quad[i], [xj, yj] = quad[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = inside(x, y) ? paper : bg;
    const o = (y * W + x) * 4; d[o] = d[o + 1] = d[o + 2] = v; d[o + 3] = 255;
  }
  // texto (linhas escuras) dentro do quadrilátero, para dar bordas internas
  for (let row = 60; row < H - 60; row += 24) for (let y = row; y < row + 4; y++) for (let x = 90; x < W - 90; x++) {
    if (!inside(x, y)) continue;
    const o = (y * W + x) * 4; d[o] = d[o + 1] = d[o + 2] = 70;
  }
  return d;
}

// 1) Folha clara sobre mesa escura: cantos encontrados perto dos reais
{
  const W = 400, H = 300;
  const real = [[80, 50], [320, 60], [310, 250], [90, 240]];
  const img = scene(W, H, real, 235, 30);
  const q = Core.detectQuad(img, W, H);
  ok(q !== null, 'folha clara sobre fundo escuro é detectada');
  if (q) {
    const err = q.map((p, i) => Math.hypot(p[0] - real[i][0], p[1] - real[i][1]));
    // tolerância de 5% do tamanho da imagem: a revisão permite ajuste fino dos cantos
    ok(Math.max(...err) <= 0.05 * Math.max(W, H), `cantos a até ${Math.max(...err).toFixed(1)} px dos reais (tolerância ${(0.05*Math.max(W,H)).toFixed(0)} px)`);
  }
}

// 2) Caixa (objeto) com tom claro sobre fundo escuro: detectada
{
  const W = 360, H = 360;
  const real = [[120, 40], [250, 50], [240, 320], [110, 310]];
  const img = scene(W, H, real, 220, 40);
  const q = Core.detectQuad(img, W, H);
  ok(q !== null, 'caixa de tom claro sobre fundo escuro é detectada');
}

// 3) Imagem sem contorno (ruído uniforme): nenhum quadrilátero falso
{
  const W = 300, H = 200;
  const d = new Uint8ClampedArray(W * H * 4);
  let seed = 3; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let i = 0; i < d.length; i += 4) { const v = 120 + Math.round(rnd() * 20); d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; }
  ok(Core.detectQuad(d, W, H) === null, 'textura sem bordas não gera contorno falso');
}

// 4) Bordas da própria imagem não viram contorno (fundo branco com folha no meio)
{
  const W = 300, H = 300;
  const real = [[100, 90], [200, 90], [200, 210], [100, 210]];
  const img = scene(W, H, real, 40, 240);
  const q = Core.detectQuad(img, W, H);
  if (q) {
    const touches = q.some((p) => p[0] <= 3 || p[1] <= 3 || p[0] >= W - 3 || p[1] >= H - 3);
    ok(!touches, 'contorno não se confunde com a borda da imagem');
  } else ok(true, 'sem contorno é aceitável quando não há folha confiável');
}

// 5) Parede: região com tom quase igual ao fundo não gera contorno (falso positivo)
{
  const W = 300, H = 220;
  const real = [[70, 50], [230, 50], [230, 170], [70, 170]];
  const img = scene(W, H, real, 128, 120);
  ok(Core.detectQuad(img, W, H) === null, 'região de baixo contraste (parede) não é tomada como folha');
}
// 6) Ângulos: retângulo com canto muito deformado não é aceito
{
  const W = 300, H = 300;
  const real = [[60, 60], [240, 60], [150, 220], [60, 240]];
  const img = scene(W, H, real, 235, 30);
  const q = Core.detectQuad(img, W, H);
  if (q) {
    const ang = (a, b, c) => { const v1 = [a[0]-b[0], a[1]-b[1]], v2 = [c[0]-b[0], c[1]-b[1]]; return Math.acos((v1[0]*v2[0]+v1[1]*v2[1])/(Math.hypot(...v1)*Math.hypot(...v2)))*180/Math.PI; };
    const ok60 = q.every((p, i) => { const a = ang(q[(i+3)%4], p, q[(i+1)%4]); return a > 55 && a < 125; });
    ok(ok60, 'contorno aceito tem ângulos próximos de 90 graus');
  } else ok(true, 'sem contorno é aceitável para forma muito deformada');
}

// 7) Duas folhas separadas: a lista de candidatos cobre as duas
{
  const W = 400, H = 240;
  const d = new Uint8ClampedArray(W * H * 4).fill(30);
  for (let i = 3; i < d.length; i += 4) d[i] = 255;
  const fill = (x0, y0, x1, y1) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const o = (y * W + x) * 4; d[o] = d[o + 1] = d[o + 2] = 230; } };
  fill(30, 40, 170, 200);
  fill(230, 40, 370, 200);
  const list = Core.detectQuads(d, W, H);
  const covers = (box) => list.some((q) => {
    const xs = q.map((p) => p[0]), ys = q.map((p) => p[1]);
    return Math.abs(Math.min(...xs) - box[0]) < 0.08 * W && Math.abs(Math.max(...xs) - box[2]) < 0.08 * W && Math.abs(Math.min(...ys) - box[1]) < 0.08 * H;
  });
  ok(covers([30, 40, 170, 200]), 'candidato para a folha da esquerda');
  ok(covers([230, 40, 370, 200]), 'candidato para a folha da direita');
}

console.log(`Testes da Etapa 9 (detecção por bordas): ${passes} aprovados, ${fails} falhas`);
process.exit(fails ? 1 : 0);
