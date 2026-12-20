const F = require('./fields.js');
let f = 0, p = 0; const ok = (c, m) => { if (c) p++; else { f++; console.log('FALHA:', m); } };
// datas
ok(JSON.stringify(F.dates('Emitido em 05/03/2024')) === '["2024-03-05"]', 'data dd/mm/aaaa');
ok(JSON.stringify(F.dates('12-03-24 e 1.2.2025')) === '["2024-03-12","2025-02-01"]', 'traço, ponto, ano de 2 dígitos');
ok(F.dates('31/02/2024 e 00/01/2024 e 15/13/2024').length === 0, 'datas impossíveis são ignoradas');
ok(JSON.stringify(F.dates('29/02/2024 e 29/02/2023')) === '["2024-02-29"]', 'bissexto');
ok(JSON.stringify(F.dates('1 de março de 2023, 15 de Dezembro de 2022')) === '["2023-03-01","2022-12-15"]', 'data por extenso, na ordem do texto');
ok(F.dates('12/03/1850 e 01/01/2500').length === 0, 'anos fora de 1990-2100');
ok(F.dates('chave 3523012345 123456789012').length === 0, 'números longos não viram data');
ok(F.dates('05/03/2024 05/03/2024').length === 1, 'sem repetição');
ok(F.mainDate('Vencimento 10/04/2024\nData de emissão: 05/03/2024') === '2024-03-05', 'data principal = emissão');
ok(F.mainDate('Vencimento 10/04/2024') === '2024-04-10' && F.mainDate('sem data') === '', 'data principal: primeira ou vazia');
// valores
ok(F.parseMoney('1.234,56') === 1234.56 && F.parseMoney('R$ 12,00') === 12 && F.parseMoney('0,99') === 0.99, 'parse de valores');
ok(F.parseMoney('1234.56') === null && F.parseMoney('12,5') === null && F.parseMoney('abc') === null, 'valores inválidos');
ok(F.total('Item 1  10,00\nTOTAL R$ 1.234,56') === 1234.56, 'total na mesma linha');
ok(F.total('VALOR TOTAL\nR$ 99,90') === 99.9, 'total na linha seguinte');
ok(F.total('Subtotal 10,00\nDesconto 2,00') === null, 'subtotal sozinho não é total');
ok(F.total('Subtotal 10,00\nTotal 12,50\nTroco 7,50') === 12.5, 'usa a linha de total, não o troco');
ok(F.total('Total 10,00\nTotal geral 25,00') === 25, 'último total prevalece');
ok(F.total('Sem valores aqui') === null && F.total('') === null && F.total(undefined) === null, 'sem total');
ok(F.total('Total de itens: 3') === null, 'palavra total sem valor em reais');
// extração completa
const doc = { ocrText: 'Empresa Exemplo\nCNPJ: 11.222.333/0001-81\nCliente CPF 529.982.247-25\nPlaca BRA2E19\nEmissão: 05/03/2024\nTOTAL R$ 1.234,56', nfe: { key: '35230112345678000195550010000012341000012345' } };
const r = F.extract(doc);
ok(r.cnpj[0] === '11222333000181' && r.cpf[0] === '52998224725' && r.placa[0] === 'BRA2E19', 'identificadores: ' + JSON.stringify(r));
ok(r.data === '2024-03-05' && r.total === 1234.56 && r.chaveNfe.length === 44, 'data, total e chave');
const inv = F.extract({ ocrText: 'CNPJ 11.222.333/0001-80 CPF 529.982.247-26' });
ok(!inv.cnpj.length && !inv.cpf.length, 'dígito verificador errado não entra');
ok(F.extract({}).cnpj.length === 0 && F.extract(undefined).total === null, 'documento sem texto');
// linha CSV e protegido
const row = F.row(Object.assign({ name: 'NF 1', folder: 'Compras', tags: ['a', 'b'], createdAt: Date.UTC(2024, 2, 5), pageCount: 2 }, doc));
ok(row.length === F.COLUMNS.length, 'uma célula por coluna');
ok(row[7] === '11.222.333/0001-81' && row[8] === '529.982.247-25' && row[10] === '1234,56' && row[3] === '2024-03-05' && row[2] === 'a, b', 'formatação das células');
const prot = F.row(Object.assign({ name: 'Cofre', pageCount: 1 }, doc), { protegido: true });
ok(prot.slice(5).every((c) => c === ''), 'documento protegido sai sem campos extraídos');
// CSV
ok(F.cell('=1+1') === "'=1+1" && F.cell('@cmd') === "'@cmd" && F.cell('+55 11') === "'+55 11" && F.cell('-x') === "'-x", 'neutraliza fórmulas');
ok(F.cell('-12,5') === '-12,5' && F.cell('-3') === '-3', 'números negativos simples ficam como estão');
ok(F.cell('a;b') === '"a;b"' && F.cell('diz "oi"') === '"diz ""oi"""' && F.cell('l1\nl2') === '"l1\nl2"', 'escape de ; aspas e quebra de linha');
const csv = F.toCsv([['A;B', '', '', '', '', '', '', '', '', '', '', '']]);
ok(csv.charCodeAt(0) === 0xFEFF && csv.endsWith('\r\n') && csv.split('\r\n')[0].split(';').length === F.COLUMNS.length, 'BOM, CRLF e cabeçalho');
ok(csv.split('\r\n')[1].startsWith('"A;B";'), 'linha de dados');
console.log(`Testes de campos/CSV: ${p} aprovados, ${f} falhas`); process.exit(f ? 1 : 0);
