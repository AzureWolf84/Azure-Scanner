/* Etapa 29: visualizador interno (páginas extraídas do PDF) e detecção em página densa. */
const Core = require('./core.js');
const PdfCrypt = require('./crypt.js');
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }
const jpg = (n) => new Uint8Array([0xFF, 0xD8, n, n, n, 0xFF, 0xD9]);

(async () => {
  // 1) PDF do app: uma imagem por página, na ordem, com dimensões e bytes intactos
  const pdf = Core.buildPdf([{ jpeg: jpg(1), w: 400, h: 600 }, { jpeg: jpg(2), w: 300, h: 500 }, { jpeg: jpg(3), w: 800, h: 600 }]);
  const pages = Core.extractPdfJpegs(pdf);
  ok(pages && pages.length === 3, 'extrai as 3 páginas');
  ok(pages && pages.map((p) => p.w + 'x' + p.h).join(',') === '400x600,300x500,800x600', 'dimensões na ordem das páginas');
  ok(pages && pages.every((p, i) => p.jpeg[2] === i + 1 && p.jpeg.length === 7), 'bytes de cada JPEG intactos');

  // 2) PDF pesquisável (camada de texto do OCR) continua legível
  const withText = Core.buildPdf([{ jpeg: jpg(9), w: 400, h: 600, words: [{ text: 'teste', x: 0.1, y: 0.1, w: 0.2, h: 0.05 }] }]);
  const p2 = Core.extractPdfJpegs(withText);
  ok(p2 && p2.length === 1 && p2[0].jpeg[2] === 9, 'PDF com texto do OCR');

  // 3) PDF com senha: não dá para ler sem a senha -> null (o app oferece abrir no leitor do aparelho)
  const enc = await PdfCrypt.encryptPdf(Core.pdfLayout([{ jpeg: jpg(4), w: 400, h: 600 }]), 'segredo123');
  ok(Core.extractPdfJpegs(enc) === null, 'PDF com senha devolve null');

  // 4) PDF de outra origem / lixo -> null, sem lançar erro
  ok(Core.extractPdfJpegs(new TextEncoder().encode('%PDF-1.7\nqualquer coisa')) === null, 'PDF estranho devolve null');

  // 5) detecção de folha com muitas linhas de texto (bordas do texto mais fortes que a da folha)
  const W = 600, H = 800, d = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const paper = x >= 75 && x < 525 && y >= 75 && y < 725;
    let v = paper ? 245 : 90;
    if (paper && x >= 115 && x < 485 && y >= 130 && y < 675 && (y - 130) % 30 < 9) v = 40;
    const i = (y * W + x) * 4; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255;
  }
  const q = Core.detectRefined(d, W, H, 720);
  const truth = [[75, 75], [524, 75], [524, 724], [75, 724]];
  const err = q.length ? Math.max(...q[0].map((p, i) => Math.hypot(p[0] - truth[i][0], p[1] - truth[i][1]))) : Infinity;
  ok(err < 2, 'página densa de texto detectada (erro ' + err.toFixed(2) + ' px)');

  console.log('Testes da Etapa 29 (visualizador e página densa): ' + passes + ' aprovados, ' + fails + ' falhas');
  if (fails) process.exit(1);
})();
