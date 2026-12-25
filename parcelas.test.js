// Parcelas e carnê: Fields.parseInstallment e séries "installment" em Fields.toProsperity.
const Fields = require('./fields.js');
let f = 0, p = 0; const ok = (c, m) => { if (c) p++; else { f++; console.log('FALHA:', m); } };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

ok(eq(Fields.parseInstallment('Parcela 3/12'), { no: 3, total: 12 }), 'Parcela 3/12');
ok(eq(Fields.parseInstallment('PARCELA: 03 de 12'), { no: 3, total: 12 }), 'Parcela: 03 de 12');
ok(eq(Fields.parseInstallment('Prestação nº 7/24 vence'), { no: 7, total: 24 }), 'Prestação nº 7/24');
ok(eq(Fields.parseInstallment('Parc. 10-10'), { no: 10, total: 10 }), 'última parcela (10/10) com traço');
ok(Fields.parseInstallment('Parcela 03/12/2026') === null, 'data não é parcela');
ok(Fields.parseInstallment('Parcela 03/12.2026') === null, 'data com ponto não é parcela');
ok(Fields.parseInstallment('Parcela 1/1') === null && Fields.parseInstallment('Parcela 0/12') === null && Fields.parseInstallment('Parcela 13/12') === null && Fields.parseInstallment('Parcela 5/999') === null, 'limites');
ok(Fields.parseInstallment('Vencimento 03/12') === null && Fields.parseInstallment('') === null && Fields.parseInstallment(null) === null, 'sem palavra-chave = null');

const now = new Date('2026-12-25T15:00:00Z');
const one = JSON.parse(Fields.toProsperity([{ docId: 'd1', name: 'Geladeira', dueOn: '2027-01-31', cents: 25000, series: { key: 'd1', no: 3, total: 6, expand: true } }], { now }));
ok(one.bills.length === 4, 'parcelas 3..6 = 4 linhas');
ok(eq(one.bills.map((b) => b.installment_no), [3, 4, 5, 6]) && one.bills.every((b) => b.installment_total === 6 && b.series_kind === 'installment' && b.series_day === 31), 'numeração e campos da série');
ok(eq(one.bills.map((b) => b.due_on), ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']), 'dia 31 ajustado ao fim de cada mês');
ok(eq(one.bills.map((b) => b.ref_month), ['2027-01', '2027-02', '2027-03', '2027-04']), 'ref_month');
ok(new Set(one.bills.map((b) => b.series_id)).size === 1 && new Set(one.bills.map((b) => b.id)).size === 4, 'mesma série, ids distintos');
ok(one.bills.every((b, i) => b.id === b.series_id.slice(0, -6) + b.ref_month.replace('-', '')), 'id = série + mês (regra instanceId do Prosperity)');
ok(one.bills.every((b) => b.amount_cents === 25000 && b.amount_estimated === true), 'valor repetido e marcado como estimado');
const again = JSON.parse(Fields.toProsperity([{ docId: 'd1', name: 'Geladeira', dueOn: '2027-01-31', cents: 25000, series: { key: 'd1', no: 3, total: 6, expand: true } }], { now }));
ok(eq(again.bills.map((b) => b.id), one.bills.map((b) => b.id)), 'reexportar gera os mesmos ids (sem duplicar)');
const virada = JSON.parse(Fields.toProsperity([{ docId: 'd2', name: 'x', dueOn: '2026-11-10', cents: 100, series: { key: 'd2', no: 1, total: 4, expand: true } }], { now }));
ok(eq(virada.bills.map((b) => b.due_on), ['2026-11-10', '2026-12-10', '2027-01-10', '2027-02-10']), 'virada de ano');
const solo = JSON.parse(Fields.toProsperity([{ docId: 'd3', name: 'x', dueOn: '2027-03-05', cents: 100, series: { key: 'd3', no: 2, total: 5 } }], { now }));
ok(solo.bills.length === 1 && solo.bills[0].installment_no === 2, 'sem expand: só a parcela lida');

// carnê em lote: 3 documentos, mesma chave
const carne = JSON.parse(Fields.toProsperity([
  { docId: 'a', name: 'Carnê 1/3', dueOn: '2027-01-10', cents: 5000, series: { key: 'carne-x', no: 1, total: 3, day: 10 } },
  { docId: 'b', name: 'Carnê 2/3', dueOn: '2027-02-12', cents: 5000, series: { key: 'carne-x', no: 2, total: 3, day: 10 } },
  { docId: 'c', name: 'Carnê 3/3', dueOn: '2027-03-10', cents: 5000, series: { key: 'carne-x', no: 3, total: 3, day: 10 } }], { now }));
ok(carne.bills.length === 3 && new Set(carne.bills.map((b) => b.series_id)).size === 1, 'carnê: 3 linhas, 1 série');
ok(carne.bills[1].due_on === '2027-02-12' && carne.bills[1].ref_month === '2027-02', 'carnê: respeita a data real de cada boleto (12/02), mês de referência certo');
let err = '';
try { Fields.toProsperity([{ docId: 'a', name: 'x', dueOn: '2027-01-10', cents: 1, series: { key: 'k', no: 1, total: 3 } }, { docId: 'b', name: 'x', dueOn: '2027-01-20', cents: 1, series: { key: 'k', no: 2, total: 3 } }], { now }); } catch (e) { err = e.message; }
ok(/mesmo mês/.test(err), 'duas parcelas no mesmo mês da mesma série = erro, não arquivo ambíguo');
err = ''; try { Fields.toProsperity([{ docId: 'a', name: 'x', dueOn: '2027-01-10', cents: 1, series: { key: 'k', no: 4, total: 3 } }]); } catch (e) { err = e.message; }
ok(/parcela inválida/.test(err), 'no > total = erro');
ok(!JSON.parse(Fields.toProsperity([{ docId: 'z', name: 'x', dueOn: '2027-01-10', cents: 1 }], { now })).bills[0].series_id, 'conta avulsa continua sem série');

function done() { console.log(`parcelas.test.js: ${p} aprovados, ${f} falhas`); process.exit(f ? 1 : 0); }
const real = process.env.PROSPERITY_DIR;
if (real) {
  import(require('path').join(real, 'bills.js')).then((B) => {
    for (const [nome, json, n] of [['série expandida', Fields.toProsperity([{ docId: 'd1', name: 'Geladeira', dueOn: '2027-01-31', cents: 25000, series: { key: 'd1', no: 3, total: 6, expand: true } }], { now }), 4],
      ['carnê em lote', JSON.stringify(carne), 3], ['virada de ano', JSON.stringify(virada), 4]]) {
      const r = B.parseBackup(json);
      ok(!r.error && r.rows.length === n && r.bad === 0, `parseBackup REAL aceita ${nome}: ` + JSON.stringify(r.error || r.bad));
      ok(r.rows.every((x) => x.series_kind === 'installment' && x.installment_no >= 1 && x.installment_no <= x.installment_total), `${nome}: campos de parcela preservados`);
    }
    done();
  }).catch((e) => { ok(false, 'falha ao carregar bills.js real: ' + e.message); done(); });
} else done();
