const Core = require('./core.js');
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }
// 1) Uma imagem por página, na ordem recebida
{
  const html = Core.printHtml(['blob:a', 'blob:b', 'blob:c']);
  ok((html.match(/<img /g) || []).length === 3, 'uma imagem por página');
  ok(html.indexOf('blob:a') < html.indexOf('blob:b') && html.indexOf('blob:b') < html.indexOf('blob:c'), 'ordem preservada');
}
// 2) Quebra de página entre as imagens e sem quebra depois da última
{
  const html = Core.printHtml(['blob:a', 'blob:b']);
  ok(html.includes('page-break-after:always'), 'quebra de página entre as folhas');
  ok(html.includes('img:last-child{page-break-after:auto'), 'última folha sem quebra extra');
  ok(html.includes('@page{margin:0}'), 'sem margens na impressão');
}
// 3) Página vazia gera documento válido sem imagens
{
  const html = Core.printHtml([]);
  ok(html.startsWith('<!doctype html>') && html.includes('</html>') && !html.includes('<img '), 'lista vazia gera HTML sem imagens');
}
console.log(`Testes da Etapa 17 (impressão): ${passes} aprovados, ${fails} falhas`);
process.exit(fails ? 1 : 0);
