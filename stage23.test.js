const Core = require('./core.js');
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }
// A impressão de documentos usa o HTML da página de impressão; a regra de imagens é testada aqui.
// 1) Uma imagem guardada vira uma página de impressão
{
  const html = Core.printHtml(['blob:1']);
  ok((html.match(/<img /g) || []).length === 1, 'documento de uma página imprime uma imagem');
}
// 2) Documento com várias páginas mantém a ordem
{
  const html = Core.printHtml(['blob:p1', 'blob:p2', 'blob:p3']);
  ok(html.indexOf('blob:p1') < html.indexOf('blob:p2') && html.indexOf('blob:p2') < html.indexOf('blob:p3'), 'ordem das páginas preservada');
}
// 3) Lista de imagens vazia gera impressão sem páginas (não chamado pelo app, que usa o aviso)
{
  ok(!Core.printHtml([]).includes('<img '), 'sem imagens não há páginas');
}
console.log(`Testes da Etapa 23 (impressão da biblioteca): ${passes} aprovados, ${fails} falhas`);
process.exit(fails ? 1 : 0);
