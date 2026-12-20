global.Core = require('./core.js');
const { Models, Ocr } = require('./ocr.js');
const Core = global.Core;
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }
const sleep = () => Promise.resolve();

// Cache falso com a mesma API usada pelo app (match/put/delete)
function fakeCache() {
  const m = new Map();
  return {
    async match(k) { const r = m.get(k); return r ? r.clone() : undefined; },
    async put(k, res) { m.set(k, res.clone()); },
    async delete(k) { return m.delete(k); },
    _map: m
  };
}
function fakeFetch(bytes, status = 200) {
  return async () => new Response(bytes, { status, headers: { 'content-length': String(bytes.length) } });
}

// ---------- 1. PDF pesquisável: camada de texto invisível ----------
const jpeg = new Uint8Array([0xFF, 0xD8, 0xFF, 0xD9]);
{
  const words = [
    { text: 'Contrato', x0: 10, y0: 10, x1: 120, y1: 40 },
    { text: 'nº 42 (anexo) C:\\temp', x0: 10, y0: 60, x1: 400, y1: 90 }
  ];
  const pdf = Core.buildPdf([{ jpeg, w: 500, h: 400, words }]);
  const txt = Buffer.from(pdf).toString('latin1');
  ok(txt.includes('3 Tr'), 'modo de texto invisível (3 Tr)');
  ok(txt.includes('/F1 '), 'operador de fonte /F1');
  ok(txt.includes(' Tz '), 'escala horizontal Tz');
  ok(txt.includes('/BaseFont /Helvetica') && txt.includes('/WinAnsiEncoding'), 'fonte Helvetica WinAnsi incluída');
  ok(txt.includes('(Contrato) Tj'), 'palavra "Contrato" na camada de texto');
  ok(txt.includes('(nº 42 \\(anexo\\) C:') || txt.includes('\\(anexo\\)'), 'parênteses escapados');
  ok(txt.includes('C:\\\\temp'), 'barra invertida escapada');
  // xref válido também com camada de texto
  const sx = txt.lastIndexOf('startxref');
  const xrefPos = parseInt(txt.slice(sx + 10).trim(), 10);
  ok(txt.substr(xrefPos, 4) === 'xref', 'startxref aponta para xref (com texto)');
  const lines = txt.substr(xrefPos).split('\n');
  const count = parseInt(lines[1].split(' ')[1], 10);
  let good = true;
  for (let n = 1; n < count; n++) {
    const off = parseInt(lines[2 + n].slice(0, 10), 10);
    if (txt.substr(off, (n + ' 0 obj').length) !== n + ' 0 obj') good = false;
  }
  ok(good, 'offsets do xref válidos com camada de texto');
  ok(txt.includes('/Font << /F1 '), 'página referencia a fonte nos recursos');
}

// Caracteres fora de latin1 viram '?' (não quebram o PDF)
{
  const pdf = Core.buildPdf([{ jpeg, w: 100, h: 100, words: [{ text: 'ação✓', x0: 1, y0: 1, x1: 50, y1: 20 }] }]);
  const txt = Buffer.from(pdf).toString('latin1');
  ok(txt.includes('(ação?) Tj'), 'caractere fora de latin1 substituído por "?"');
}

// PDF sem palavras continua sem fonte (compatibilidade com a Etapa 1)
{
  const txt = Buffer.from(Core.buildPdf([{ jpeg, w: 100, h: 100 }])).toString('latin1');
  ok(!txt.includes('/Font') && !txt.includes('Helvetica'), 'sem palavras, sem camada de texto');
}

// Múltiplas páginas: só a fonte única é criada, e cada página referencia /F1
{
  const p = (t) => ({ jpeg, w: 100, h: 100, words: [{ text: t, x0: 1, y0: 1, x1: 50, y1: 20 }] });
  const txt = Buffer.from(Core.buildPdf([p('um'), p('dois'), p('tres')])).toString('latin1');
  ok((txt.match(/\/Helvetica/g) || []).length === 1, 'uma única definição de fonte no documento');
  ok((txt.match(/\/Font << \/F1 /g) || []).length === 3, 'cada página referencia a fonte');
  ok(txt.includes('/Count 3'), 'três páginas');
}

// ---------- 2. Normalização das palavras do OCR ----------
{
  const raw = [
    { text: '  Olá  ', bbox: { x0: 5, y0: 5, x1: 40, y1: 20 }, confidence: 95 },
    { text: '', bbox: { x0: 1, y0: 1, x1: 9, y1: 9 } },
    { text: 'inválida', bbox: { x0: 30, y0: 30, x1: 10, y1: 40 } },
    { text: 'fora', bbox: { x0: -5, y0: 10, x1: 500, y1: 50 } }
  ];
  const w = Core.normalizeOcrWords(raw, 200, 100);
  ok(w.length === 2, 'descarta vazias e caixas inválidas (obtido ' + w.length + ')');
  ok(w[0].text === 'Olá', 'normaliza espaços no texto');
  ok(w[1].x0 === 0 && w[1].x1 === 200, 'limita coordenadas à imagem');
}

