const fs = require('fs');
const I18N = require('./i18n.js');
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }

const pt = I18N.DICT['pt-BR'], en = I18N.DICT['en'];

// 1) Os dois dicionários têm exatamente as mesmas chaves e nenhum texto vazio
{
  const ptKeys = Object.keys(pt).sort(), enKeys = Object.keys(en).sort();
  ok(JSON.stringify(ptKeys) === JSON.stringify(enKeys), 'mesmas chaves em português e inglês');
  const missingEn = ptKeys.filter((k) => !(k in en));
  const missingPt = enKeys.filter((k) => !(k in pt));
  ok(missingEn.length === 0, 'nenhuma chave sem tradução para inglês ' + JSON.stringify(missingEn));
  ok(missingPt.length === 0, 'nenhuma chave extra em inglês ' + JSON.stringify(missingPt));
  ok(ptKeys.every((k) => String(pt[k]).trim() !== '' && String(en[k]).trim() !== ''), 'nenhum texto vazio');
}

// 2) Marcadores {variável} iguais nos dois idiomas
{
  const vars = (s) => (String(s).match(/\{\w+\}/g) || []).sort().join(',');
  const bad = Object.keys(pt).filter((k) => vars(pt[k]) !== vars(en[k]));
  ok(bad.length === 0, 'marcadores de variável coincidem ' + JSON.stringify(bad));
}

// 3) Toda chave usada no código existe no dicionário
{
  const app = fs.readFileSync(__dirname + '/app.js', 'utf-8');
  const html = fs.readFileSync(__dirname + '/index.html', 'utf-8');
  const used = new Set();
  for (const m of app.matchAll(/I18N\.t\(\s*'([^']+)'/g)) used.add(m[1]);
  for (const m of html.matchAll(/data-i18n="([^"]+)"/g)) used.add(m[1]);
  for (const m of html.matchAll(/data-i18n-attr="[a-z-]+:([^"]+)"/g)) used.add(m[1]);
  // Prefixos montados em tempo de execução ('filter.' + chave) são verificados explicitamente
  const dynamicPrefixes = [...used].filter((k) => k.endsWith('.'));
  for (const pre of dynamicPrefixes) used.delete(pre);
  for (const k of ['original', 'gray', 'bw', 'contrast']) used.add('filter.' + k);
  const missing = [...used].filter((k) => !(k in pt));
  ok(used.size > 40, 'chaves de tradução encontradas no código (' + used.size + ')');
  ok(missing.length === 0, 'todas as chaves usadas existem no dicionário ' + JSON.stringify(missing));
}

// 4) Comportamento de t(): idioma, fallback, interpolação e chave desconhecida
{
  I18N.setLang('en', null);
  ok(I18N.t('btn.new') === 'New scan', 'inglês quando o idioma é inglês');
  ok(I18N.t('tray.pagesN', { n: 3 }) === '3 pages in this scan.', 'interpolação em inglês');
  I18N.setLang('pt-BR', null);
  ok(I18N.t('btn.new') === 'Nova digitalização', 'português quando o idioma é português');
  ok(I18N.t('tray.pagesN', { n: 3 }) === '3 páginas nesta digitalização.', 'interpolação em português');
  ok(I18N.t('chave.inexistente') === 'chave.inexistente', 'chave desconhecida devolve a própria chave');
  I18N.setLang('xx', null);
  ok(I18N.getLang() === 'pt-BR', 'idioma inválido cai para português');
}

// 5) Idioma salvo e detecção do navegador
{
  const store = { v: 'en', getItem(k) { return k === 'azure-scanner.lang' ? this.v : null; }, setItem(k, v) { this.v = v; } };
  I18N.loadLang(store, { language: 'pt-BR' });
  ok(I18N.getLang() === 'en', 'idioma salvo tem prioridade sobre o navegador');
  const empty = { getItem() { return null; }, setItem() {} };
  I18N.loadLang(empty, { language: 'en-US' });
  ok(I18N.getLang() === 'en', 'sem preferência salva, usa inglês se o navegador for inglês');
  I18N.loadLang(empty, { language: 'fr-FR' });
  ok(I18N.getLang() === 'pt-BR', 'idioma não suportado do navegador cai para português');
  I18N.setLang('en', store);
  ok(store.v === 'en', 'escolha do idioma é gravada no armazenamento');
  I18N.setLang('pt-BR', null);
}

// 6) apply() preenche textos e atributos em um documento simulado
{
  const els = [
    { getAttribute: (a) => (a === 'data-i18n' ? 'btn.new' : null), textContent: '' },
    { getAttribute: (a) => (a === 'data-i18n-attr' ? 'placeholder:home.search' : null), attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } }
  ];
  const doc = {
    documentElement: { lang: '' },
    querySelectorAll(sel) { return sel === '[data-i18n]' ? [els[0]] : [els[1]]; }
  };
  I18N.setLang('en', null);
  I18N.apply(doc);
  ok(els[0].textContent === 'New scan', 'data-i18n aplicado ao texto');
  ok(els[1].attrs.placeholder === 'Search by name, folder or tag', 'data-i18n-attr aplicado ao atributo');
  ok(doc.documentElement.lang === 'en', 'atributo lang do documento atualizado');
  I18N.setLang('pt-BR', null);
}

console.log(`Testes de idioma: ${passes} aprovados, ${fails} falhas`);
process.exit(fails ? 1 : 0);
