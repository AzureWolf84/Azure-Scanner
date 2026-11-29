global.Core = require('./core.js');
const Core = global.Core;
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }

// Página sintética com linhas de texto horizontais (tinta escura) sobre papel branco
function page(W, H, rot) {
  const d = new Uint8ClampedArray(W * H * 4).fill(245);
  for (let i = 3; i < d.length; i += 4) d[i] = 255;
  for (let row = 30; row < H - 20; row += 22) {
    for (let y = row; y < row + 5; y++) for (let x = 40; x < W - 40; x++) {
      if ((x >> 2) % 3 === 0) continue; // falhas de tinta, parece texto
      const o = (y * W + x) * 4; d[o] = d[o + 1] = d[o + 2] = 50;
    }
  }
  return rot ? Core.rotate(d, W, H, rot).data : d;
}

// 1) Inclinação estimada perto do valor real (4 graus)
{
  const img = page(400, 300, 4);
  const a = Core.estimateSkew(img, 400, 300);
  ok(Math.abs(Math.abs(a) - 4) <= 0.5, `inclinação de 4° estimada (${a})`);
}
// 2) Página reta: inclinação estimada perto de zero
{
  const a = Core.estimateSkew(page(400, 300, 0), 400, 300);
  ok(Math.abs(a) <= 0.5, `página reta tem inclinação ~0 (${a})`);
}
// 3) Correção: depois de endireitar, a inclinação volta a ~0
{
  const img = page(400, 300, 4);
  const fixed = Core.deskew(img, 400, 300);
  const again = Core.estimateSkew(fixed.data, 400, 300);
  ok(Math.abs(again) <= 0.5, `após correção a inclinação é ~0 (${again.toFixed(2)})`);
  ok(fixed.data.length === img.length, 'correção mantém o tamanho');
}
// 4) Rotação preserva o tamanho e os cantos ficam brancos
{
  const img = page(200, 150, 0);
  const r = Core.rotate(img, 200, 150, 10);
  ok(r.w === 200 && r.h === 150 && r.data.length === img.length, 'rotação mantém dimensões');
  ok(r.data[0] === 255 && r.data[1] === 255, 'canto que sai da imagem fica branco');
}

// 5) Equilíbrio de branco pelo papel neutraliza dominante amarela
{
  const W = 80, H = 80; const d = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < d.length; i += 4) { d[i] = 235; d[i + 1] = 210; d[i + 2] = 150; d[i + 3] = 255; }
  for (let y = 30; y < 40; y++) for (let x = 20; x < 60; x++) { const o = (y * W + x) * 4; d[o] = d[o + 1] = d[o + 2] = 60; }
  const r = Core.paperWhiteBalance(d, W, H);
  const o = (5 * W + 5) * 4;
  const spread = Math.max(r.data[o], r.data[o + 1], r.data[o + 2]) - Math.min(r.data[o], r.data[o + 1], r.data[o + 2]);
  ok(spread < 25, `papel amarelado fica neutro (diferença entre canais ${spread})`);
  const t = (35 * W + 30) * 4;
  ok(r.data[t] < 120, 'tinta continua escura após o equilíbrio de branco');
}

// 6) Nitidez com limiar: não amplifica ruído em área lisa, mas realça borda real
{
  const W = 60, H = 60;
  const flat = new Uint8ClampedArray(W * H * 4).fill(200);
  for (let i = 3; i < flat.length; i += 4) flat[i] = 255;
  const s = Core.sharpen(flat, W, H, 1.0, 6);
  ok(s.data[(30 * W + 30) * 4] === 200, 'área lisa não muda com a nitidez');
  const edge = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const o = (y * W + x) * 4; const v = x < 30 ? 180 : 120; edge[o] = edge[o + 1] = edge[o + 2] = v; edge[o + 3] = 255; }
  const e = Core.sharpen(edge, W, H, 0.6, 6);
  const before = edge[(30 * W + 30) * 4] - edge[(30 * W + 29) * 4];
  const after = e.data[(30 * W + 30) * 4] - e.data[(30 * W + 29) * 4];
  ok(Math.abs(after) > Math.abs(before), `borda real fica mais nítida (${before} -> ${after})`);
}
// 7) Nitidez média é o padrão do automático (filtro roda sem opções)
{
  const W = 60, H = 60; const d = new Uint8ClampedArray(W * H * 4).fill(200);
  for (let i = 3; i < d.length; i += 4) d[i] = 255;
  const a = Core.applyFilter(d, W, H, 'auto');
  const b = Core.applyFilter(d, W, H, 'auto', { sharpen: 0.6 });
  ok(JSON.stringify(Array.from(a.data.slice(0, 40))) === JSON.stringify(Array.from(b.data.slice(0, 40))), 'padrão do automático = nitidez média (0,6)');
}

console.log(`Testes da Etapa 8 (qualidade 1.5.0): ${passes} aprovados, ${fails} falhas`);
process.exit(fails ? 1 : 0);
