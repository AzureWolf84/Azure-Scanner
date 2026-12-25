// Testes do intercâmbio com o Prosperity (Fields.toProsperity e auxiliares).
const Fields = require('./fields.js');
let f = 0, p = 0; const ok = (c, m) => { if (c) p++; else { f++; console.log('FALHA:', m); } };
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// id estável
const a = Fields.stableUuid('azure-scanner:doc1:2027-01-15');
ok(UUID.test(a), 'id tem formato de UUID: ' + a);
ok(a === Fields.stableUuid('azure-scanner:doc1:2027-01-15'), 'mesmo documento+data = mesmo id');
ok(a !== Fields.stableUuid('azure-scanner:doc1:2027-01-16'), 'data diferente = id diferente');
ok(a !== Fields.stableUuid('azure-scanner:doc2:2027-01-15'), 'documento diferente = id diferente');
ok(a[14] === '4' && '89ab'.includes(a[19]), 'bits de versão/variante de UUID v4');
const ids = new Set(); for (let i = 0; i < 20000; i++) ids.add(Fields.stableUuid('azure-scanner:d' + i + ':2027-01-01'));
ok(ids.size === 20000, 'sem colisão em 20 mil ids');

// datas e valores digitados
ok(Fields.parseDateBr('15/01/2027') === '2027-01-15', 'data completa');
ok(Fields.parseDateBr('5-1-27') === '2027-01-05', 'dois dígitos de ano e separador traço');
ok(Fields.parseDateBr('29/02/2028') === '2028-02-29', 'bissexto válido');
ok(Fields.parseDateBr('29/02/2027') === '' && Fields.parseDateBr('31/04/2027') === '' && Fields.parseDateBr('abc') === '', 'inexistente ou lixo = vazio');
ok(Fields.toCents('1.234,56') === 123456 && Fields.toCents('R$ 99,90') === 9990 && Fields.toCents('99') === 9900, 'valores em reais');
ok(Fields.toCents(12.1) === 1210 && Fields.toCents(0.07) === 7, 'número com arredondamento seguro');
ok(Fields.toCents('0,00') === null && Fields.toCents('-5,00') === null && Fields.toCents('') === null && Fields.toCents('1,2,3') === null, 'zero, negativo e lixo = null');

// arquivo
const now = new Date('2026-12-25T15:00:00Z');
const txt = Fields.toProsperity([
  { docId: 'doc1', name: '  Conta   de luz  ', dueOn: '2027-01-15', cents: 12345 },
  { docId: 'doc2', name: 'x'.repeat(200), dueOn: '2027-02-10', cents: 100, note: 'y'.repeat(500) }
], { now });
const j = JSON.parse(txt);
ok(j.app === 'prosperity' && j.format === 3 && Array.isArray(j.bills) && j.bills.length === 2, 'cabeçalho do backup');
ok(j.exported_at === '2026-12-25T15:00:00.000Z' && j.default_group === null && j.groups.length === 0 && j.receipts.length === 0, 'campos fixos');
ok(j.bills[0].name === 'Conta de luz', 'nome normalizado');
ok(j.bills[1].name.length === 80 && j.bills[1].note.length === 300, 'limites de 80 e 300 caracteres do Prosperity');
ok(j.bills.every((b) => b.amount_estimated === true && b.category === null && !('group_id' in b) && !('paid_on' in b)), 'valor estimado, sem grupo, sem pagamento');
ok(j.bills[0].id === Fields.stableUuid('azure-scanner:doc1:2027-01-15'), 'id estável no arquivo');
ok(!/pdf|ocr|data:|base64/i.test(txt.replace('Criada pelo Azure Scanner', '')), 'sem arquivo nem texto reconhecido no JSON');

// compatibilidade com o leitor real do Prosperity (se o repositório estiver clonado ao lado) e com uma cópia das regras dele
const rules = (text) => { // cópia das regras de B.parseBackup (bills.js, Prosperity 2.0)
  const j2 = JSON.parse(text);
  if (j2.app !== 'prosperity' || ![2, 3].includes(j2.format) || !Array.isArray(j2.bills)) return null;
  const valid = (iso) => /^\d{4}-\d{2}-\d{2}$/.test(iso || '') && !isNaN(Date.parse(iso + 'T00:00:00Z')) && new Date(Date.parse(iso + 'T00:00:00Z')).toISOString().slice(0, 10) === iso;
  return j2.bills.filter((r) => r && UUID.test(r.id) && typeof r.name === 'string' && r.name && Number.isSafeInteger(r.amount_cents) && r.amount_cents > 0 && valid(r.due_on) && (!r.paid_on === !r.paid_cents));
};
ok(rules(txt) && rules(txt).length === 2, 'passa nas regras de validação do Prosperity (cópia)');
const real = process.env.PROSPERITY_DIR;
if (real) {
  import(require('path').join(real, 'bills.js')).then((B) => {
    const r = B.parseBackup(txt);
    ok(!r.error && r.rows.length === 2 && r.bad === 0, 'parseBackup REAL do Prosperity aceita o arquivo: ' + JSON.stringify(r.error || r.bad));
    done();
  }).catch((e) => { ok(false, 'falha ao carregar bills.js real: ' + e.message); done(); });
} else done();
function done() { console.log(`Testes do intercâmbio com o Prosperity: ${p} aprovados, ${f} falhas`); process.exit(f ? 1 : 0); }