// ---------- 3. Gerenciador de idiomas (cache falso + fetch falso) ----------
(async () => {
  const cache = fakeCache();
  const bytes = new Uint8Array(5000).fill(7);
  bytes[0] = 0x1f; bytes[1] = 0x8b; // cabeçalho gzip: o app recusa arquivo que não seja gzip

  ok(!(await Models.isInstalled(cache, 'por')), 'idioma começa não instalado');
  ok((await Models.size(cache, 'por')) === 0, 'tamanho zero quando não instalado');

  const progress = [];
  const size = await Models.install(cache, 'por', fakeFetch(bytes), (r, t) => progress.push([r, t]));
  ok(size === 5000, 'instalação grava o tamanho correto (' + size + ')');
  ok(await Models.isInstalled(cache, 'por'), 'idioma instalado após download');
  ok((await Models.size(cache, 'por')) === 5000, 'tamanho medido no cache');
  ok(progress.length > 0 && progress[progress.length - 1][0] === 5000, 'progresso chega ao total');
  ok(cache._map.has('./models/por.traineddata.gz'), 'caminho do cache compatível com o motor');

  let failed = false;
  try { await Models.install(cache, 'eng', fakeFetch(bytes, 500)); } catch (e) { failed = /HTTP 500/.test(e.message); }
  ok(failed, 'HTTP de erro gera exceção clara');
  ok(!(await Models.isInstalled(cache, 'eng')), 'falha não deixa lixo no cache');

  await Models.remove(cache, 'por');
  ok(!(await Models.isInstalled(cache, 'por')), 'remoção apaga o idioma');

  let unsupported = false;
  try { await Models.install(cache, 'xyz', fakeFetch(bytes)); } catch (e) { unsupported = true; }
  ok(unsupported, 'idioma não suportado é recusado');

  // origem: arquivo publicado com o app primeiro; internet só como reserva
  {
    const asked = [];
    const byUrl = (map) => async (u) => { asked.push(u); const r = map(u); return new Response(r.body, { status: r.status, headers: { 'content-length': String(r.body.length) } }); };
    const c2 = fakeCache();
    await Models.install(c2, 'por', byUrl(() => ({ status: 200, body: bytes })));
    ok(asked.length === 1 && asked[0] === './lang-por.traineddata.gz', 'usa primeiro o arquivo publicado com o app');

    asked.length = 0;
    const c3 = fakeCache();
    const sz = await Models.install(c3, 'eng', byUrl((u) => (u.startsWith('./') ? { status: 404, body: new Uint8Array(3) } : { status: 200, body: bytes })));
    ok(asked.length === 2 && /jsdelivr/.test(asked[1]) && sz === 5000, 'sem o arquivo local, cai no reserva da internet');

    const c4 = fakeCache();
    const html = new TextEncoder().encode('<!doctype html><title>404</title>');
    let bad = false;
    try { await Models.install(c4, 'por', byUrl(() => ({ status: 200, body: html }))); } catch (e) { bad = /inválido/.test(e.message); }
    ok(bad && !(await Models.isInstalled(c4, 'por')), 'página HTML no lugar do idioma é recusada e não vai ao cache');
  }

  // ---------- 4. Sessão do motor com Tesseract falso ----------
  const calls = { created: [], recognized: 0, terminated: 0 };
  const FakeTess = {
    async createWorker(lang, oem, opts) {
      calls.created.push({ lang, oem, opts });
      return {
        async recognize(blob) {
          calls.recognized++;
          return { data: {
            text: ' Contrato nº 42 ',
            words: [
              { text: 'Contrato', bbox: { x0: 10, y0: 10, x1: 120, y1: 40 }, confidence: 91 },
              { text: 'nº', bbox: { x0: 130, y0: 10, x1: 150, y1: 40 }, confidence: 80 },
              { text: '', bbox: { x0: 0, y0: 0, x1: 1, y1: 1 }, confidence: 0 }
            ]
          } };
        },
        async terminate() { calls.terminated++; }
      };
    }
  };

  const session = await Ocr.openSession('por', FakeTess);
  ok(calls.created[0].lang === 'por', 'worker criado com o idioma pedido');
  ok(/models\/$/.test(calls.created[0].opts.langPath), 'idiomas lidos do cache do app (caminho de models/)');
  ok(calls.created[0].opts.cacheMethod === 'none', 'sem cache duplicado do Tesseract');
  ok(/worker\.min\.js$/.test(calls.created[0].opts.workerPath), 'worker vem de vendor (offline)');

  const res = await session.recognize(new Blob([jpeg]), 500, 400);
  ok(res.text === 'Contrato nº 42', 'texto reconhecido sem espaços extras');
  ok(res.words.length === 2 && res.words[0].text === 'Contrato', 'palavras normalizadas (vazias removidas)');
  ok(res.words[0].x0 === 10 && res.words[0].y1 === 40, 'coordenadas preservadas');

  // Texto + palavras viram PDF pesquisável
  const pdf = Core.buildPdf([{ jpeg, w: 500, h: 400, words: res.words }]);
  ok(Buffer.from(pdf).toString('latin1').includes('(Contrato) Tj'), 'OCR alimenta a camada de texto do PDF');

  await session.close();
  ok(calls.terminated === 1, 'worker encerrado ao fechar a sessão');
  await session.close();
  ok(calls.terminated === 1, 'fechar duas vezes não encerra duas vezes');
  let afterClose = false;
  try { await session.recognize(new Blob([jpeg]), 10, 10); } catch (e) { afterClose = true; }
  ok(afterClose, 'reconhecer após fechar gera erro');

  // Motor ausente: loadEngine rejeita com mensagem orientativa
  let noEngine = null;
  try { await Ocr.loadEngine({ createElement: () => ({}), head: { appendChild: (s) => setTimeout(() => s.onerror && s.onerror(), 0) } }); }
  catch (e) { noEngine = e.message; }
  ok(noEngine && /tesseract\.min\.js/.test(noEngine), 'motor ausente informa qual arquivo falta');

  console.log(`Testes da Etapa 3: ${passes} aprovados, ${fails} falhas`);
  process.exit(fails ? 1 : 0);
})();
