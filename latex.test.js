const Latex = require('./latex.js');
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }

const MANIFEST = { name: 'latex-test', mean: 0.5, std: 0.5, bos: 1, eos: 2, pad: 0, maxLen: 6, maxW: 672, maxH: 192,
  minW: 32, minH: 32, step: 32, bins: 21, tokenJoin: '',
  files: ['latex-encoder.onnx', 'latex-resizer.onnx', 'latex-decoder.onnx', 'latex-vocab.json'],
  vocab: 'latex-vocab.json', encoder: 'latex-encoder.onnx', resizer: 'latex-resizer.onnx', decoder: 'latex-decoder.onnx' };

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
// fundo branco com um bloco preto (tinta) em (x0,y0)-(x0+bw, y0+bh)
function block(w, h, x0, y0, bw, bh) {
  const img = solid(w, h, 255);
  for (let y = y0; y < y0 + bh; y++) for (let x = x0; x < x0 + bw; x++) { const i = (y * w + x) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = 0; }
  return img;
}

(async () => {
  // 1) Manifesto: campos obrigatórios, valores positivos e arquivos listados
  {
    ok(Latex.validateManifest(MANIFEST) === MANIFEST, 'manifesto válido aceito');
    const bad = { ...MANIFEST }; delete bad.maxLen;
    let e1 = false; try { Latex.validateManifest(bad); } catch (e) { e1 = /maxLen/.test(e.message); }
    ok(e1, 'campo obrigatório ausente é recusado');
    let e2 = false; try { Latex.validateManifest({ ...MANIFEST, vocab: 'outro.json' }); } catch (e) { e2 = true; }
    ok(e2, 'vocabulário fora da lista de arquivos é recusado');
    let e3 = false; try { Latex.validateManifest({ ...MANIFEST, maxW: 0 }); } catch (e) { e3 = true; }
    ok(e3, 'dimensão máxima zero é recusada');
  }

  // 2) Recorte pela tinta: caixa da tinta, múltiplos de 32 e fundo branco
  {
    const out = Latex.inkPad(Latex.grayscale(block(100, 50, 10, 5, 20, 10)));
    ok(out.w === 32 && out.h === 32, 'recorte da tinta (20x10) completado a múltiplos de 32 (' + out.w + 'x' + out.h + ')');
    ok(out.data[0] === 0, 'tinta preta mantida após recorte');
    ok(out.data[25] === 255, 'área de preenchimento branca');
    let noInk = false; try { Latex.inkPad(Latex.grayscale(solid(20, 20, 255))); } catch (e) { noInk = /sem contraste/.test(e.message); }
    ok(noInk, 'imagem uniforme é recusada com mensagem clara');
  }

  // 3) Escala: reduz acima do máximo e completa o mínimo com branco
  {
    const wide = Latex.minMax(Latex.grayscale(block(300, 20, 0, 0, 300, 20)), MANIFEST);
    ok(wide.w === 300 && wide.h === 32, 'faixa baixa completada até a altura mínima');
    const big = Latex.minMax({ data: new Float64Array(1344 * 100).fill(0), w: 1344, h: 100 }, MANIFEST);
    ok(big.w === 672 && big.h === 50, 'acima do máximo é reduzido pela proporção (' + big.w + 'x' + big.h + ')');
  }

  // 4) Tensor: normalização com média e desvio do manifesto
  {
    const t = Latex.toTensor(solid(4, 4, 255), MANIFEST);
    ok(t.length === 16 && Math.abs(t[0] - 1) < 1e-6, 'branco normalizado para (1 - média) / desvio');
  }

  // 5) Decodificação gulosa: para no eos e respeita maxLen
  {
    const seq = [5, 7];
    const step = async (soFar) => { const v = new Float32Array(10); const idx = soFar.length - 1; v[idx < seq.length ? seq[idx] : 2] = 9; return v; };
    const ids = await Latex.greedyDecode(step, MANIFEST);
    ok(JSON.stringify(ids) === '[5,7]', 'decodificação para no eos (' + JSON.stringify(ids) + ')');
    const never = async () => { const v = new Float32Array(10); v[4] = 9; return v; };
    const capped = await Latex.greedyDecode(never, MANIFEST);
    ok(capped.length === MANIFEST.maxLen, 'limite maxLen impede loop infinito');
  }

  // 6) Texto LaTeX: tokens especiais ignorados, junção conforme o manifesto
  {
    const vocab = ['<pad>', '<bos>', '<eos>', '\\frac', '{', 'a', '}', '2'];
    const text = Latex.detokenize([3, 4, 5, 6, 4, 7, 6], vocab, MANIFEST);
    ok(text === '\\frac{a}{2}', 'tokens juntados sem espaço (' + text + ')');
    const spaced = Latex.detokenize([3, 5, 7], vocab, { ...MANIFEST, tokenJoin: ' ' });
    ok(spaced === '\\frac a 2', 'junção com espaço (' + spaced + ')');
    ok(Latex.detokenize([99, 3], vocab, MANIFEST) === '\\frac', 'id fora do vocabulário é ignorado');
  }

  // 7) Pós-processamento: espaços dentro de \operatorname e entre símbolos
  {
    ok(Latex.postProcess('\\operatorname {s i n} x') === '\\operatorname{sin}x', 'nome de operador sem espaços (' + Latex.postProcess('\\operatorname {s i n} x') + ')');
    ok(Latex.postProcess('a = b + c') === 'a=b+c', 'espaços entre símbolos removidos');
    ok(Latex.postProcess('\\alpha + \\beta') === '\\alpha+\\beta', 'espaço antes de comando removido, como no pix2tex');
  }

  // 8) Reconhecimento ponta a ponta com runtime simulado
  {
    const vocab = ['<pad>', '<bos>', '<eos>', 'x', '^', '2'];
    const loaded = { manifest: MANIFEST, vocab };
    const dimsSeen = [];
    const runtime = {
      // o resizer informa a largura igual à atual: o laço para na primeira iteração
      async predictBin(data, dims) { dimsSeen.push(dims); return dims[3] / 32 - 1; },
      async encode(data, dims) { dimsSeen.push(dims); return 'memory'; },
      async decodeStep(ids, mem) {
        if (mem !== 'memory') throw new Error('memória errada');
        const v = new Float32Array(6);
        const plan = [3, 4, 5, 2];
        v[plan[Math.min(ids.length - 1, plan.length - 1)]] = 5;
        return v;
      }
    };
    const out = await Latex.recognize(block(60, 30, 10, 8, 30, 12), loaded, runtime);
    const last = dimsSeen[dimsSeen.length - 1];
    ok(last.length === 4 && last[0] === 1 && last[1] === 1 && last[2] % 32 === 0 && last[3] % 32 === 0, 'entrada do encoder [1,1,H,W] com múltiplos de 32 (' + JSON.stringify(last) + ')');
    ok(out === 'x^2', 'texto da fórmula reconhecido (' + out + ')');
  }

  // 9) Instalação sem base: usa o modelo publicado com o app (raiz)
  {
    ok(Latex.BASE === './', 'modelo publicado na raiz do app');
    ok(!(await Latex.isInstalled(fakeCache())), 'cache vazio não está instalado');
  }

  // 10) Instalação com base simulada: atômica, reconhecível e removível
  {
    const BASE = 'https://exemplo.invalido/latex/';
    const files = {
      [BASE + 'latex-manifest.json']: JSON.stringify(MANIFEST),
      [BASE + 'latex-encoder.onnx']: new Uint8Array(500),
      [BASE + 'latex-resizer.onnx']: new Uint8Array(300),
      [BASE + 'latex-decoder.onnx']: new Uint8Array(700),
      [BASE + 'latex-vocab.json']: JSON.stringify(['<pad>', '<bos>', '<eos>', 'x'])
    };
    const fetchOk = async (u) => {
      const f = files[u];
      if (f === undefined) return new Response('', { status: 404 });
      return new Response(f, { status: 200 });
    };
    const cache = fakeCache();
    ok(!(await Latex.isInstalled(cache)), 'começa não instalado');
    const expected = 500 + 300 + 700 + Buffer.byteLength(files[BASE + 'latex-vocab.json']);
    const total = await Latex.install(cache, fetchOk, null, BASE);
    ok(total === expected, 'tamanho total dos arquivos (' + total + ')');
    ok(await Latex.isInstalled(cache), 'instalado com manifesto e todos os arquivos');
    ok((await Latex.size(cache)) === expected, 'tamanho medido no cache');
    const loaded = await Latex.load(cache);
    ok(loaded.manifest.maxLen === 6 && loaded.vocab[3] === 'x', 'manifesto e vocabulário carregados');
    await Latex.remove(cache);
    ok(!(await Latex.isInstalled(cache)) && cache._map.size === 0, 'remoção apaga manifesto e arquivos');

    // Falha no meio do download: nada gravado
    const cache2 = fakeCache();
    const partial = async (u) => (u.endsWith('latex-decoder.onnx') ? new Response('', { status: 500 }) : fetchOk(u));
    let failed = false;
    try { await Latex.install(cache2, partial, null, BASE); } catch (e) { failed = /HTTP 500/.test(e.message); }
    ok(failed, 'arquivo com erro gera exceção clara');
    ok(cache2._map.size === 0, 'falha não deixa arquivos parciais no cache');

    // Manifesto inválido é recusado antes de qualquer download
    const badFetch = async (u) => (u.endsWith('latex-manifest.json') ? new Response('{"name":1}') : new Response('x'));
    let badM = false;
    try { await Latex.install(fakeCache(), badFetch, null, BASE); } catch (e) { badM = /incompleto/.test(e.message); }
    ok(badM, 'manifesto incompleto é recusado');
  }

  console.log(`Testes da fórmula (LaTeX): ${passes} aprovados, ${fails} falhas`);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('ERRO INESPERADO:', e); process.exit(1); });
