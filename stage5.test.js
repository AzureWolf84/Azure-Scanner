global.Core = require('./core.js');
const Core = global.Core;
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }
const px = (img, x, y) => { const o = (y * img.w + x) * 4; return [img.data[o], img.data[o + 1], img.data[o + 2]]; };
const mk = (w, h, fn) => { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [r, g, b] = fn(x, y); const o = (y * w + x) * 4; d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = 255; } return { data: d, w, h }; };

// 1) Equilíbrio de branco: foto com dominante amarelada volta a ser neutra
{
  const img = mk(40, 40, () => [220, 190, 120]);
  const r = Core.restorePhoto(img.data, img.w, img.h);
  const [a, b, c] = px(r, 20, 20);
  ok(Math.abs(a - b) < 12 && Math.abs(b - c) < 12, `dominante amarela reduzida (${a},${b},${c})`);
  ok(r.data.every((v, i) => i % 4 !== 3 || v === 255), 'alfa 255 após restauração');
}

// 2) Poeira: ponto escuro isolado em papel claro é corrigido
{
  const img = mk(30, 30, (x, y) => (x === 15 && y === 15 ? [20, 20, 20] : [235, 235, 235]));
  const r = Core.restorePhoto(img.data, img.w, img.h);
  const [v] = px(r, 15, 15);
  ok(v > 150, `poeira isolada é atenuada (valor ${v}, antes 20)`);
}

// 3) Texto (linhas escuras largas) não é tratado como poeira
{
  const img = mk(40, 40, (x, y) => (y > 15 && y < 25 ? [40, 40, 40] : [235, 235, 235]));
  const r = Core.restorePhoto(img.data, img.w, img.h);
  const [dark] = px(r, 20, 20);
  const [paper] = px(r, 20, 5);
  ok(dark < 90 && paper > 200, `texto preservado (texto ${dark}, papel ${paper})`);
}

// 4) Níveis: contraste baixo é expandido
{
  const img = mk(50, 50, (x) => [100 + (x % 40), 100 + (x % 40), 100 + (x % 40)]);
  const r = Core.restorePhoto(img.data, img.w, img.h);
  let mn = 255, mx = 0;
  for (let i = 0; i < r.data.length; i += 4) { mn = Math.min(mn, r.data[i]); mx = Math.max(mx, r.data[i]); }
  ok(mx - mn > 150, `níveis expandidos (faixa ${mn}..${mx})`);
}

// 5) Nitidez: borda entre claro e escuro fica mais acentuada
{
  const base = mk(40, 20, (x) => (x < 20 ? [150, 150, 150] : [170, 170, 170]));
  const sharp = Core.restorePhoto(base.data, base.w, base.h);
  const edgeBefore = px(base, 20, 10)[0] - px(base, 19, 10)[0];
  const edgeAfter = px(sharp, 20, 10)[0] - px(sharp, 19, 10)[0];
  ok(edgeAfter > edgeBefore * 1.2 && edgeAfter < edgeBefore * 2.5, `borda mais nítida sem exagero (antes ${edgeBefore}, depois ${edgeAfter})`);
}

// 6) Divisão de página dupla: lombada escura no centro
{
  const W = 400, H = 200, gutterX = 200;
  const img = mk(W, H, (x) => (Math.abs(x - gutterX) <= 4 ? [60, 60, 60] : [235, 235, 235]));
  const s = Core.splitSpread(img.data, W, H);
  ok(Math.abs(s.gutter - gutterX) <= 3, `lombada encontrada perto do centro (x=${s.gutter})`);
  ok(Math.abs(s.left.w - 200) <= 8 && Math.abs(s.right.w - 200) <= 8, `metades com largura próxima de 200 (${s.left.w}, ${s.right.w})`);
  ok(s.left.h === H && s.right.h === H, 'altura preservada nas duas páginas');
  ok(px(s.left, s.left.w - 1, 50)[0] > 200 && px(s.right, 0, 50)[0] > 200, 'bordas internas das páginas não contêm a lombada');
  ok(s.left.data.length === s.left.w * H * 4 && s.right.data.length === s.right.w * H * 4, 'buffers com tamanho correto');
}

// 7) Sem lombada (página única): divide ao meio sem erro
{
  const W = 300, H = 120;
  const img = mk(W, H, () => [230, 230, 230]);
  const s = Core.splitSpread(img.data, W, H);
  ok(Math.abs(s.gutter - Math.round(W / 2)) <= 1, 'sem vale, divide ao meio');
  ok(s.left.w + s.right.w <= W && s.left.w > 100 && s.right.w > 100, 'metades válidas sem lombada');
}

// 8) Lombada deslocada é encontrada (não assume o centro exato)
{
  const W = 400, H = 150, gutterX = 170;
  const img = mk(W, H, (x) => (Math.abs(x - gutterX) <= 3 ? [70, 70, 70] : [235, 235, 235]));
  const s = Core.splitSpread(img.data, W, H);
  ok(Math.abs(s.gutter - gutterX) <= 3, `lombada deslocada encontrada (x=${s.gutter}, esperado ${gutterX})`);
}

console.log(`Testes da Etapa 5: ${passes} aprovados, ${fails} falhas`);
process.exit(fails ? 1 : 0);
