/* Etapa 28: refinamento subpixel do contorno da folha (Core.refineQuad / detectRefined). */
const Core = require('./core.js');
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function inside(q, x, y) { let c = false; for (let i = 0, j = 3; i < 4; j = i++) { const a = q[i], b = q[j]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; }
// folha clara em perspectiva sobre fundo texturizado, borda antialiasada, ruído e "texto" com margem
function scene(W, H, q, seed, bg) {
  const r = rng(seed), d = new Uint8ClampedArray(W * H * 4);
  const minX = Math.min(...q.map((p) => p[0])), maxX = Math.max(...q.map((p) => p[0]));
  const minY = Math.min(...q.map((p) => p[1])), maxY = Math.max(...q.map((p) => p[1]));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let cov = 0;
    for (const [ox, oy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) if (inside(q, x + ox, y + oy)) cov++;
    cov /= 4;
    const tex = bg + 25 * Math.sin(x * 0.05) * Math.sin(y * 0.07) + (x / W) * 25;
    let v = tex * (1 - cov) + (232 - 20 * (y / H)) * cov;
    const mx = (maxX - minX) * 0.15, my = (maxY - minY) * 0.12;
    if (cov > 0.99 && x > minX + mx && x < maxX - mx && y > minY + my && y < maxY - my && (y % 30) > 20 && ((x >> 3) % 4)) v = 45;
    v += (r() - 0.5) * 16;
    const i = (y * W + x) * 4; d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255;
  }
  return d;
}
const err = (a, b) => Math.max(...a.map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1])));

const W = 1600, H = 1200;
const truth = [[280, 150], [1320, 200], [1370, 1040], [240, 1080]];
const img = scene(W, H, truth, 3, 90);

// 1) partindo do erro típico do contorno do vídeo, chega a ~1 px
const pert = truth.map((p, i) => [p[0] + [12, -10, 9, -11][i], p[1] + [-9, 11, -12, 8][i]]);
const r1 = Core.refineQuad(img, W, H, pert);
ok(err(r1, truth) < 1.5, 'refinamento a partir de contorno com ~15 px de erro: ' + err(r1, truth).toFixed(2) + ' px');
ok(typeof r1.edge === 'number' && r1.edge > 20, 'força de borda calculada');

// 2) detecção + refinamento é bem mais precisa que só a detecção
const d0 = Core.detectSmall(img, W, H, 720), d1 = Core.detectRefined(img, W, H, 720);
ok(d0.length > 0 && d1.length > 0, 'detecção encontra a folha');
if (d0.length && d1.length) {
  ok(err(d1[0], truth) < 1.5, 'detectRefined: ' + err(d1[0], truth).toFixed(2) + ' px');
  ok(err(d1[0], truth) < err(d0[0], truth), 'refinado melhor que o detectado');
  ok(Array.isArray(d1[0]) && d1[0].length === 4 && d1[0].every((p) => p.length === 2), 'formato [TL,TR,BR,BL]');
}

// 3) sem borda nenhuma: o contorno não se move
const flat = new Uint8ClampedArray(W * H * 4).fill(128);
const q = [[100, 100], [1500, 100], [1500, 1100], [100, 1100]];
ok(err(Core.refineQuad(flat, W, H, q), q) === 0, 'imagem lisa mantém o contorno');

// 4) refineQuads devolve um resultado por contorno
ok(Core.refineQuads(img, W, H, [pert, pert]).length === 2, 'refineQuads em lote');

console.log('Testes da Etapa 28 (refinamento do contorno): ' + passes + ' aprovados, ' + fails + ' falhas');
if (fails) process.exit(1);
