const Core = require('./core.js');
let fails = 0;
function ok(c, m) { if (!c) { fails++; console.log('FALHA:', m); } else console.log('ok  ', m); }

// Foto simulada: folha inclinada (trapézio) sobre mesa escura, com "texto" (linhas escuras)
const W = 640, H = 480;
const paper = [[120, 60], [520, 90], [500, 430], [100, 400]]; // cantos TL, TR, BR, BL
function insidePoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const rgba = new Uint8ClampedArray(W * H * 4);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  let r = 35, g = 40, b = 45;
  if (insidePoly(x, y, paper)) {
    r = g = b = 235;
    // linhas de texto: faixas horizontais escuras dentro da folha
    if (y % 40 > 14 && y % 40 < 22 && x > 170 && x < 460) r = g = b = 60;
  }
  const o = (y * W + x) * 4; rgba[o] = r; rgba[o + 1] = g; rgba[o + 2] = b; rgba[o + 3] = 255;
}

// 1) Detecção dos cantos com tolerância de 6 px
const gray = Core.toGray(rgba, W, H);
const c = Core.detectCorners(gray, W, H);
ok(!!c, 'folha detectada na foto inclinada');
if (c) {
  paper.forEach((p, i) => {
    const d = Math.hypot(c[i][0] - p[0], c[i][1] - p[1]);
    ok(d <= 6, `canto ${['TL','TR','BR','BL'][i]} a ${d.toFixed(1)} px do real`);
  });
}

// 2) Correção de perspectiva: o resultado deve ser "chapado" (centro claro = papel)
const out = Core.warp(rgba, W, H, c || paper, 2480);
ok(out.w > 300 && out.h > 300, `dimensão retificada ${out.w}x${out.h}`);
const cx = (out.h / 2 | 0) * out.w * 4 + (out.w / 8 | 0) * 4;
ok(out.data[cx] > 200, 'região do papel mantém cor clara após retificação');
const borderRight = ((out.h / 2 | 0) * out.w + out.w - 3) * 4; // 3 px para dentro: a última coluna cai exatamente sobre a borda real
ok(out.data[borderRight] >= 200, 'borda retificada permanece dentro da folha');

// 3) Fallback manual: cantos padrão não quebram o pipeline
const d = Core.defaultCorners(W, H);
const out2 = Core.warp(rgba, W, H, d, 2480);
ok(out2.w > 0 && out2.h > 0, 'fallback manual gera imagem');

// 4) PDF multipágina e uma-página-por-PDF com JPEG simulado
const jpeg = new Uint8Array([0xFF, 0xD8, 0xFF, 0xD9]);
const multi = Buffer.from(Core.buildPdf([{ jpeg, w: out.w, h: out.h }, { jpeg, w: out2.w, h: out2.h }])).toString('latin1');
ok(multi.includes('/Count 2') && multi.includes('/Type /Page '), 'PDF multipágina com 2 páginas');
const single = Buffer.from(Core.buildPdf([{ jpeg, w: out.w, h: out.h }])).toString('latin1');
ok(single.includes('/Count 1'), 'PDF de página única');

console.log(fails ? `FALHAS: ${fails}` : 'Pipeline OK');
process.exit(fails ? 1 : 0);
