const Core = require('./core.js');
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }
const jpeg = new Uint8Array([255, 216, 255, 217]);
const txt = (u8) => Buffer.from(u8).toString('latin1');
// 1) Sem marca: nenhuma fonte extra e nenhum texto de marca
{
  const pdf = txt(Core.buildPdf([{ jpeg, w: 400, h: 600 }]));
  ok(!pdf.includes('/Helvetica'), "sem marca d'água não cria fonte");
  ok(!pdf.includes(' Tm ('), "sem marca d'água não desenha texto");
}
// 2) Com marca: fonte criada e texto desenhado em cada página
{
  const pdf = txt(Core.buildPdf([{ jpeg, w: 400, h: 600, watermark: 'CONFIDENCIAL' }, { jpeg, w: 400, h: 600, watermark: 'CONFIDENCIAL' }]));
  ok(pdf.includes('/BaseFont /Helvetica'), 'marca cria a fonte Helvetica');
  ok((pdf.match(/\(CONFIDENCIAL\) Tj/g) || []).length === 2, 'marca aparece nas duas páginas');
  ok(pdf.includes('/Font << /F1 '), 'página referencia a fonte da marca');
}
// 3) Parênteses e barras são escapados; acentos viram ?
{
  const op = Core.watermarkOps('A(B)\\C ação', 400, 600);
  ok(op.includes('(A\\(B\\)\\\\C a??o) Tj'), 'texto escapado e ASCII');
}
// 4) Marca só nas páginas que a pedem
{
  const pdf = txt(Core.buildPdf([{ jpeg, w: 400, h: 600, watermark: 'X' }, { jpeg, w: 400, h: 600 }]));
  ok((pdf.match(/\(X\) Tj/g) || []).length === 1, 'marca só nas páginas que a pedem');
}
console.log(`Testes da Etapa 15 (marca d'água): ${passes} aprovados, ${fails} falhas`);
process.exit(fails ? 1 : 0);
