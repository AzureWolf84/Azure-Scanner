const Pii = require('./pii.js');
let f = 0, p = 0; const ok = (c, m) => { if (c) p++; else { f++; console.log('FALHA:', m); } };
const W = (text, x0, y0, x1, y1) => ({ text, x0, y0, x1, y1 });
const row = (arr, y, h) => { let x = 10; return arr.map((t) => { const w = W(t, x, y, x + t.length * 12, y + (h || 20)); x += t.length * 12 + 10; return w; }); };

// validadores (números gerados com cálculo independente)
ok(Pii.validCpf('529.982.247-25') && Pii.validCpf('52998224725') && Pii.validCpf('111.444.777-35'), 'CPFs válidos');
ok(!Pii.validCpf('529.982.247-26') && !Pii.validCpf('111.111.111-11') && !Pii.validCpf('123') && !Pii.validCpf('529.982.247-52'), 'CPFs inválidos');
ok(Pii.validCnpj('11.222.333/0001-81') && Pii.validCnpj('11222333000181') && Pii.validCnpj('11.222.222/0001-75'), 'CNPJs válidos');
ok(!Pii.validCnpj('11.222.333/0001-80') && !Pii.validCnpj('00.000.000/0000-00') && !Pii.validCnpj('11.222.333/0001'), 'CNPJs inválidos');
ok(Pii.plateKind('ABC-1234') === 'antiga' && Pii.plateKind('ABC1234') === 'antiga' && Pii.plateKind('BRA2E19') === 'mercosul' && Pii.plateKind('BRA-2E19') === 'mercosul', 'placas');
ok(Pii.plateKind('abc1234') === null && Pii.plateKind('AB12345') === null && Pii.plateKind('ABCD123') === null, 'não-placas');

// detecção em palavras
let words = row(['CPF:', '529.982.247-25'], 100);
let r = Pii.find(words);
ok(r.length === 1 && r[0].type === 'cpf' && r[0].text === '529.982.247-25' && r[0].boxes.length === 1, 'CPF em uma palavra');
ok(r[0].boxes[0].x0 === words[1].x0 && r[0].boxes[0].x1 === words[1].x1, 'tarja cobre exatamente a palavra');

words = row(['CPF:529.982.247-25'], 100);
r = Pii.find(words);
ok(r.length === 1 && r[0].boxes[0].x0 > words[0].x0 && r[0].boxes[0].x1 === words[0].x1, 'rótulo colado: tarja proporcional só no número');

words = row(['529.982.247', '-25'], 100);
r = Pii.find(words);
ok(r.length === 1 && r[0].boxes.length === 2 && r[0].wordIdx.join() === '0,1', 'CPF dividido em duas palavras');

words = row(['529', '982', '247', '25'], 100);
r = Pii.find(words);
ok(r.length === 1 && r[0].boxes.length === 4, 'CPF só com espaços (sem pontuação)');

words = row(['CNPJ', '11.222.333/0001-81'], 100);
r = Pii.find(words);
ok(r.length === 1 && r[0].type === 'cnpj', 'CNPJ');
ok(Pii.find(row(['11222333000181'], 100))[0].type === 'cnpj', 'CNPJ sem pontuação');
ok(Pii.find(row(['11.222.333', '/0001-81'], 100)).length === 1, 'CNPJ dividido');
ok(Pii.find(row(['11.222.333/0001-80'], 100)).length === 0, 'CNPJ com dígito errado é ignorado');
ok(Pii.find(row(['529.982.247-26'], 100)).length === 0, 'CPF com dígito errado é ignorado');

// CNPJ não vira CPF (os 11 primeiros dígitos de um CNPJ válido podem formar CPF válido por acaso: prioridade ao CNPJ)
r = Pii.find(row(['11.222.333/0001-81'], 100));
ok(r.length === 1 && r[0].type === 'cnpj', 'CNPJ tem prioridade e não gera CPF dentro');

// chave de NF-e (44 dígitos) não gera falso positivo
const key = '35230112345678000195550010000012341000012345';
ok(Pii.find(row([key], 100)).length === 0, 'chave NF-e inteira não é CPF/CNPJ');
ok(Pii.find(row(key.match(/\d{4}/g), 100)).length === 0, 'chave NF-e em grupos de 4 não é CPF/CNPJ');

// placas
r = Pii.find(row(['PLACA', 'ABC-1234', 'e', 'BRA2E19'], 100));
ok(r.length === 2 && r.every((x) => x.type === 'placa'), 'duas placas');
ok(Pii.find(row(['abc1234'], 100)).length === 0, 'minúsculas não são placa');
ok(Pii.find(row(['ABC12345'], 100)).length === 0, 'excesso de dígitos não é placa');

// linhas diferentes não se juntam
words = [...row(['529.982'], 100), ...row(['247-25'], 300)];
ok(Pii.find(words).length === 0, 'palavras de linhas diferentes não formam um número');
ok(Pii.groupLines([...row(['a', 'b'], 100), ...row(['c'], 300)]).length === 2, 'agrupa em duas linhas');

// vários na mesma linha, ordem
r = Pii.find(row(['529.982.247-25', '11.222.333/0001-81'], 100));
ok(r.length === 2 && r[0].type === 'cnpj' && r[1].type === 'cpf', 'dois itens na linha (por prioridade de tipo)');

// tarjas e texto sobrevivente
words = row(['Nome:', 'Maria', 'CPF:', '529.982.247-25', 'fim'], 100);
r = Pii.find(words);
const boxes = Pii.boxesFor(r, 3, 1000, 1000);
ok(boxes.length === 1 && boxes[0].x0 === Math.floor(words[3].x0 - 3) && boxes[0].y0 === 97 && boxes[0].y1 === 123, 'tarja com folga');
const live = Pii.surviving(words, boxes);
ok(live.map((w) => w.text).join(' ') === 'Nome: Maria CPF: fim', 'palavras sobreviventes');
ok(!Pii.wordsToText(live).includes('529'), 'texto sem o dado');
const near = [W('vizinho', boxes[0].x1 - 1, 100, boxes[0].x1 + 40, 120)];
ok(Pii.surviving(near, boxes).length === 0, 'palavra que encosta na tarja também sai do texto (conservador)');
ok(Pii.boxesFor(r, 50, 100, 100)[0].x1 <= 100 && Pii.boxesFor(r, 50, 100, 100)[0].x0 >= 0, 'tarja limitada à imagem');
ok(Pii.wordsToText([...row(['a', 'b'], 100), ...row(['c'], 300)]) === 'a b\nc', 'texto por linhas');
ok(Pii.maskForDisplay('529.982.247-25') === '•••.•••.•••-25' && Pii.maskForDisplay('ABC-1234') === '•••-••34', 'máscara de exibição');
ok(Pii.find([]).length === 0 && Pii.find(undefined).length === 0, 'sem palavras');
console.log(`Testes de dados pessoais: ${p} aprovados, ${f} falhas`); process.exit(f ? 1 : 0);
