const Core = require('./core.js');
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }

const W = 200, H = 150;
function makeImage(bgFn, textFn) {
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let v = bgFn(x, y);
    if (textFn && textFn(x, y)) v = 50;
    const o = (y * W + x) * 4; rgba[o] = v; rgba[o + 1] = v; rgba[o + 2] = v; rgba[o + 3] = 255;
  }
  return rgba;
}
// Linhas de "texto" e um gradiente de sombra diagonal sobre o papel
const text = (x, y) => (y % 30 > 10 && y % 30 < 16 && x > 30 && x < 170);
const shadowBg = (x, y) => 120 + Math.round(110 * (x / W)); // sombra: escuro à esquerda, claro à direita

// 1) Filtro P&B: saída só com 0 e 255
{
  const img = makeImage(shadowBg, text);
  const r = Core.applyFilter(img, W, H, 'bw');
  let onlyBW = true, hasWhite = false, hasBlack = false;
  for (let i = 0; i < r.data.length; i += 4) {
    const v = r.data[i];
    if (v !== 0 && v !== 255) onlyBW = false;
    if (v === 255) hasWhite = true; if (v === 0) hasBlack = true;
    if (r.data[i] !== r.data[i + 1] || r.data[i] !== r.data[i + 2]) onlyBW = false;
  }
  ok(onlyBW && hasWhite && hasBlack, 'P&B gera apenas preto e branco');
}

// 2) Tons de cinza: r = g = b em todos os pixels
{
  const img = Uint8ClampedArray.from([200, 50, 10, 255, 30, 220, 90, 255]);
  const r = Core.applyFilter(img, 2, 1, 'gray');
  ok(r.data[0] === r.data[1] && r.data[1] === r.data[2], 'cinza: canais iguais (pixel 1)');
  ok(r.data[4] === r.data[5] && r.data[5] === r.data[6], 'cinza: canais iguais (pixel 2)');
}

// 3) Cor original: saída idêntica à entrada, e cópia independente
{
  const img = makeImage(shadowBg, text);
  const r = Core.applyFilter(img, W, H, 'original');
  let same = r.data.length === img.length;
  for (let i = 0; same && i < img.length; i++) if (r.data[i] !== img[i]) same = false;
  ok(same, 'cor original preserva os pixels');
  r.data[0] = 7;
  ok(img[0] !== 7, 'cor original devolve cópia, não referência');
}

// 4) Contraste: amplia a faixa dinâmica (min ~0, max ~255) e preserva ordem relativa
{
  const img = makeImage((x) => 100 + (x % 40), null); // faixa estreita 100..139
  const r = Core.applyFilter(img, W, H, 'contrast');
  let mn = 255, mx = 0;
  for (let i = 0; i < r.data.length; i += 4) { mn = Math.min(mn, r.data[i]); mx = Math.max(mx, r.data[i]); }
  ok(mn <= 5 && mx >= 250, `contraste expande a faixa (${mn}..${mx})`);
}

// 5) Filtro desconhecido gera erro explícito
{
  let threw = false;
  try { Core.applyFilter(makeImage(() => 100), W, H, 'inexistente'); } catch (e) { threw = true; }
  ok(threw, 'filtro desconhecido lança erro');
}

// 6) Borracha inteligente: remove o gradiente de sombra do fundo
{
  const img = makeImage(shadowBg, text);
  const bgSpread = (data) => {
    let mn = 255, mx = 0;
    for (let y = 2; y < H - 2; y += 1) for (let x = 2; x < W - 2; x += 1) {
      if (text(x, y)) continue;
      const v = data[(y * W + x) * 4];
      mn = Math.min(mn, v); mx = Math.max(mx, v);
    }
    return mx - mn;
  };
  const before = bgSpread(img);
  const after = Core.removeShadows(img, W, H, 16);
  const spreadAfter = bgSpread(after.data);
  ok(before > 80, 'sombra original tem variação forte (' + before + ')');
  ok(spreadAfter < before * 0.4, `borracha reduz a variação do fundo (${before} -> ${spreadAfter})`);
  // 7) Texto continua mais escuro que o papel após a borracha
  let tSum = 0, tN = 0, pSum = 0, pN = 0;
  for (let y = 4; y < H - 4; y++) for (let x = 4; x < W - 4; x++) {
    const v = after.data[(y * W + x) * 4];
    if (text(x, y)) { tSum += v; tN++; } else if (x > 60 && x < 140 && y % 30 > 20) { pSum += v; pN++; }
  }
  ok(tSum / tN < (pSum / pN) * 0.6, 'texto permanece mais escuro que o papel após a borracha');
  ok(after.data.length === img.length, 'borracha mantém dimensões');
  ok(Array.from(after.data).every((v, i) => (i % 4 !== 3) || v === 255), 'canal alfa permanece 255');
}

// 8) Borracha em imagem uniforme não altera a cor (fundo branco continua branco)
{
  const img = makeImage(() => 240, null);
  const r = Core.removeShadows(img, W, H, 16);
  let ok2 = true;
  for (let i = 0; i < r.data.length; i += 4) if (r.data[i] < 250) { ok2 = false; break; }
  ok(ok2, 'fundo uniforme claro permanece claro');
}

// 9) Dimensões pequenas (menores que a célula) não quebram
{
  const img = new Uint8ClampedArray(5 * 3 * 4).fill(200);
  const r = Core.removeShadows(img, 5, 3, 16);
  ok(r.data.length === img.length, 'imagem menor que a célula');
}

console.log(`Testes da Etapa 2: ${passes} aprovados, ${fails} falhas`);
process.exit(fails ? 1 : 0);
