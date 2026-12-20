const nodeCrypto = require('crypto');
const Latex = require('./latex.js');
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }
const sha = (buf) => nodeCrypto.createHash('sha256').update(buf).digest('hex');

function fakeCache() {
  const m = new Map();
  return {
    async match(k) { const r = m.get(k); return r ? r.clone() : undefined; },
    async put(k, res) { m.set(k, res.clone()); },
    async delete(k) { return m.delete(k); },
    _map: m
  };
}
const M = Latex.MANIFEST;
const solid = (w, h, v) => { const d = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < d.length; i += 4) { d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; } return { data: d, w, h }; };
/** Imagem sintética determinística (mesma fórmula usada para gerar os valores de referência com o pacote oficial em Python). */
function synth(k) {
  const W = 300 * k, H = 90 * k;
  const d = new Uint8ClampedArray(W * H * 4).fill(255);
  const rect = (x0, y0, x1, y1, v) => {
    for (let y = y0 * k; y < y1 * k; y++) for (let x = x0 * k; x < x1 * k; x++) { const i = (y * W + x) * 4; d[i] = d[i + 1] = d[i + 2] = v; }
  };
  rect(30, 20, 270, 26, 20); rect(30, 60, 200, 64, 20); rect(140, 30, 146, 58, 20); rect(60, 35, 64, 55, 20);
  rect(90, 38, 120, 42, 20); rect(210, 30, 240, 34, 20);
  for (let i = 0; i < 40 * k; i++) {
    const yy = 30 * k + (i >> 1), xx = 180 * k + i;
    for (let y = yy; y < yy + 3 * k; y++) for (let x = xx; x < xx + 3 * k; x++) { const j = (y * W + x) * 4; d[j] = d[j + 1] = d[j + 2] = 40; }
  }
  return { data: d, w: W, h: H };
}
const replay = (seq) => { let n = 0; return async () => { const sc = new Float32Array(32); sc[seq[Math.min(n, seq.length - 1)]] = 1; n++; return sc; }; };

