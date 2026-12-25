// Testes de boleto.js. O oráculo abaixo é escrito de outro jeito (strings, sem reaproveitar as funções do módulo)
// para que um erro de regra não passe nos dois lados.
const Boleto = require('./boleto.js');
let f = 0, p = 0; const ok = (c, m) => { if (c) p++; else { f++; console.log('FALHA:', m); } };

// --- exemplos do manual FEBRABAN (módulo 10 -> 3, módulo 11 -> 0 para 01230067896)
ok(Boleto.mod10('01230067896') === 3, 'mod10 do manual');
ok(Boleto.mod11Arr('01230067896') === 0, 'mod11 do manual');

// --- oráculo independente
const m10 = (s) => { let t = 0; [...s].reverse().forEach((ch, i) => { let v = +ch * (i % 2 === 0 ? 2 : 1); t += String(v).split('').reduce((a, b) => a + +b, 0); }); return t % 10 === 0 ? 0 : 10 - (t % 10); };
const m11b = (s) => { let t = 0; [...s].reverse().forEach((ch, i) => { t += +ch * (2 + (i % 8)); }); const r = t % 11, d = 11 - r; return (r === 0 || r === 1 || d === 10) ? 1 : d; };
const m11a = (s) => { let t = 0; [...s].reverse().forEach((ch, i) => { t += +ch * (2 + (i % 8)); }); const r = t % 11; return r === 0 || r === 1 ? 0 : r === 10 ? 1 : 11 - r; };
const days = (iso) => Math.round((Date.parse(iso + 'T00:00:00Z') - Date.UTC(1997, 9, 7)) / 86400000);
const factorFor = (iso) => { let d = days(iso); while (d > 9999) d -= 9000; return d; };
function bankLine(bank, factor, cents, livre) {
  const pre = bank + '9', body = String(factor).padStart(4, '0') + String(cents).padStart(10, '0') + livre;
  const dv = m11b(pre + body), bc = pre + dv + body;
  const c1 = bc.slice(0, 4) + bc.slice(19, 24), c2 = bc.slice(24, 34), c3 = bc.slice(34, 44);
  return { bc, line: c1 + m10(c1) + c2 + m10(c2) + c3 + m10(c3) + dv + bc.slice(5, 19) };
}
function arrBar(seg, idv, cents, company, livre) {
  const rest = String(cents).padStart(11, '0') + company + livre, f = idv === '6' || idv === '7' ? m10 : m11a;
  const dv = f('8' + seg + idv + rest);
  return '8' + seg + idv + dv + rest;
}
const arrLine = (bc) => { const f = bc[2] === '6' || bc[2] === '7' ? m10 : m11a; let l = ''; for (let i = 0; i < 4; i++) { const b = bc.slice(i * 11, i * 11 + 11); l += b + f(b); } return l; };

// --- bancário: vetores públicos (Itaú) e gerados
const REF = '2025-03-01';
let r = Boleto.parse('34191.09008 72564.898723 32408.290008 1 10010000082831', REF);
ok(r && r.kind === 'bancario' && r.cents === 82831 && r.dueOn === '2025-02-23' && r.bank === '341', 'Itaú: valor 828,31 e vencimento 23/02/2025 (fator 1001, após o reinício)');
ok(Boleto.parse('34191090087256489872332408290008110010000082831', REF).cents === 82831, 'mesma linha sem pontuação');
ok(Boleto.parse('34191.09008 72564.898723 32408.290008 1 10010000082832', REF) === null, 'valor adulterado reprova (DV geral)');
ok(Boleto.parse('34191.09009 72564.898723 32408.290008 1 10010000082831', REF) === null, 'campo 1 adulterado reprova (DV do campo)');
ok(Boleto.parse('34191.09008 72564.898724 32408.290008 1 10010000082831', REF) === null, 'campo 2 adulterado reprova');
ok(Boleto.parse('34191.09008 72564.898723 32408.290009 1 10010000082831', REF) === null, 'campo 3 adulterado reprova');
ok(Boleto.dueFromFactor(9999, '2025-02-21') === '2025-02-21', 'fator 9999 = 21/02/2025');
ok(Boleto.dueFromFactor(1000, '2025-03-01') === '2025-02-22', 'fator 1000 = 22/02/2025 (reinício)');
ok(Boleto.dueFromFactor(1001, '2025-03-01') === '2025-02-23', 'fator 1001 = 23/02/2025');
ok(Boleto.dueFromFactor(factorFor('2010-10-01'), '2010-12-01') === '2010-10-01', 'boleto antigo (primeiro ciclo)');
ok(Boleto.dueFromFactor(0) === null && Boleto.dueFromFactor(999) === null && Boleto.dueFromFactor('x') === null, 'fator 0 ou inválido = sem vencimento');
ok(Boleto.dueFromFactor(factorFor('2050-07-01'), '2050-06-01') === '2050-07-01', 'ciclo seguinte é escolhido pela data de referência');

