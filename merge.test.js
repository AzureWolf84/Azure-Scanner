const Core = require('./core.js');
let f = 0, p = 0; const ok = (c, m) => { if (c) p++; else { f++; console.log('FALHA:', m); } };
const jpg = (n, b) => { const a = new Uint8Array(n); a[0] = 0xFF; a[1] = 0xD8; a.fill(b, 2); return a; };
const pg = (b, extra) => Object.assign({ w: 200, h: 300, jpeg: jpg(40 + b, b) }, extra || {});
const words = [{ text: 'Olá', x0: 10, y0: 10, x1: 60, y1: 30 }, { text: 'mundo', x0: 70, y0: 10, x1: 140, y1: 30 }];

// extração: ida e volta com texto e marca d'água
const src = Core.buildPdf([pg(1, { words, watermark: 'COPIA' }), pg(2), pg(3, { words })]);
const ex = Core.extractPdfPages(src);
ok(ex && ex.length === 3, 'extrai 3 páginas');
ok(ex[0].w === 200 && ex[0].h === 300 && ex[0].jpeg.length === 41 && ex[0].jpeg[5] === 1, 'dimensões e JPEG da página 1');
ok(ex[0].extra.includes('Tj') && ex[0].extra.includes('COPIA'), 'página 1 mantém texto e marca d\'água');
ok(ex[1].extra === '', 'página sem texto não ganha extra');
ok(ex[2].extra.includes('Tj') && !ex[2].extra.includes('COPIA'), 'página 3 só com texto');
const again = Core.extractPdfPages(Core.buildPdf(ex));
ok(again.length === 3 && again.every((x, i) => x.extra === ex[i].extra && x.jpeg.length === ex[i].jpeg.length), 'reconstruir e extrair de novo é idempotente');
ok(Buffer.from(Core.buildPdf(ex)).equals(Buffer.from(Core.buildPdf(again))), 'PDF reconstruído é determinístico');

// juntar dois documentos (dois PDFs do app)
const a = Core.extractPdfPages(Core.buildPdf([pg(10, { words })]));
const b = Core.extractPdfPages(Core.buildPdf([pg(20), pg(21, { watermark: 'X' })]));
const merged = Core.extractPdfPages(Core.buildPdf([...a, ...b]));
ok(merged.length === 3 && merged[0].extra.includes('Tj') && merged[1].extra === '' && merged[2].extra.includes('X'), 'junção preserva texto e marca d\'água de cada página');
ok(merged[0].jpeg[5] === 10 && merged[1].jpeg[5] === 20 && merged[2].jpeg[5] === 21, 'ordem das páginas na junção');

// dividir: subconjunto
const part = Core.extractPdfPages(Core.buildPdf([ex[2], ex[0]]));
ok(part.length === 2 && part[0].jpeg[5] === 3 && part[1].jpeg[5] === 1, 'divisão com páginas escolhidas');

// recusas
ok(Core.extractPdfPages(new Uint8Array([1, 2, 3])) === null, 'lixo não é PDF do app');
ok(Core.extractPdfPages(Buffer.from('%PDF-1.4\n/Encrypt 5 0 R')) === null, 'PDF criptografado é recusado');
const bad = Buffer.from(Core.buildPdf([pg(1)])); bad[bad.indexOf('DCTDecode') + 30] = bad[bad.indexOf('DCTDecode') + 30];
const trunc = Core.buildPdf([pg(1), pg(2)]).slice(0, 400);
ok(Core.extractPdfPages(trunc) === null, 'PDF truncado é recusado');
ok(Core.extractPdfPages(new TextEncoder().encode('%PDF-1.4\n1 0 obj\n<< /Length 4 >>\nstream\nabcd\nendstream\nendobj\n')) === null, 'conteúdo que não é do app é recusado');

// textos por página
const t3 = Core.joinPageTexts(['um', 'dois\nlinhas', 'três']);
const sp = Core.splitPageTexts(t3, 3);
ok(sp && sp[0] === 'um' && sp[1] === 'dois\nlinhas' && sp[2] === 'três', 'separa o texto por página (ida e volta)');
ok(Core.splitPageTexts('x', 1)[0] === 'x', 'uma página: texto inteiro');
ok(Core.splitPageTexts('texto sem marcador', 3) === null, 'sem marcadores com 3 páginas: não adivinha');
ok(Core.splitPageTexts(t3, 2) === null, 'quantidade de marcadores diferente: recusa');
ok(Core.splitPageTexts('', 3).length === 3 && Core.splitPageTexts('', 3).every((s) => s === ''), 'sem texto: páginas vazias');
const tricky = Core.joinPageTexts(['a — página 2 — b', 'c']);
ok(Core.splitPageTexts(tricky, 2) && Core.splitPageTexts(tricky, 2)[0] === 'a — página 2 — b', 'marcador no meio da linha não confunde');

// intervalos
let r = Core.parsePageRanges('1-3, 5', 6);
ok(JSON.stringify(r.groups) === '[[1,2,3],[5],[4,6]]', 'intervalos + restante: ' + JSON.stringify(r));
ok(JSON.stringify(Core.parsePageRanges('todas', 3).groups) === '[[1],[2],[3]]' && Core.parsePageRanges('ALL', 2).groups.length === 2, 'todas');
ok(JSON.stringify(Core.parsePageRanges('1-6', 6).groups) === '[[1,2,3,4,5,6]]', 'sem restante quando cobre tudo');
ok(Core.parsePageRanges('', 3).error === 'empty' && Core.parsePageRanges(null, 3).error === 'empty', 'vazio');
ok(Core.parsePageRanges('0-2', 5).error === 'range' && Core.parsePageRanges('2-9', 5).error === 'range' && Core.parsePageRanges('4-2', 5).error === 'range', 'fora do intervalo ou invertido');
ok(Core.parsePageRanges('1-3,3', 5).error === 'repeat' && Core.parsePageRanges('1-3;2', 5).error === 'repeat', 'página repetida');
ok(Core.parsePageRanges('1,a', 5).error === 'syntax' && Core.parsePageRanges('1--2', 5).error === 'syntax', 'sintaxe');
ok(JSON.stringify(Core.parsePageRanges(' 2 ; 4 - 5 ', 5).groups) === '[[2],[4,5],[1,3]]', 'espaços e ponto e vírgula');
console.log(`Testes de juntar/dividir: ${p} aprovados, ${f} falhas`); process.exit(f ? 1 : 0);
