const fs = require('fs');
const V = require('./version.js');
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }

const sw = fs.readFileSync(__dirname + '/sw.js', 'utf-8');
const swVersion = (sw.match(/const VERSION = '([\d.]+)';/) || [])[1];
ok(swVersion === V.version, `sw.js (${swVersion}) e version.js (${V.version}) têm a mesma versão`);
ok(V.changelog[0].version === V.version, 'histórico começa na versão atual');
ok(/^\d+\.\d+\.\d+$/.test(V.version), 'versão no formato X.Y.Z');
ok(/^\d{4}-\d{2}-\d{2}$/.test(V.build), 'data de build no formato AAAA-MM-DD');
ok(V.changelog.every((e) => e.items.length > 0), 'toda versão do histórico tem itens');
ok(sw.includes("'azure-scanner-app-' + VERSION"), 'cache do service worker é versionado');
ok(!/\.\.\/|vendor\/|icons\//.test(sw), 'service worker sem caminhos com subpastas');

console.log(`Testes de versão: ${passes} aprovados, ${fails} falhas`);
process.exit(fails ? 1 : 0);