let mism = 0, n = 0;
const banks = ['001', '033', '104', '237', '341', '260', '077', '748'];
for (const ref of ['2026-12-25', '2030-06-15', '2037-01-01']) {
  for (let off = -200; off <= 300; off += 7) {
    const t = Date.parse(ref + 'T00:00:00Z') + off * 86400000, iso = new Date(t).toISOString().slice(0, 10);
    const cents = (off + 300) * 137 % 99999999 + 1, bank = banks[(off + 300) % banks.length];
    const v = bankLine(bank, factorFor(iso), cents, String(Math.abs(off) * 7919).padStart(25, '1').slice(-25));
    for (const input of [v.line, v.bc]) {
      const q = Boleto.parse(input, ref); n++;
      if (!q || q.dueOn !== iso || q.cents !== cents || q.bank !== bank || q.barcode !== v.bc) { mism++; if (mism < 4) console.log('divergência', ref, iso, input, q); }
    }
  }
}
ok(mism === 0 && n > 100, `${n} boletos gerados (3 épocas, linha e barras) conferem com o oráculo`);

const z = bankLine('341', 0, 0, '1'.repeat(25));
r = Boleto.parse(z.line, REF);
ok(r && r.cents === null && r.dueOn === null, 'fator 0 e valor 0 = sem vencimento, valor em aberto');
// qualquer troca de um dígito na linha deve reprovar (47 posições x 9 trocas)
const base = bankLine('237', factorFor('2026-12-30'), 45090, '3'.repeat(25)).line; let leaks = 0;
for (let i = 0; i < 47; i++) for (let d = 0; d < 10; d++) { if (base[i] == d) continue; const t = base.slice(0, i) + d + base.slice(i + 1); if (Boleto.parse(t, '2026-12-25')) leaks++; }
ok(leaks === 0, 'troca de 1 dígito nunca passa (' + leaks + ' escapes em 423)');

// --- arrecadação
const lineKnown = '866255555553555566667773777777777775777777777775';
r = Boleto.parse(lineKnown, REF);
ok(r && r.kind === 'arrecadacao' && r.barcode === '86625555555555566667777777777777777777777777', 'vetor da crate boleto-utils (48 -> 44 dígitos)');
ok(Boleto.parse('86625555555555566667777777777777777777777777', REF).kind === 'arrecadacao', 'mesmo código em 44 dígitos');
for (const [seg, idv] of [['1', '6'], ['2', '8'], ['3', '6'], ['3', '8'], ['4', '8'], ['5', '6'], ['7', '8'], ['6', '7'], ['2', '9']]) {
  for (const cents of [1, 9990, 123456, 99999999999]) {
    const bc = arrBar(seg, idv, cents, '0123', '9'.repeat(25)), q = Boleto.parse(arrLine(bc), REF), q2 = Boleto.parse(bc, REF);
    const real = idv === '6' || idv === '8';
    ok(q && q2 && q.barcode === bc && q.cents === (real ? cents : null) && q.segment === +seg, `arrecadação seg ${seg} id ${idv} valor ${cents}`);
  }
}
let aleak = 0; const ab = arrLine(arrBar('3', '8', 15750, '0456', '1'.repeat(25)));
for (let i = 0; i < 48; i++) for (let d = 0; d < 10; d++) { if (ab[i] == d) continue; const t = ab.slice(0, i) + d + ab.slice(i + 1); const q = Boleto.parse(t, REF); if (q && q.barcode !== Boleto.parse(ab, REF).barcode) aleak++; }
ok(aleak === 0, 'arrecadação: troca de dígito não gera outro código válido (' + aleak + ')');
// vencimento no campo livre (AAAAMMDD)
const bcDue = arrBar('2', '8', 8850, '0777', '20270115' + '1'.repeat(17));
r = Boleto.parse(arrLine(bcDue), '2026-12-25');
ok(r.dueOn === '2027-01-15' && r.dueSource === 'campoLivre', 'vencimento AAAAMMDD no início do campo livre');
r = Boleto.parse(arrLine(arrBar('2', '8', 8850, '0777', '99991399' + '1'.repeat(17))), '2026-12-25');
ok(r.dueOn === null, 'campo livre sem data plausível = sem vencimento');
ok(Boleto.parse('8'.repeat(48)) === null && Boleto.parse('0'.repeat(47)) === null && Boleto.parse('123') === null && Boleto.parse('') === null && Boleto.parse(null) === null, 'lixo = null');

