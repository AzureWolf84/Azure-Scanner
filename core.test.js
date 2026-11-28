const Core = require('./core.js');
let fails = 0, passes = 0;
function ok(cond, msg) { if (cond) passes++; else { fails++; console.log('FALHA:', msg); } }
function near(a, b, tol, msg) { ok(Math.abs(a - b) <= tol, msg + ` (obtido ${a}, esperado ${b})`); }

// 1. Limiar de Otsu separa duas populações bem definidas
{
  const g = new Uint8Array(1000);
  for (let i = 0; i < 1000; i++) g[i] = i < 500 ? 30 : 220;
  const t = Core.otsuThreshold(g);
  ok(t >= 30 && t < 220, 'Otsu deve ficar entre as duas populações, obtido ' + t);
}

// 2. Detecção de cantos de uma folha clara sobre fundo escuro
{
  const W = 200, H = 150;
  const rgba = new Uint8ClampedArray(W * H * 4);
  const x0 = 30, x1 = 170, y0 = 20, y1 = 130; // folha retangular
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const inside = x >= x0 && x <= x1 && y >= y0 && y <= y1;
    const v = inside ? 240 : 25;
    const o = (y * W + x) * 4; rgba[o] = v; rgba[o + 1] = v; rgba[o + 2] = v; rgba[o + 3] = 255;
  }
  const gray = Core.toGray(rgba, W, H);
  const c = Core.detectCorners(gray, W, H);
  ok(c !== null, 'Deve detectar a folha');
  if (c) {
    const [tl, tr, br, bl] = c;
    near(tl[0], x0, 2, 'TL x'); near(tl[1], y0, 2, 'TL y');
    near(tr[0], x1, 2, 'TR x'); near(tr[1], y0, 2, 'TR y');
    near(br[0], x1, 2, 'BR x'); near(br[1], y1, 2, 'BR y');
    near(bl[0], x0, 2, 'BL x'); near(bl[1], y1, 2, 'BL y');
  }
  // 3. Imagem sem folha (tudo escuro) deve retornar null
  const dark = new Uint8Array(W * H).fill(20);
  ok(Core.detectCorners(dark, W, H) === null, 'Sem folha deve retornar null');
}

// 4. Homografia: mapear quadrado em trapézio e verificar um ponto
{
  const src = [[0, 0], [100, 0], [100, 100], [0, 100]];
  const dst = [[10, 5], [90, 0], [100, 100], [0, 95]];
  const H = Core.homography(src, dst);
  const [h0, h1, h2, h3, h4, h5, h6, h7] = H;
  for (let i = 0; i < 4; i++) {
    const [u, v] = src[i];
    const d = h6 * u + h7 * v + 1;
    near((h0 * u + h1 * v + h2) / d, dst[i][0], 1e-6, 'homografia x ' + i);
    near((h3 * u + h4 * v + h5) / d, dst[i][1], 1e-6, 'homografia y ' + i);
  }
}

// 5. Warp de quadrilátero retangular (sem distorção) preserva cor e tamanho
{
  const W = 100, H = 80;
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) { rgba[i * 4] = 200; rgba[i * 4 + 1] = 50; rgba[i * 4 + 2] = 10; rgba[i * 4 + 3] = 255; }
  const quad = [[10, 10], [60, 10], [60, 50], [10, 50]];
  const r = Core.warp(rgba, W, H, quad, 2480);
  ok(r.w === 50 && r.h === 40, 'dimensão do recorte: ' + r.w + 'x' + r.h);
  const mid = (20 * r.w + 25) * 4;
  near(r.data[mid], 200, 1, 'cor R preservada');
  near(r.data[mid + 1], 50, 1, 'cor G preservada');
}

// 6. Warp respeita limite de tamanho
{
  const W = 3000, H = 2000;
  const rgba = new Uint8ClampedArray(W * H * 4).fill(128);
  const r = Core.warp(rgba, W, H, [[0, 0], [2900, 0], [2900, 1900], [0, 1900]], 1000);
  ok(Math.max(r.w, r.h) <= 1000, 'limite de lado máximo: ' + Math.max(r.w, r.h));
}

// 7. PDF: estrutura, contagem de páginas e offsets do xref
{
  const jpeg = new Uint8Array([0xFF, 0xD8, 0xFF, 0xD9]); // JPEG mínimo (marcadores SOI/EOI)
  const pages = [{ jpeg, w: 800, h: 600 }, { jpeg, w: 500, h: 700 }];
  const pdf = Core.buildPdf(pages);
  const txt = Buffer.from(pdf).toString('latin1');
  ok(txt.startsWith('%PDF-1.4'), 'cabeçalho PDF');
  ok(txt.trimEnd().endsWith('%%EOF'), 'fim do arquivo');
  ok(txt.includes('/Count 2'), 'contagem de páginas = 2');
  ok(txt.includes('/DCTDecode'), 'imagem JPEG');
  const sx = txt.lastIndexOf('startxref');
  const xrefPos = parseInt(txt.slice(sx + 10).trim(), 10);
  ok(txt.substr(xrefPos, 4) === 'xref', 'startxref aponta para xref');
  const lines = txt.substr(xrefPos).split('\n');
  const count = parseInt(lines[1].split(' ')[1], 10);
  let allGood = true;
  for (let n = 1; n < count; n++) {
    const off = parseInt(lines[2 + n].slice(0, 10), 10);
    if (txt.substr(off, (n + ' 0 obj').length) !== n + ' 0 obj') { allGood = false; console.log('offset ruim obj', n); }
  }
  ok(allGood, 'todos os offsets do xref apontam para "N 0 obj"');
  ok(pdf.length > 0 && pdf instanceof Uint8Array, 'retorno Uint8Array');
}

console.log(`Testes: ${passes} aprovados, ${fails} falhas`);
process.exit(fails ? 1 : 0);
