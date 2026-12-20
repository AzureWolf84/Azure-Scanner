const Translator = require('./translate.js');
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }

function fakeCache() {
  const m = new Map();
  return {
    async match(k) { const r = m.get(k); return r ? r.clone() : undefined; },
    async put(k, res) { m.set(k, res.clone()); },
    async delete(k) { return m.delete(k); },
    _map: m
  };
}
const fakeFetch = (failOn) => async (url) => {
  if (failOn && url.endsWith(failOn)) return new Response('x', { status: 404 });
  return new Response(new Uint8Array(1000), { status: 200 });
};

(async () => {
  // 1) Divisão em trechos: nenhum trecho passa do limite e nenhuma palavra se perde
  const text = ('Esta é uma frase de teste bem comprida. ').repeat(40) + 'Linha final sem pontuação';
  const chunks = Translator.chunk(text, 120);
  ok(chunks.length > 1, 'texto longo é dividido em vários trechos');
  ok(chunks.every((c) => c.length <= 120), 'nenhum trecho passa do limite');
  const words = (s) => s.split(/\s+/).filter(Boolean);
  ok(words(chunks.join(' ')).join(' ') === words(text).join(' '), 'nenhuma palavra perdida ou duplicada');
  ok(Translator.chunk('   ', 100).length === 0, 'texto vazio gera nenhum trecho');
  const longWord = 'a'.repeat(250);
  const lw = Translator.chunk(longWord, 100);
  ok(lw.every((c) => c.length <= 100) && lw.join('') === longWord, 'palavra sem espaço é cortada sem perda');

  // 2) Instalação: todos os arquivos vão para o cache no layout do runtime
  const cache = fakeCache();
  ok(!(await Translator.isInstalled(cache, 'pt-en')), 'par começa não instalado');
  const total = await Translator.install(cache, 'pt-en', fakeFetch());
  ok(total === 1000 * Translator.PAIRS['pt-en'].files.length, 'tamanho total gravado');
  ok(await Translator.isInstalled(cache, 'pt-en'), 'par instalado após download');
  ok(cache._map.has('./models/ai/opus-mt-ROMANCE-en/onnx/encoder_model_quantized.onnx'), 'layout de pastas compatível com o runtime');
  ok(!(await Translator.isInstalled(cache, 'en-pt')), 'instalar um par não instala o outro');
  ok((await Translator.size(cache, 'pt-en')) === total, 'tamanho medido no cache');

  // 3) Falha no meio do download: nada é gravado (instalação atômica)
  const cache2 = fakeCache();
  let failed = false;
  try { await Translator.install(cache2, 'en-pt', fakeFetch('decoder_model_merged_quantized.onnx')); }
  catch (e) { failed = /HTTP 404/.test(e.message); }
  ok(failed, 'arquivo ausente gera erro claro');
  ok(cache2._map.size === 0, 'falha no download não deixa arquivos parciais no cache');

  // 4) Remoção
  await Translator.remove(cache, 'pt-en');
  ok(!(await Translator.isInstalled(cache, 'pt-en')) && cache._map.size === 0, 'remoção apaga todos os arquivos do par');

  // 5) Tradução com pipeline simulado: ordem preservada e resultados juntados
  const calls = [];
  const fakePipe = async (t) => { calls.push(t); return [{ translation_text: 'EN(' + t + ')' }]; };
  const out = await Translator.translate('Primeira frase aqui. Segunda frase aqui.', 'pt-en', fakePipe);
  ok(calls.length >= 1, 'pipeline chamado');
  ok(out === 'EN(Primeira frase aqui. Segunda frase aqui.)', 'saída traduzida preservada na ordem');
  ok(out.includes('Segunda'), 'segundo trecho presente');
  ok((await Translator.translate('', 'pt-en', fakePipe)) === '', 'texto vazio não chama o modelo');

  // 5b) Texto longo: vários trechos, chamadas na ordem certa e saída juntada na mesma ordem
  {
    const longText = Array.from({ length: 30 }, (_, i) => 'Frase número ' + i + ' do documento de teste.').join(' ');
    const expected = Translator.chunk(longText);
    const seen = [];
    const pipe = async (t) => { seen.push(t); return [{ translation_text: 'EN<' + t + '>' }]; };
    const res = await Translator.translate(longText, 'pt-en', pipe);
    ok(expected.length > 1, 'texto longo gera vários trechos');
    ok(JSON.stringify(seen) === JSON.stringify(expected), 'modelo chamado na ordem dos trechos');
    ok(res === expected.map((t) => 'EN<' + t + '>').join(' '), 'saída juntada na mesma ordem');
  }

  // 6) Par inválido
  let badPair = false;
  try { await Translator.translate('x', 'fr-de', fakePipe); } catch (e) { badPair = true; }
  ok(badPair, 'par não suportado é recusado');

  // 6b) Marcador do idioma de saída (modelo en-ROMANCE) e endereços dos modelos reais
  const seen = [];
  const spy = async (t) => { seen.push(t); return [{ translation_text: 'x' }]; };
  await Translator.translate('Hello there. How are you today?', 'en-pt', spy);
  ok(seen.length >= 1 && seen.every((t) => t.startsWith('>>pt_br<< ')), 'en→pt envia o marcador >>pt_br<< em cada trecho');
  seen.length = 0;
  await Translator.translate('Olá. Tudo bem?', 'pt-en', spy);
  ok(seen.length >= 1 && seen.every((t) => !t.startsWith('>>')), 'pt→en não leva marcador');
  ok(/Xenova\/opus-mt-ROMANCE-en\//.test(Translator.PAIRS['pt-en'].base) && /Xenova\/opus-mt-en-ROMANCE\//.test(Translator.PAIRS['en-pt'].base),
    'usa os repositórios que existem (opus-mt-pt-en e opus-mt-en-pt não existem)');

  // 7) Motor ausente: erro orientativo
  let noEngine = null;
  try { await Translator.pipeline('pt-en', null); } catch (e) { noEngine = e.message; }
  ok(noEngine && /ainda não foi carregado/.test(noEngine), 'pipeline sem motor carregado explica o problema');

  // 8) Carregamento do motor: módulo ES via import() dinâmico (não <script>)
  const asked = [];
  const fakeMod = { pipeline: async () => () => [], env: { backends: { onnx: { wasm: {} } } } };
  const T1 = await Translator.loadEngine(async (u) => { asked.push(u); return fakeMod; });
  ok(T1 === fakeMod && asked.length === 1 && /transformers\.min\.js$/.test(asked[0]), 'motor carregado por import() dinâmico');
  ok(globalThis.transformers === fakeMod, 'motor guardado para as próximas chamadas');
  delete globalThis.transformers;
  let loadErr = null;
  try { await Translator.loadEngine(async () => { throw new Error('404'); }); } catch (e) { loadErr = e.message; }
  ok(loadErr && /Não foi possível carregar o motor de tradução \(404\)/.test(loadErr), 'falha ao carregar o motor gera mensagem clara');
  let badMod = null;
  try { await Translator.loadEngine(async () => ({})); } catch (e) { badMod = e.message; }
  ok(badMod && /indisponível/.test(badMod), 'módulo sem pipeline é recusado');

  // 9) Configuração: tudo local, sem CDN, uma thread, WASM do próprio app
  const lib = { env: { backends: { onnx: { wasm: {} } } } };
  Translator.configure(lib);
  ok(lib.env.allowRemoteModels === false && lib.env.allowLocalModels === true && lib.env.useBrowserCache === false, 'modelos só locais');
  ok(/models\/ai\/$/.test(lib.env.localModelPath), 'pasta local dos modelos');
  ok(lib.env.backends.onnx.wasm.numThreads === 1 && /\/$/.test(lib.env.backends.onnx.wasm.wasmPaths) && !/https?:/.test(lib.env.backends.onnx.wasm.wasmPaths), 'WASM do ONNX local e com uma thread');

  console.log(`Testes da tradução: ${passes} aprovados, ${fails} falhas`);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('ERRO INESPERADO:', e); process.exit(1); });