(async () => {
  // 1) Manifesto
  {
    ok(Latex.validateManifest(M) === M, 'manifesto embutido é válido');
    const bad = { ...M }; delete bad.maxLen;
    let e1 = false; try { Latex.validateManifest(bad); } catch (e) { e1 = /maxLen/.test(e.message); }
    ok(e1, 'campo obrigatório ausente é recusado');
    let e2 = false; try { Latex.validateManifest({ ...M, encoder: 'outro.onnx' }); } catch (e) { e2 = /encoder/.test(e.message); }
    ok(e2, 'encoder fora da lista de arquivos é recusado');
    let e3 = false; try { Latex.validateManifest({ ...M, maxW: 0 }); } catch (e) { e3 = true; }
    ok(e3, 'tamanho zero é recusado');
    ok(M.files.length === 4 && Object.keys(M.sha256).length === 4 && M.files.every((f) => /^[0-9a-f]{64}$/.test(M.sha256[f])), 'cada arquivo tem SHA-256 fixado');
    ok(Latex.SOURCES.length >= 1 && Latex.SOURCES.every((s) => /^https:\/\/.+\/$/.test(s)), 'fontes https terminadas em barra');
  }

  // 2) Reamostragem estilo Pillow
  {
    const same = Latex.resizeL(Uint8Array.from([1, 2, 3, 4]), 2, 2, 2, 2, 'bilinear');
    ok(JSON.stringify(Array.from(same)) === '[1,2,3,4]', 'mesmo tamanho devolve cópia');
    const flat = Latex.resizeL(new Uint8Array(64 * 40).fill(137), 64, 40, 20, 10, 'lanczos');
    ok(flat.every((v) => v === 137), 'área uniforme continua uniforme (lanczos)');
    const half = Latex.resizeL(Uint8Array.from([0, 255, 0, 255]), 4, 1, 2, 1, 'bilinear');
    ok(JSON.stringify(Array.from(half)) === '[109,146]', 'reduzir pela metade igual ao Pillow: [109,146] (' + Array.from(half) + ')');
    const up = Latex.resizeL(Uint8Array.from([0, 200]), 2, 1, 4, 1, 'bilinear');
    ok(JSON.stringify(Array.from(up)) === '[0,50,150,200]', 'ampliação igual ao Pillow: [0,50,150,200] (' + Array.from(up) + ')');
  }

  // 3) Recorte justo, polaridade e múltiplo de 32
  {
    const img = solid(200, 100, 255);
    for (let y = 40; y < 50; y++) for (let x = 30; x < 80; x++) { const i = (y * 200 + x) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = 0; }
    const a = Latex.pad(Latex.toGray(img));
    ok(a.w === 64 && a.h === 32, 'bloco 50x10 vira 64x32 (' + a.w + 'x' + a.h + ')');
    ok(a.data[0] === 0 && a.data[a.w * 20] === 255 && a.data[a.w - 1] === 255, 'texto escuro no canto, resto branco');
    // texto claro sobre fundo escuro: mesma saída
    const inv = { data: new Uint8ClampedArray(img.data), w: img.w, h: img.h };
    for (let i = 0; i < inv.data.length; i += 4) { inv.data[i] = 255 - inv.data[i]; inv.data[i + 1] = 255 - inv.data[i + 1]; inv.data[i + 2] = 255 - inv.data[i + 2]; }
    const b = Latex.pad(Latex.toGray(inv));
    ok(b.w === a.w && b.h === a.h && Buffer.compare(Buffer.from(a.data), Buffer.from(b.data)) === 0, 'polaridade invertida gera o mesmo recorte');
    let e = null; try { Latex.pad(Latex.toGray(solid(40, 40, 255))); } catch (x) { e = x.message; }
    ok(e && /nenhuma fórmula/.test(e), 'imagem em branco é recusada com mensagem clara');
    // alpha: pixels transparentes contam como branco
    const t = solid(60, 40, 0); for (let i = 3; i < t.data.length; i += 4) t.data[i] = 0;
    for (let y = 10; y < 20; y++) for (let x = 5; x < 25; x++) t.data[(y * 60 + x) * 4 + 3] = 255;
    const c = Latex.pad(Latex.toGray(t));
    ok(c.w === 32 && c.h === 32, 'fundo transparente tratado como branco (' + c.w + 'x' + c.h + ')');
  }

  // 4) Limites de tamanho
  {
    const big = Latex.minmax({ data: new Uint8Array(1344 * 192).fill(255), w: 1344, h: 192 }, M);
    ok(big.w === 672 && big.h === 96, 'largura acima do máximo reduz mantendo a proporção (' + big.w + 'x' + big.h + ')');
    const tall = Latex.minmax({ data: new Uint8Array(64 * 384).fill(255), w: 64, h: 384 }, M);
    ok(tall.h === 192 && tall.w === 32, 'altura acima do máximo reduz (' + tall.w + 'x' + tall.h + ')');
    const small = Latex.minmax({ data: new Uint8Array(20 * 10).fill(0), w: 20, h: 10 }, M);
    ok(small.w === 32 && small.h === 32 && small.data[0] === 0 && small.data[31] === 255, 'imagem pequena é completada com branco até 32x32');
  }

  // 5) Normalização
  {
    const t = Latex.normalize({ data: Uint8Array.from([255, 0]), w: 2, h: 1 }, M);
    ok(Math.abs(t[0] - (255 - 0.7931 * 255) / (0.1738 * 255)) < 1e-4, 'branco normalizado com a média e o desvio do modelo');
    ok(Math.abs(t[1] + 0.7931 / 0.1738) < 1e-4, 'preto normalizado');
  }

  // 6) Laço do redimensionador: valores de referência do pacote oficial (Python)
  {
    const p1 = await Latex.prepare(synth(1), M, replay([7]));
    ok(JSON.stringify(p1.dims) === '[1,1,64,256]', 'caso simples: dims ' + JSON.stringify(p1.dims));
    let s = 0, q = 0; for (const v of p1.data) { s += v; q += v * v; }
    ok(Math.abs(s - 3632.6583) < 0.05 && Math.abs(q - 76341.193) < 0.5, 'caso simples: soma e energia iguais à referência (' + s.toFixed(3) + ', ' + q.toFixed(2) + ')');
    ok(Math.abs(p1.data[0] + 4.56329) < 1e-4 && Math.abs(p1.data[p1.data.length >> 1] - 1.19045) < 1e-4, 'caso simples: amostras iguais à referência');
    const p3 = await Latex.prepare(synth(3), M, replay([12, 8, 7, 5, 2, 2]));
    ok(JSON.stringify(p3.dims) === '[1,1,32,96]', 'caso com redução: dims ' + JSON.stringify(p3.dims));
    s = 0; q = 0; for (const v of p3.data) { s += v; q += v * v; }
    ok(Math.abs(s - 1277.2447) < 0.1 && Math.abs(q - 10228.732) < 1, 'caso com redução: soma e energia iguais à referência (' + s.toFixed(3) + ', ' + q.toFixed(2) + ')');
    ok(Math.abs(p3.data[0] + 4.51816) < 1e-3 && Math.abs(p3.data[p3.data.length >> 1] + 1.78796) < 1e-3, 'caso com redução: amostras iguais à referência');
    // para no limite de 10 voltas
    let calls = 0;
    await Latex.prepare(synth(1), M, async () => { calls++; const sc = new Float32Array(32); sc[calls % 2 ? 3 : 9] = 1; return sc; });
    ok(calls <= 10, 'laço do redimensionador limitado a 10 voltas (' + calls + ')');
  }

  // 7) Decodificação gulosa assíncrona: inclui o eos e respeita maxLen
  {
    const seq = [5, 7];
    const step = async (soFar) => { const v = new Float32Array(10); const idx = soFar.length - 1; v[idx < seq.length ? seq[idx] : 2] = 9; return v; };
    const ids = await Latex.greedyDecode(step, { ...M, maxLen: 6 });
    ok(JSON.stringify(ids) === '[5,7,2]', 'decodificação para no eos (' + JSON.stringify(ids) + ')');
    const never = async () => { const v = new Float32Array(10); v[4] = 9; return v; };
    const capped = await Latex.greedyDecode(never, { ...M, maxLen: 6 });
    ok(capped.length === 6, 'limite maxLen impede loop infinito');
  }

  // 8) Texto: especiais somem, "Ġ" vira espaço
  {
    const vocab = ['[PAD]', '[BOS]', '[EOS]', '\\frac', '{', 'a', '}', '2', 'Ġx'];
    ok(Latex.detokenize([3, 4, 5, 6, 4, 7, 6, 2], vocab, M) === '\\frac{a}{2}', 'tokens juntados sem espaço');
    ok(Latex.detokenize([5, 8], vocab, M) === 'a x', '"Ġ" vira espaço');
    ok(Latex.detokenize([99, 3], vocab, M) === '\\frac', 'id fora do vocabulário é ignorado');
    const parsed = Latex.parseVocab({ model: { vocab: { '[PAD]': 0, '[BOS]': 1, a: 2, b: 3 } } });
    ok(parsed[0] === '[PAD]' && parsed[3] === 'b' && parsed.length === 4, 'vocabulário lido do tokenizer.json');
    let bad = false; try { Latex.parseVocab({}); } catch (e) { bad = true; }
    ok(bad, 'vocabulário inválido é recusado');
  }

  // 9) Limpeza de espaços (valores do pacote oficial)
  {
    const cases = {
      '\\frac { a + b } { 2 }': '\\frac{a+b}{2}',
      'x ^ { 2 } + \\mathrm { d x }': 'x^{2}+\\mathrm{dx}',
      '\\operatorname { sin } x': '\\operatorname{sin}x',
      'a b c': 'a b c',
      '\\sum _ { i = 1 } ^ { n } x _ i': '\\sum_{i=1}^{n}x_i',
      'E = m c ^ { 2 }': 'E=m c^{2}'
    };
    for (const [i, o] of Object.entries(cases)) ok(Latex.postProcess(i) === o, 'limpeza: ' + i + ' -> ' + Latex.postProcess(i));
  }

  // 10) Reconhecimento ponta a ponta com runtime simulado
  {
    const vocab = ['[PAD]', '[BOS]', '[EOS]', 'x', '^', '2'];
    const loaded = { manifest: M, vocab };
    let encodedDims = null, released = 0;
    const runtime = {
      async resize() { const sc = new Float32Array(32); sc[7] = 1; return sc; },
      async releaseResizer() { released++; },
      async encode(data, dims) { encodedDims = dims; return 'memory'; },
      async decodeStep(ids, mem) {
        if (mem !== 'memory') throw new Error('memória errada');
        const v = new Float32Array(6);
        const plan = [3, 4, 5, 2];
        v[plan[Math.min(ids.length - 1, plan.length - 1)]] = 5;
        return v;
      }
    };
    const out = await Latex.recognize(synth(1), loaded, runtime);
    ok(JSON.stringify(encodedDims) === '[1,1,64,256]', 'entrada do encoder com formato [1,1,H,W]');
    ok(out === 'x^2', 'texto da fórmula reconhecido (' + out + ')');
    ok(released === 1, 'redimensionador liberado antes do encoder');
  }

  // 11) Instalação
  {
    const mk = (sizes) => {
      const files = {};
      const man = { ...M, sizes: {}, sha256: {} };
      for (const f of M.files) {
        const buf = Buffer.alloc(sizes[f], f.length);
        files[f] = buf; man.sizes[f] = buf.length; man.sha256[f] = sha(buf);
      }
      return { files, man };
    };
    const { files, man } = mk({ 'image_resizer.onnx': 400, 'encoder.onnx': 500, 'decoder.onnx': 700, 'tokenizer.json': 100 });
    const BASE = 'https://exemplo.invalido/latex/';
    const fetchOk = async (u) => {
      const f = files[u.replace(BASE, '')];
      if (f === undefined) return new Response('', { status: 404 });
      return new Response(f, { status: 200 });
    };
    const cache = fakeCache();
    ok(!(await Latex.isInstalled(cache)), 'começa não instalado');
    const expected = 400 + 500 + 700 + 100;
    const progress = [];
    const total = await Latex.install(cache, fetchOk, (n) => progress.push(n), BASE, man);
    ok(total === expected, 'tamanho total dos arquivos (' + total + ')');
    ok(progress.length > 0 && progress[progress.length - 1] === expected && progress.every((v, i) => i === 0 || v >= progress[i - 1]), 'progresso cresce até o total');
    ok(await Latex.isInstalled(cache), 'instalado com manifesto e todos os arquivos');
    ok((await Latex.size(cache)) === expected, 'tamanho medido no cache');
    const tok = JSON.stringify({ model: { vocab: { '[PAD]': 0, x: 1 } } });
    await cache.put(Latex.path('tokenizer.json'), new Response(tok));
    const loaded = await Latex.load(cache);
    ok(loaded.manifest.encoder === 'encoder.onnx' && loaded.vocab[1] === 'x', 'manifesto e vocabulário carregados');
    await Latex.remove(cache);
    ok(!(await Latex.isInstalled(cache)) && cache._map.size === 0, 'remoção apaga manifesto e arquivos');

    // Falha no meio do download: nada gravado
    const cache2 = fakeCache();
    const partial = async (u) => (u.endsWith('decoder.onnx') ? new Response('', { status: 500 }) : fetchOk(u));
    let failed = false;
    try { await Latex.install(cache2, partial, null, BASE, man); } catch (e) { failed = /HTTP 500/.test(e.message); }
    ok(failed, 'arquivo com erro gera exceção clara');
    ok(cache2._map.size === 0, 'falha não deixa arquivos parciais no cache');

    // Conteúdo diferente do esperado (SHA-256) é recusado
    const cache3 = fakeCache();
    const tampered = async (u) => (u.endsWith('encoder.onnx') ? new Response(Buffer.alloc(500, 99)) : fetchOk(u));
    let mismatch = false;
    try { await Latex.install(cache3, tampered, null, BASE, man); } catch (e) { mismatch = /SHA-256/.test(e.message); }
    ok(mismatch && cache3._map.size === 0, 'arquivo adulterado é recusado e nada é gravado');

    // Primeira fonte falha, a segunda atende
    const cache4 = fakeCache();
    const B2 = 'https://segunda.invalido/latex/';
    const twoSources = async (u) => (u.startsWith(BASE) ? new Response('', { status: 403 }) : fetchOk(u.replace(B2, BASE)));
    const t4 = await Latex.install(cache4, twoSources, null, [BASE, B2], man);
    ok(t4 === expected && (await Latex.isInstalled(cache4)), 'se a primeira fonte falha, a seguinte é usada');

    // Manifesto inválido é recusado antes de qualquer download
    let hits = 0;
    let badM = false;
    try { await Latex.install(fakeCache(), async () => { hits++; return new Response('x'); }, null, BASE, { ...man, maxLen: undefined }); } catch (e) { badM = /incompleto/.test(e.message); }
    ok(badM && hits === 0, 'manifesto incompleto é recusado sem baixar nada');
  }

  console.log(`Testes da fórmula (LaTeX): ${passes} aprovados, ${fails} falhas`);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('ERRO INESPERADO:', e); process.exit(1); });
