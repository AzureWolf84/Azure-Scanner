const Core = require('./core.js');
let f = 0, p = 0;
const ok = (c, m) => { if (c) p++; else { f++; console.log('FALHA:', m); } };
// página sintética: papel 235 com "linhas de texto" (barras 40) e ruído determinístico
function page(w, h, blurR, opts) {
  opts = opts || {};
  let seed = 7; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  const g = new Float32Array(w * h).fill(opts.paper || 235);
  for (let y = 40; y < h - 40; y += 28) {
    for (let x = 40; x < w - 40;) {
      const wl = 6 + Math.floor(rnd() * 30);
      if (rnd() < 0.8) for (let yy = 0; yy < 12; yy++) for (let xx = 0; xx < wl && x + xx < w - 40; xx++) {
        if ((xx % 5) < 3) g[(y + yy) * w + x + xx] = 40;
      }
      x += wl + 8;
    }
  }
  let a = g;
  for (let pass = 0; pass < blurR; pass++) { // 3 passes de caixa 3x3 ~ gaussiana
    const b = Float32Array.from(a);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      let s = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += a[(y + dy) * w + x + dx];
      b[y * w + x] = s / 9;
    }
    a = b;
  }
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { const v = a[i] + (rnd() - 0.5) * 6; rgba[i * 4] = v; rgba[i * 4 + 1] = v; rgba[i * 4 + 2] = v; rgba[i * 4 + 3] = 255; }
  return rgba;
}
const W = 700, H = 900;
const sharp = Core.qualityCheck(page(W, H, 0), W, H);
ok(sharp.sharpness > 0.5 && !sharp.blurry && !sharp.issues.length, 'página nítida não gera alerta: ' + sharp.sharpness);
const mid = Core.qualityCheck(page(W, H, 1), W, H);
const heavy = Core.qualityCheck(page(W, H, 16), W, H);
ok(sharp.sharpness > mid.sharpness && mid.sharpness > heavy.sharpness, 'nitidez cai com o desfoque: ' + [sharp, mid, heavy].map((x) => x.sharpness.toFixed(2)).join(' > '));
ok(heavy.blurry && heavy.issues.includes('blur'), 'desfoque forte gera alerta: ' + heavy.sharpness);
// independência de brilho do papel
const dark = Core.qualityCheck(page(W, H, 0, { paper: 150 }), W, H);
ok(!dark.blurry, 'papel mais escuro e nítido não é desfoque: ' + dark.sharpness);
// em branco
const blank = new Uint8ClampedArray(W * H * 4).fill(240);
const b = Core.qualityCheck(blank, W, H);
ok(b.sharpness === null && !b.blurry && !b.glared, 'folha em branco não é medida nem alertada');
// reflexo localizado
const gl = page(W, H, 0);
for (let y = 100; y < 300; y++) for (let x = 200; x < 450; x++) { const i = (y * W + x) * 4; gl[i] = gl[i + 1] = gl[i + 2] = 255; }
const rg = Core.qualityCheck(gl, W, H);
ok(rg.glared && rg.issues.includes('glare') && rg.glare > 0.05, 'reflexo localizado é detectado: ' + rg.glare);
// papel todo estourado não é reflexo localizado
const white = page(W, H, 0, { paper: 254 });
const wr = Core.qualityCheck(white, W, H);
ok(!wr.glared, 'papel claro inteiro não é reflexo: ' + wr.glare);
// reflexo minúsculo (poeira/ponto) ignorado
const dot = page(W, H, 0);
for (let y = 100; y < 110; y++) for (let x = 100; x < 110; x++) { const i = (y * W + x) * 4; dot[i] = dot[i + 1] = dot[i + 2] = 255; }
ok(!Core.qualityCheck(dot, W, H).glared, 'ponto pequeno brilhante não é reflexo');
// resolução alta (fator de redução > 1) dá o mesmo veredito
const big = Core.qualityCheck(page(2100, 2700, 0), 2100, 2700);
ok(!big.blurry, 'página nítida em alta resolução: ' + big.sharpness);
// imagem minúscula não quebra
ok(Core.qualityCheck(new Uint8ClampedArray(4 * 4 * 4), 4, 4).issues.length === 0, 'imagem minúscula é ignorada');
console.log(`Testes da qualidade da foto: ${p} aprovados, ${f} falhas`);
process.exit(f ? 1 : 0);
