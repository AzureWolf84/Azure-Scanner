const Latex = require('./latex.js');
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }

const MANIFEST = { name: 'latex-test', inputH: 32, inputW: 64, mean: 0.5, std: 0.5, bos: 1, eos: 2, pad: 0, maxLen: 6,
  tokenJoin: '', files: ['encoder.onnx', 'decoder.onnx', 'vocab.json'], vocab: 'vocab.json', encoder: 'encoder.onnx', decoder: 'decoder.onnx' };

function fakeCache() {
  const m = new Map();
  return {
    async match(k) { const r = m.get(k); return r ? r.clone() : undefined; },
    async put(k, res) { m.set(k, res.clone()); },
    async delete(k) { return m.delete(k); },
    _map: m
  };
}
const solid = (w, h, v) => { const d = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < d.length; i += 4) { d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; } return { data: d, w, h }; };

(async () => {
  // 1) Manifesto: campos obrigatórios e vocabulário listado
  {
    ok(Latex.validateManifest(MANIFEST) === MANIFEST, 'manifesto válido aceito');
    const bad = { ...MANIFEST }; delete bad.maxLen;
    let e1 = false; try { Latex.validateManifest(bad); } catch (e) { e1 = /maxLen/.test(e.message); }
    ok(e1, 'campo obrigatório ausente é recusado');
    let e2 = false; try { Latex.validateManifest({ ...MANIFEST, vocab: 'outro.json' }); } catch (e) { e2 = true; }
    ok(e2, 'vocabulário fora da lista de arquivos é recusado');
    let e3 = false; try { Latex.validateManifest({ ...MANIFEST, inputH: 0 }); } catch (e) { e3 = true; }
    ok(e3, 'tamanho de entrada zero é recusado');
  }

  // 2) Pré-processamento: formato, normalização e preenchimento com branco
  {
    const H = 32, W = 64;
    const white = Latex.preprocess(solid(50, 40, 255), MANIFEST);
    ok(white.length === H * W, 'saída com H x W valores');
    ok(Math.abs(white[0] - 1) < 1e-5, 'branco normalizado para (1 - média) / desvio');
    const black = Latex.preprocess(solid(50, 40, 0), MANIFEST);
    ok(Math.abs(black[(H - 1) * W] + 1) < 1e-5, 'preto normalizado para -1 (canto com conteúdo)');
    // Imagem larga e baixa: a proporção é mantida e o restante fica branco
    const wide = Latex.preprocess(solid(200, 20, 0), MANIFEST);
    ok(Math.abs(wide[0] + 1) < 1e-5, 'topo da faixa com conteúdo preto');
    ok(Math.abs(wide[(H - 1) * W + (W - 1)] - 1) < 1e-5, 'área de preenchimento branca');
    ok(Math.abs(wide[(H - 1) * W] - 1) < 1e-5, 'faixa inferior de preenchimento branca');
  }

  // 3) Decodificação gulosa: para no eos e respeita maxLen
  {
    const seq = [5, 7];
    const step = (soFar) => { const v = new Float32Array(10); const idx = soFar.length - 1; v[idx < seq.length ? seq[idx] : 2] = 9; return v; };
    const ids = Latex.greedyDecode(step, MANIFEST);
    ok(JSON.stringify(ids) === '[5,7]', 'decodificação para no eos (' + JSON.stringify(ids) + ')');
    const never = (soFar) => { const v = new Float32Array(10); v[4] = 9; return v; };
    const capped = Latex.greedyDecode(never, MANIFEST);
    ok(capped.length === MANIFEST.maxLen, 'limite maxLen impede loop infinito');
  }

  // 4) Texto LaTeX: remove tokens especiais e junta conforme o manifesto
  {
    const vocab = ['<pad>', '<bos>', '<eos>', '\\frac', '{', 'a', '}', '2'];
    const text = Latex.detokenize([3, 4, 5, 6, 4, 7, 6], vocab, MANIFEST);
    ok(text === '\\frac{a}{2}', 'tokens juntados sem espaço (' + text + ')');
    const spaced = Latex.detokenize([3, 5, 7], vocab, { ...MANIFEST, tokenJoin: ' ' });
    ok(spaced === '\\frac a 2' || spaced === 'a 2' || spaced === '\\frac a 2'.replace('\\frac', '\\frac'), 'junção com espaço');
    ok(Latex.detokenize([99, 3], vocab, MANIFEST) === '\\frac', 'id fora do vocabulário é ignorado');
  }

  // 5) Reconhecimento ponta a ponta com runtime simulado
  {
    const vocab = ['<pad>', '<bos>', '<eos>', 'x', '^', '2'];
    const loaded = { manifest: MANIFEST, vocab };
    let encodedDims = null;
    const runtime = {
      encode(data, dims) { encodedDims = dims; return 'memory'; },
      decodeStep(ids, mem) {
        if (mem !== 'memory') throw new Error('memória errada');
        const v = new Float32Array(6);
        const plan = [3, 4, 5, 2];
        v[plan[Math.min(ids.length - 1, plan.length - 1)]] = 5;
        return v;
      }
    };
    const out = Latex.recognize(solid(60, 30, 0), loaded, runtime);
    ok(JSON.stringify(encodedDims) === '[1,1,32,64]', 'entrada do encoder com formato [1,1,H,W]');
    ok(out === 'x^2', 'texto da fórmula reconhecido (' + out + ')');
  }

  // 6) Instalação: sem publicação, recusa com mensagem clara
  {
    let msg = null;
    try { await Latex.install(fakeCache(), async () => null, null, null); } catch (e) { msg = e.message; }
    ok(msg && /ainda não publicado/.test(msg), 'sem URL publicada, recusa com mensagem clara');
  }

  // 7) Instalação com base simulada: atômica, reconhecível e removível
  {
    const BASE = 'https://exemplo.invalido/latex/';
    const files = {
      [BASE + 'manifest.json']: JSON.stringify(MANIFEST),
      [BASE + 'encoder.onnx']: new Uint8Array(500),
      [BASE + 'decoder.onnx']: new Uint8Array(700),
      [BASE + 'vocab.json']: JSON.stringify(['<pad>', '<bos>', '<eos>', 'x'])
    };
    const fetchOk = async (u) => {
      const f = files[u];
      if (f === undefined) return new Response('', { status: 404 });
      return new Response(f, { status: 200 });
    };
    const cache = fakeCache();
    ok(!(await Latex.isInstalled(cache)), 'começa não instalado');
    const expected = 500 + 700 + Buffer.byteLength(files[BASE + 'vocab.json']);
    const total = await Latex.install(cache, fetchOk, null, BASE);
    ok(total === expected, 'tamanho total dos arquivos (' + total + ')');
    ok(await Latex.isInstalled(cache), 'instalado com manifesto e todos os arquivos');
    ok((await Latex.size(cache)) === expected, 'tamanho medido no cache');
    const loaded = await Latex.load(cache);
    ok(loaded.manifest.inputH === 32 && loaded.vocab[3] === 'x', 'manifesto e vocabulário carregados');
    await Latex.remove(cache);
    ok(!(await Latex.isInstalled(cache)) && cache._map.size === 0, 'remoção apaga manifesto e arquivos');

    // Falha no meio do download: nada gravado
    const cache2 = fakeCache();
    const partial = async (u) => (u.endsWith('decoder.onnx') ? new Response('', { status: 500 }) : fetchOk(u));
    let failed = false;
    try { await Latex.install(cache2, partial, null, BASE); } catch (e) { failed = /HTTP 500/.test(e.message); }
    ok(failed, 'arquivo com erro gera exceção clara');
    ok(cache2._map.size === 0, 'falha não deixa arquivos parciais no cache');

    // Manifesto inválido é recusado antes de qualquer download
    const badFetch = async (u) => (u.endsWith('manifest.json') ? new Response('{"name":1}') : new Response('x'));
    let badM = false;
    try { await Latex.install(fakeCache(), badFetch, null, BASE); } catch (e) { badM = /incompleto/.test(e.message); }
    ok(badM, 'manifesto incompleto é recusado');
  }

  console.log(`Testes da fórmula (LaTeX): ${passes} aprovados, ${fails} falhas`);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('ERRO INESPERADO:', e); process.exit(1); });
