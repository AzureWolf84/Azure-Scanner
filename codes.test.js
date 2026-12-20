const Codes = require('./codes.js');
let f = 0, p = 0; const ok = (c, m) => { if (c) p++; else { f++; console.log('FALHA:', m); } };
const OK = '35241112345678000195550010000123451123456785';
// exemplo do manual de integração da NF-e (chave de 44 dígitos com DV 3)
ok(Codes.parseNfeKey('35080599999090910270550010000000015180051273') !== null, 'chave do manual da NF-e valida');
const k = Codes.parseNfeKey(OK);
ok(k && k.uf === 'SP' && k.year === 2024 && k.month === 11 && k.cnpj === '12345678000195' && k.model === '55' && k.kind === 'NF-e' && k.serie === 1 && k.number === 12345, 'campos da chave: ' + JSON.stringify(k));
ok(Codes.parseNfeKey(OK.slice(0, 43) + '4') === null, 'DV errado é recusado');
ok(Codes.parseNfeKey(OK.slice(0, 10) + '9' + OK.slice(11)) === null, 'um dígito alterado é recusado');
ok(Codes.parseNfeKey(OK.slice(0, 43)) === null && Codes.parseNfeKey('') === null && Codes.parseNfeKey(null) === null, 'tamanho errado/vazio');
ok(Codes.parseNfeKey('99' + OK.slice(2, 43) + Codes.nfeCheckDigit('99' + OK.slice(2, 43))) === null, 'UF inexistente é recusada');
ok(Codes.parseNfeKey('3524' + '13' + OK.slice(6, 43) + Codes.nfeCheckDigit('352413' + OK.slice(6, 43))) === null, 'mês 13 é recusado');
ok(Codes.nfeCheckDigit('0'.repeat(43)) === 0, 'resto < 2 vira 0');
// formatos de entrada
const spaced = Codes.formatNfeKey(OK);
ok(spaced === '3524 1112 3456 7800 0195 5500 1000 0123 4511 2345 6785', 'formatação em grupos de 4: ' + spaced);
ok(Codes.findNfeKey('CHAVE DE ACESSO\n' + spaced + '\nProtocolo').key === OK, 'acha chave com espaços no texto do OCR');
ok(Codes.findNfeKey('http://www.fazenda.sp.gov.br/nfce/qrcode?p=' + OK + '|2|1|1|ABCDEF').key === OK, 'acha chave na URL do QR da NFC-e');
ok(Codes.findNfeKey('x' + '7'.repeat(5) + OK + '9999').key === OK, 'acha chave dentro de uma sequência maior de dígitos');
ok(Codes.findNfeKey('Total 1234,56 CNPJ 12.345.678/0001-95') === null, 'números comuns não viram chave');
ok(Codes.findNfeKey('1'.repeat(44)) === null, '44 dígitos inválidos não viram chave');
ok(Codes.formatCnpj('12345678000195') === '12.345.678/0001-95', 'formata CNPJ');
// resumo
let s = Codes.summarize([{ format: 'code_128', text: OK }, { format: 'code_128', text: OK }, { format: 'qr_code', text: 'https://x.y/z' }], '');
ok(s.codes.length === 2 && s.nfe.key === OK && s.nfe.fromOcr === false, 'resumo remove duplicata e acha a chave nos códigos');
s = Codes.summarize([], 'texto ' + spaced);
ok(s.nfe.key === OK && s.nfe.fromOcr === true && s.codes.length === 0, 'sem código lido, usa o OCR e marca a origem');
s = Codes.summarize([{ format: 'x', text: 'a'.repeat(5000) }], '');
ok(s.codes[0].text.length === Codes.MAX_TEXT, 'texto longo é cortado');
s = Codes.summarize(Array.from({ length: 20 }, (_, i) => ({ format: 'qr_code', text: 'c' + i })), '');
ok(s.codes.length === Codes.MAX_CODES, 'limita a quantidade guardada');
ok(Codes.summarize(null, null).nfe === null, 'entradas nulas');
const st = Codes.searchText({ nfe: { key: OK }, codes: [{ text: 'ABC' }] });
ok(st.includes(OK) && st.includes('3524 1112') && st.includes('abc'), 'texto de busca inclui chave, grupos e códigos');
console.log(`Testes dos códigos: ${p} aprovados, ${f} falhas`); process.exit(f ? 1 : 0);
