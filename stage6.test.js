global.Core = require('./core.js');
const Core = global.Core;
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }

const W = 240, H = 160;
// Papel com sombra forte em degradê e linhas de texto escuras
const shadow = (x) => 110 + Math.round(120 * (x / W));
const isText = (x, y) => y % 30 > 12 && y % 30 < 18 && x > 30 && x < 200;
function make() {
  const d = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = isText(x, y) ? 45 : shadow(x);
    const o = (y * W + x) * 4; d[o] = d[o + 1] = d[o + 2] = v; d[o + 3] = 255;
  }
  return d;
}
const lum = (d, x, y) => d[(y * W + x) * 4];

// 1) Automático: papel fica claro mesmo na sombra mais escura
{
  const r = Core.applyFilter(make(), W, H, 'auto');
  const paperDark = [], paperLight = [];
  for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) {
    if (isText(x, y)) continue;
    (x < 40 ? paperDark : paperLight).push(lum(r.data, x, y));
  }
  const minDark = Math.min(...paperDark);
  ok(minDark > 200, `papel na sombra forte fica claro (mínimo ${minDark})`);
  ok(Math.min(...paperLight) > 200, 'papel iluminado fica branco');
}

// 2) Automático: texto continua escuro
{
  const r = Core.applyFilter(make(), W, H, 'auto');
  let t = [];
  for (let y = 0; y < H; y++) for (let x = 40; x < 190; x++) if (isText(x, y)) t.push(lum(r.data, x, y));
  const tmax = Math.max(...t);
  ok(tmax < 120, `texto permanece escuro (máximo ${tmax})`);
}

// 3) Automático: alfa 255 e três canais iguais em tons de cinza
{
  const r = Core.applyFilter(make(), W, H, 'auto');
  let alpha = true;
  for (let i = 0; i < r.data.length; i += 4) if (r.data[i + 3] !== 255) { alpha = false; break; }
  ok(alpha, 'alfa 255 no automático');
}

// 4) P&B adaptativo: sombra não vira preto; texto vira preto
{
  const r = Core.applyFilter(make(), W, H, 'bw');
  let darkPaper = 0, paperTotal = 0, textWhite = 0, textTotal = 0;
  for (let y = 4; y < H - 4; y++) for (let x = 4; x < W - 4; x++) {
    const v = lum(r.data, x, y);
    if (isText(x, y)) { textTotal++; if (v === 255) textWhite++; }
    else { paperTotal++; if (v === 0) darkPaper++; }
  }
  ok(darkPaper / paperTotal < 0.05, `sombra não vira preto (${(100 * darkPaper / paperTotal).toFixed(1)}% do papel)`);
  ok(textWhite / textTotal < 0.1, `texto vira preto (${(100 * textWhite / textTotal).toFixed(1)}% ficou branco)`);
}

// 5) Binarização adaptativa: fundo uniforme vira todo branco
{
  const g = new Uint8Array(50 * 50).fill(200);
  const b = Core.adaptiveBinarize(g, 50, 50, 8, 12);
  ok(b.every((v) => v === 255), 'fundo uniforme vira branco');
}

// 6) Binarização adaptativa: traço fino escuro vira preto
{
  const g = new Uint8Array(60 * 60).fill(220);
  for (let x = 0; x < 60; x++) g[30 * 60 + x] = 40;
  const b = Core.adaptiveBinarize(g, 60, 60, 8, 12);
  ok(b[30 * 60 + 30] === 0, 'traço escuro vira preto');
  ok(b[10 * 60 + 10] === 255, 'papel ao redor continua branco');
}

// 7) Ganho de branco no removeShadows: gain 1 preserva o comportamento anterior
{
  const img = new Uint8ClampedArray(40 * 40 * 4).fill(200);
  for (let i = 3; i < img.length; i += 4) img[i] = 255;
  const a = Core.removeShadows(img, 40, 40, 12, 1);
  const b = Core.removeShadows(img, 40, 40, 12, 1.12);
  ok(a.data[0] >= 250, 'uniforme com gain 1 fica branco');
  ok(b.data[0] >= a.data[0], 'gain maior não escurece o papel');
}

console.log(`Testes da Etapa 6 (qualidade): ${passes} aprovados, ${fails} falhas`);
process.exit(fails ? 1 : 0);
