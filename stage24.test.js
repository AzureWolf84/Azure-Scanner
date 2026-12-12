const Core = require('./core.js');
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }
// 1) Formatação legível
{
  ok(Core.formatBytes(0) === '0 B', 'zero bytes');
  ok(Core.formatBytes(1536) === '1.5 KB', 'kilobytes com uma casa');
  ok(Core.formatBytes(5 * 1024 * 1024) === '5.0 MB', 'megabytes');
  ok(Core.formatBytes(2 * 1024 * 1024 * 1024) === '2.00 GB', 'gigabytes');
  ok(Core.formatBytes(-5) === '0 B' && Core.formatBytes(NaN) === '0 B', 'valores inválidos viram zero');
}
// 2) Soma de documentos: PDF por blob e imagens por array de bytes
{
  const docs = [
    { pdf: { size: 1000 }, images: [new Uint8Array(200), new Uint8Array(300)] },
    { pdf: { size: 500 }, images: [] }
  ];
  ok(Core.sumDocumentBytes(docs) === 1000 + 200 + 300 + 500, 'soma PDFs e imagens de todos os documentos');
  ok(Core.sumDocumentBytes([]) === 0, 'sem documentos, zero');
  ok(Core.sumDocumentBytes([{ pdf: { size: 40 } }]) === 40, 'documento antigo sem imagens conta só o PDF');
}
console.log(`Testes da Etapa 24 (armazenamento): ${passes} aprovados, ${fails} falhas`);
process.exit(fails ? 1 : 0);
