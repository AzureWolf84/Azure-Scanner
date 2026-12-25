// Testes da política de segurança de conteúdo (CSP) do index.html e do HTML único.
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const { spawnSync } = require('child_process');
let f = 0, p = 0; const ok = (c, m) => { if (c) p++; else { f++; console.log('FALHA:', m); } };
const parse = (html) => {
  const m = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/);
  if (!m) return null;
  const d = {};
  m[1].split(';').map((x) => x.trim()).filter(Boolean).forEach((x) => { const [k, ...v] = x.split(/\s+/); d[k] = v; });
  return d;
};
const html = fs.readFileSync('./index.html', 'utf8');
const d = parse(html);
ok(!!d, 'index.html declara a CSP');
if (d) {
  ok(!d['script-src'].includes("'unsafe-eval'") && !d['script-src'].includes("'unsafe-inline'"), 'script-src sem unsafe-eval/unsafe-inline');
  ok(d['script-src'].includes("'self'") && !d['script-src'].some((x) => x === '*' || x.startsWith('http')), 'script-src só da própria origem');
  ok(d['script-src'].includes("'wasm-unsafe-eval'"), 'WebAssembly liberado (OCR e LaTeX)');
  ok(d['object-src'][0] === "'none'" && d['base-uri'][0] === "'self'", 'object-src none e base-uri self');
  ok(d['default-src'][0] === "'self'", 'default-src self');
  // toda origem https citada no código precisa constar de connect-src
  const hosts = new Set();
  ['translate.js', 'ocr.js', 'latex.js', 'codes.js', 'app.js', 'core.js'].forEach((fn) => {
    (fs.readFileSync(fn, 'utf8').match(/https:\/\/[a-z0-9.-]+/gi) || []).forEach((u) => hosts.add(u.toLowerCase().replace('https://', '')));
  });
  const allowed = (h) => d['connect-src'].some((s) => {
    if (!s.startsWith('https://')) return false;
    const a = s.slice(8);
    return a.startsWith('*.') ? h.endsWith(a.slice(1)) : h === a;
  });
  const ignorar = new Set(['www.w3.org', 'github.com/AzureWolf84'.toLowerCase()]);
  hosts.forEach((h) => { if (!ignorar.has(h)) ok(allowed(h), 'connect-src cobre ' + h); });
}
// HTML único: cada script embutido precisa ter o hash na política
const tmp = path.join(os.tmpdir(), 'csp-bundle-' + process.pid + '.html');
const r = spawnSync('python3', ['-B', '-c', `import build,sys; build.write_bundle(${JSON.stringify(tmp)}, 'teste')`], { cwd: __dirname, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
ok(r.status === 0, 'build gera o HTML único: ' + String(r.stderr || '').slice(0, 200));
if (r.status === 0) {
  const b = fs.readFileSync(tmp, 'utf8');
  const db = parse(b);
  ok(!!db && !db['script-src'].includes("'self'") && db['script-src'].every((x) => x.startsWith("'sha256-") || x.startsWith("'wasm")), 'bundle: script-src só com hashes');
  const scripts = [...b.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  ok(scripts.length >= 10, 'bundle tem scripts embutidos: ' + scripts.length);
  const missing = scripts.filter((s) => !db['script-src'].includes(`'sha256-${crypto.createHash('sha256').update(s, 'utf8').digest('base64')}'`));
  ok(missing.length === 0, 'bundle: todos os scripts têm hash (' + missing.length + ' sem)');
  fs.unlinkSync(tmp);
}
console.log(`Testes da CSP: ${p} aprovados, ${f} falhas`); process.exit(f ? 1 : 0);
