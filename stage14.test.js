const Core = require('./core.js');
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }
// 1) moveItem move para cima e para baixo sem alterar o original
{
  const a = ['A', 'B', 'C', 'D'];
  ok(JSON.stringify(Core.moveItem(a, 0, 2)) === JSON.stringify(['B', 'C', 'A', 'D']), 'mover para baixo');
  ok(JSON.stringify(Core.moveItem(a, 3, 1)) === JSON.stringify(['A', 'D', 'B', 'C']), 'mover para cima');
  ok(JSON.stringify(a) === JSON.stringify(['A', 'B', 'C', 'D']), 'original não é alterado');
}
// 2) moveItem ignora posições inválidas
{
  const a = ['A', 'B'];
  ok(JSON.stringify(Core.moveItem(a, 0, 5)) === JSON.stringify(['A', 'B']), 'destino fora do intervalo');
  ok(JSON.stringify(Core.moveItem(a, 1, 1)) === JSON.stringify(['A', 'B']), 'mesma posição');
}
// 3) dragTarget escolhe o centro mais próximo
{
  const centers = [50, 150, 250];
  ok(Core.dragTarget(centers, 60) === 0, 'perto do primeiro');
  ok(Core.dragTarget(centers, 170) === 1, 'perto do segundo');
  ok(Core.dragTarget(centers, 400) === 2, 'abaixo de todos vai para o último');
  ok(Core.dragTarget(centers, -90) === 0, 'acima de todos vai para o primeiro');
}
// 4) pruneSelection mantém só ids visíveis, sem alterar a entrada
{
  const sel = ['a', 'b', 'c'];
  ok(JSON.stringify(Core.pruneSelection(sel, ['b', 'c', 'z'])) === JSON.stringify(['b', 'c']), 'seleção mantém só ids visíveis');
  ok(JSON.stringify(sel) === JSON.stringify(['a', 'b', 'c']), 'entrada não é alterada');
  ok(Core.pruneSelection([], ['x']).length === 0, 'seleção vazia continua vazia');
}
console.log(`Testes da Etapa 14 (reordenação): ${passes} aprovados, ${fails} falhas`);
process.exit(fails ? 1 : 0);