// --- findInText (OCR)
const mk = bankLine('104', factorFor('2027-01-10'), 25000, '7'.repeat(25)).line;
const spaced = `${mk.slice(0, 5)}.${mk.slice(5, 10)} ${mk.slice(10, 15)}.${mk.slice(15, 21)} ${mk.slice(21, 26)}.${mk.slice(26, 32)} ${mk[32]} ${mk.slice(33)}`;
r = Boleto.findInText(`Pagador: João\nVencimento 10/01/2027\nLinha digitável ${spaced}\nAutenticação mecânica`, '2026-12-25');
ok(r && r.cents === 25000 && r.dueOn === '2027-01-10', 'acha a linha digitável no meio do texto do OCR');
ok(Boleto.findInText('CNPJ 12.345.678/0001-95  Fatura 000123456789 total 150,00', REF) === null, 'texto sem boleto = null');
const nf = '35200812345678000195550010000001231000001230';
ok(Boleto.findInText('Chave de acesso ' + nf, REF) === null, 'chave de NF-e (44 dígitos soltos) não é boleto');
const ocrErr = spaced.replace(/^(.{20})./, (m, a) => a + (m.slice(-1) === '1' ? '2' : '1'));
ok(Boleto.findInText('x ' + ocrErr, '2026-12-25') === null, 'leitura com 1 dígito errado do OCR é descartada');
r = Boleto.findInText('Código ' + arrLine(bcDue).replace(/(\d{12})(?=\d)/g, '$1 '), '2026-12-25');
ok(r && r.kind === 'arrecadacao' && r.cents === 8850, 'arrecadação com blocos separados por espaço');

// --- best(): prioridade e NF-e
const doc = { codes: [{ format: 'itf', text: mk }], ocrText: '' };
ok(Boleto.best(doc, { ref: '2026-12-25' }).source === 'codigo', 'melhor leitura vem do código lido');
ok(Boleto.best({ codes: [], ocrText: 'a ' + spaced }, { ref: '2026-12-25' }).source === 'texto', 'ou do texto');
ok(Boleto.best({ codes: [{ format: 'itf', text: nf }], ocrText: '' }, { isNfeKey: (d) => d === nf }) === null, 'chave de NF-e nunca vira boleto');
ok(Boleto.best({}, {}) === null && Boleto.best(null, {}) === null, 'documento vazio');

// --- Pix (BR Code)
const tl = (id, v) => id + String(v.length).padStart(2, '0') + v;
function pix({ amount, name = 'FULANO DE TAL', city = 'SANTOS', key = 'fulano@exemplo.com', txid = '***', url }) {
  const acct = tl('00', 'br.gov.bcb.pix') + (url ? tl('25', url) : tl('01', key));
  let s = tl('00', '01') + tl('01', url ? '12' : '11') + tl('26', acct) + tl('52', '0000') + tl('53', '986') + (amount ? tl('54', amount) : '') + tl('58', 'BR') + tl('59', name) + tl('60', city) + tl('62', tl('05', txid)) + '6304';
  return s + Boleto.crc16(s);
}
ok(Boleto.crc16('123456789') === '29B1', 'CRC16-CCITT-FALSE: vetor padrão "123456789" = 29B1');
const px = pix({ amount: '123.45', txid: 'ABC123' });
r = Boleto.parsePix(px);
ok(r && r.cents === 12345 && r.name === 'FULANO DE TAL' && r.city === 'SANTOS' && r.key === 'fulano@exemplo.com' && r.txid === 'ABC123' && !r.dynamic, 'Pix estático com valor');
ok(Boleto.parsePix(pix({})).cents === null, 'Pix sem valor = valor em aberto');
ok(Boleto.parsePix(pix({ amount: '10.5' })).cents === 1050 && Boleto.parsePix(pix({ amount: '0.07' })).cents === 7 && Boleto.parsePix(pix({ amount: '1234.56' })).cents === 123456, 'Pix valores 10.5, 0.07, 1234.56 sem erro de ponto flutuante');
ok(Boleto.parsePix(pix({ url: 'pix.exemplo.com/qr/v2/abc', amount: '50.00' })).dynamic === true, 'Pix dinâmico (URL)');
ok(Boleto.parsePix(px.replace('123.45', '923.45')) === null, 'valor adulterado reprova pelo CRC');
ok(Boleto.parsePix(px.slice(0, -1) + (px.slice(-1) === '0' ? '1' : '0')) === null, 'CRC errado reprova');
ok(Boleto.parsePix(px.toLowerCase()) === null && Boleto.parsePix('hello') === null && Boleto.parsePix('') === null && Boleto.parsePix(null) === null, 'lixo = null');
ok(Boleto.parsePix('  ' + px + '\n').cents === 12345, 'espaços em volta tolerados');
doc.codes = [{ format: 'qr_code', text: px }];
ok(Boleto.best(doc, {}).kind === 'pix' && Boleto.best(doc, {}).source === 'pix', 'best() reconhece QR Pix');

console.log(`boleto.test.js: ok=${p} fail=${f}`);
if (f) process.exit(1);
