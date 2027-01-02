/* Testes da leitura de placas (parte pura) e, se o ONNX Runtime estiver instalado no Node, dos modelos. */
const fs = require('fs');
const crypto = require('crypto');
const Plate = require('./plate.js');
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }

// 1) Formatos e conversão oficial entre antiga e Mercosul
ok(Plate.kind('ABC-1234') === 'antiga', 'antiga com hífen');
ok(Plate.kind('abc1d23') === 'mercosul', 'Mercosul em minúsculas');
ok(Plate.kind('ABC12345') === null && Plate.kind('AB1234') === null && Plate.kind('1BC1234') === null, 'formatos inválidos');
ok(Plate.format('abc1234') === 'ABC-1234' && Plate.format('abc1d23') === 'ABC1D23', 'formatação');
ok(Plate.toMercosul('ABC-1234') === 'ABC1C34', '2º número vira letra (2 = C)');
ok(Plate.toMercosul('XYZ9087') === 'XYZ9A87' && Plate.toMercosul('XYZ9987') === 'XYZ9J87', '0 = A e 9 = J');
ok(Plate.toAntiga('ABC1C34') === 'ABC1234', 'volta para a antiga');
ok(Plate.toAntiga('ABC1K34') === null, 'K a Z na 5ª posição não têm antiga');
ok(Plate.equivalent('ABC1C34') === 'ABC1234' && Plate.equivalent('ABC1234') === 'ABC1C34', 'equivalente nos dois sentidos');
ok(Plate.toMercosul('ABC1D23') === null && Plate.toAntiga('ABC1234') === null, 'sem conversão do formato errado');

// 2) Decodificação com as regras das placas brasileiras
const A = Plate.ALPHABET, S = Plate.SLOTS;
function probsFor(slots) { // slots: [{c: prob, ...}] por posição; o restante da massa vai para o vazio
  const p = new Float32Array(S * A.length);
  for (let s = 0; s < S; s++) {
    const d = slots[s] || { _: 1 };
    let sum = 0;
    for (const [c, v] of Object.entries(d)) { p[s * A.length + A.indexOf(c)] = v; sum += v; }
    if (sum < 1) p[s * A.length + A.indexOf('_')] += 1 - sum;
  }
  return p;
}
{
  // leitura bruta "0BC1234": a 1ª posição é letra, então O (2ª opção do modelo) ganha
  const d = Plate.decode(probsFor([{ 0: 0.7, O: 0.25 }, { B: 0.9 }, { C: 0.9 }, { 1: 0.9 }, { 2: 0.9 }, { 3: 0.9 }, { 4: 0.9 }]));
  ok(d.raw === '0BC1234', 'leitura bruta sem regras');
  ok(d.best.plate === 'OBC1234' && d.best.kind === 'antiga', 'posição de letra corrige 0 -> O');
  ok(d.best.changed === 1, 'conta 1 correção');
  ok(d.options.length === 2 && d.options[1].kind === 'mercosul', 'as duas opções de formato');
}
{
  // Mercosul: 5ª posição é letra; o modelo acha "8" mais provável que "B"
  const d = Plate.decode(probsFor([{ R: 0.95 }, { I: 0.6, 1: 0.35 }, { O: 0.9 }, { 2: 0.9 }, { 8: 0.5, B: 0.45 }, { 1: 0.9 }, { 9: 0.9 }]));
  ok(d.options.some((o) => o.plate === 'RIO2B19' && o.kind === 'mercosul'), 'opção Mercosul com B na 5ª posição');
  ok(d.best.plate === 'RIO2819', 'sem pista visual, fica a mais provável (antiga)');
  const v = Plate.applyBand(JSON.parse(JSON.stringify(d)), 0.4);
  ok(v.best.plate === 'RIO2B19' && v.byBand, 'faixa azul decide pelo Mercosul');
  const n = Plate.applyBand(JSON.parse(JSON.stringify(d)), 0.02);
  ok(n.best.plate === 'RIO2819' && !n.byBand, 'sem faixa azul não muda');
}
{
  // 8 caracteres lidos: as posições 8 a 10 precisam ficar vazias, então a confiança cai
  const d = Plate.decode(probsFor([{ A: 1 }, { B: 1 }, { C: 1 }, { 1: 1 }, { 2: 1 }, { 3: 1 }, { 4: 1 }, { 5: 0.9 }]));
  ok(d.raw === 'ABC12345' && d.best.conf < 0.2, 'caractere sobrando derruba a confiança');
}

// 3) Correção em texto livre (OCR comum ou digitado)
{
  const c = Plate.fromText('Placa: ABC-1Z34 Renavam 00123456789');
  ok(c[0] && c[0].plate === 'ABC1Z34' && c[0].kind === 'mercosul' && c[0].fixes === 0, 'Mercosul com separador');
  ok(c.some((x) => x.plate === 'ABC1234' && x.fixes === 1), 'alternativa antiga com Z -> 2');
  const f = Plate.fromText('8RA-2O19');
  ok(f[0].plate === 'BRA2O19' && f[0].fixes === 1 && f.some((x) => x.plate === 'BRA2019' && x.fixes === 2), 'corrige 8 -> B pela posição e oferece O -> 0 (antiga) como alternativa');
  ok(Plate.fromText('nada aqui').length === 0, 'texto sem placa');
  ok(Plate.fromText('ABC1234', 0).every((x) => x.fixes === 0), 'limite de correções');
}

// 4) Imagem: redimensionamento, recorte, letterbox e faixa azul
function solid(w, h, rgb) { const d = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < w * h; i++) d.set([...rgb, 255], i * 4); return { data: d, width: w, height: h }; }
{
  const r = Plate.resize(solid(300, 100, [10, 200, 30]), 128, 64);
  ok(r.width === 128 && r.height === 64 && r.data[0] === 10 && r.data[1] === 200 && r.data[2] === 30, 'redimensionamento preserva a cor');
  const big = Plate.resize(solid(4000, 3000, [120, 120, 120]), 512, 384);
  ok(big.data[(200 * 512 + 100) * 4] === 120, 'redução grande (área + bilinear)');
  const c = Plate.crop(solid(50, 40, [1, 2, 3]), -5, 10, 30, 100);
  ok(c.width === 30 && c.height === 30, 'recorte limitado à imagem');
  const lb = Plate.letterbox(solid(1000, 500, [255, 0, 0]), 512);
  ok(lb.ratio === 0.512 && lb.padX === 0 && lb.padY === 128, 'letterbox: escala e faixas');
  ok(Math.abs(lb.tensor[0] - 114 / 255) < 1e-6 && lb.tensor[256 * 512 + 256] === 1, 'letterbox: cinza 114 nas faixas e RGB 0..1');
  const det = [0, 100, 228, 200, 268, 0, 0.9, 0, 10, 10, 11, 11, 0, 0.8, 0, 0, 0, 50, 50, 0, 0.1];
  const boxes = Plate.parseDetections(det, lb, 1000, 500);
  ok(boxes.length === 1 && Math.round(boxes[0].x0) === 195 && Math.round(boxes[0].y0) === 195, 'caixa volta para a foto original; descarta nota baixa e caixa minúscula');
  const inp = Plate.ocrInput(solid(200, 60, [9, 8, 7]));
  ok(inp.length === 128 * 64 * 3 && inp[0] === 9 && inp[2] === 7, 'entrada do leitor 128x64 RGB');
  const merc = solid(200, 60, [245, 245, 245]);
  for (let y = 0; y < 14; y++) for (let x = 0; x < 200; x++) merc.data.set([0, 51, 153], (y * 200 + x) * 4);
  ok(Plate.blueBand(merc) > 0.5, 'faixa azul detectada');
  ok(Plate.blueBand(solid(200, 60, [200, 202, 205])) === 0, 'placa cinza sem faixa azul');
}

// 5) Registro de placas
{
  const r = Plate.sanitizeRecord({ plate: 'abc-1234', marca: '  Volkswagen ', modelo: 'Gol\u0000', ano: '2010/2011', cor: 'Prata', nota: 'x'.repeat(500) }, 1000);
  ok(r && r.plate === 'ABC1234' && r.marca === 'Volkswagen' && r.modelo === 'Gol' && r.ano === '2010/2011' && r.nota.length === 300, 'registro limpo');
  ok(Plate.sanitizeRecord({ plate: 'XX' }) === null, 'placa inválida recusada');
  ok(Plate.sanitizeRecord({ plate: 'ABC1234', ano: '<script>' }).ano === '', 'ano só com números');
  ok(!Plate.sanitizeRecord({ plate: 'ABC1234', thumb: 'javascript:alert(1)' }).thumb, 'miniatura só JPEG em data URL');
  const a = Plate.sanitizeRecord({ id: 'pl_a', plate: 'ABC1234' }), b = Plate.sanitizeRecord({ id: 'pl_b', plate: 'XYZ1D23', marca: 'Fiat' });
  const m = Plate.mergeRecords([a], [{ id: 'pl_a', plate: 'QQQ1111' }, b, { plate: 'lixo' }]);
  ok(m.added === 1 && m.records.length === 2 && m.records[0].plate === 'ABC1234', 'restauração não sobrescreve e ignora inválidas');
  ok(Plate.search(m.records, 'abc1c34').length === 1, 'busca pelo equivalente Mercosul');
  ok(Plate.search(m.records, 'fiat')[0].plate === 'XYZ1D23', 'busca pela marca');
  const csv = Plate.toCsv([{ plate: 'ABC1234', marca: '=CMD()', modelo: 'Gol; 1.0', ano: '', cor: '', nota: '', createdAt: 0, updatedAt: 0 }]);
  ok(csv.startsWith('\uFEFFPlaca;') && csv.includes("'=CMD()") && csv.includes('"Gol; 1.0"') && csv.includes('ABC1C34'), 'CSV seguro com equivalente');
}

// 6) Modelos publicados: arquivo conferido e leitura de ponta a ponta (se o onnxruntime-web existir no Node)
{
  const want = {
    'plate-det.onnx': '746fdd358ec110418775d7c9d8d07910d48b1a21471f92bf4421f6510d6daade',
    'plate-ocr.onnx': '384bbbd2cea3ef54761d3df70822ef3a349ee1a112aeafddbe0e3ba06bc6e47b'
  };
  for (const [f, h] of Object.entries(want)) {
    const have = crypto.createHash('sha256').update(fs.readFileSync(__dirname + '/' + f)).digest('hex');
    ok(have === h, f + ' confere com o SHA-256 registrado');
  }
  const notices = fs.readFileSync(__dirname + '/THIRD-PARTY-NOTICES.txt', 'utf-8');
  ok(notices.includes(want['plate-det.onnx']) && notices.includes(want['plate-ocr.onnx']), 'avisos de terceiros citam os modelos');
}

// 8) Leitura ao vivo: confirmação por repetição, ritmo das análises e moldura na tela
{
  const f = (plate, conf, score) => [{ box: { x0: 10, y0: 20, x1: 110, y1: 50 }, score: score == null ? 0.9 : score, read: { best: { plate, conf, kind: 'mercosul' }, options: [] } }];
  const tr = Plate.createTracker({ window: 6, hits: 3, minConf: 0.5, cooldownMs: 5000 });
  ok(tr.push([], 0).state === 'searching', 'sem placa: procurando');
  ok(tr.push(f('ABC1D23', 0.9), 100).state === 'candidate', '1ª leitura: candidata');
  ok(tr.push(f('ABC1D28', 0.7), 200).state === 'candidate', 'leitura diferente não confirma');
  const c2 = tr.push(f('ABC1D23', 0.8), 300);
  ok(c2.state === 'candidate' && c2.hits === 2 && c2.plate === 'ABC1D23', '2 de 3');
  const c3 = tr.push(f('ABC1D23', 0.95), 400);
  ok(c3.state === 'confirmed' && c3.plate === 'ABC1D23' && c3.hits === 3 && Math.abs(c3.conf - (0.9 + 0.8 + 0.95) / 3) < 1e-9, 'confirma na 3ª repetição, com a confiança média');
  ok(tr.push(f('ABC1D23', 0.9), 500).state === 'seen', 'mesma placa em espera não confirma de novo');
  ok(tr.push(f('KLM2B45', 0.9), 600).state === 'candidate', 'outra placa recomeça a contagem');
  const t2 = Plate.createTracker({ hits: 3, cooldownMs: 1000 });
  [0, 1, 2].forEach((i) => t2.push(f('XYZ9A87', 0.9), i));
  ok(t2.push(f('XYZ9A87', 0.9), 5000).state === 'candidate', 'espera vencida: pode ler de novo');
  const t3 = Plate.createTracker({ hits: 3 });
  [0, 1, 2, 3].forEach((i) => t3.push(f('QWE1R23', 0.3), i));
  ok(t3.push(f('QWE1R23', 0.3), 5).state === 'searching', 'confiança baixa nunca confirma');
  const t4 = Plate.createTracker({ hits: 3, minScore: 0.35 });
  [0, 1, 2].forEach((i) => t4.push(f('QWE1R23', 0.9, 0.1), i));
  ok(t4.push(f('QWE1R23', 0.9, 0.1), 5).state === 'searching', 'detecção fraca nunca confirma');
  const t5 = Plate.createTracker({ window: 4, hits: 3 });
  t5.push(f('AAA1A11', 0.9), 0); t5.push([], 1); t5.push([], 2); t5.push([], 3);
  ok(t5.push(f('AAA1A11', 0.9), 4).hits === 1, 'leituras antigas saem da janela');
  ok(Plate.liveDelay(100, 3, 150) === 233 && Plate.liveDelay(500, 3, 150) === 150, 'no máximo 3 análises por segundo, com folga mínima');
  ok(Plate.LIVE.FPS <= 3 && Plate.LIVE.IDLE_MS >= 30000, 'limites de bateria');
  const r = Plate.coverRect({ x0: 640, y0: 360, x1: 960, y1: 450 }, 1280, 720, 400, 800);
  ok(Math.abs(r.x - (640 * 800 / 720 - (1280 * 800 / 720 - 400) / 2)) < 1e-6 && Math.abs(r.w - 320 * 800 / 720) < 1e-6 && r.y === 400, 'moldura acompanha o vídeo em tela cheia (cover)');
}

(async () => {
  // 7) Backup: as placas vão no manifesto e voltam na restauração; backup sem placas continua igual
  {
    const Backup = require('./backup.js'), Core = require('./core.js');
    const plates = [Plate.sanitizeRecord({ id: 'pl_x1', plate: 'ABC1D23', marca: 'Fiat', modelo: 'Argo' }, 5)];
    const built = await Backup.build([], { plates, now: 0 });
    ok(built.manifest.plates && built.manifest.plates.length === 1 && built.manifest.count === 0, 'manifesto leva as placas mesmo sem documentos');
    const plan = await Backup.plan(Core.buildZip(built.files), []);
    ok(plan.plates.length === 1 && plan.plates[0].marca === 'Fiat', 'restauração devolve as placas');
    const m = Plate.mergeRecords([], plan.plates);
    ok(m.added === 1 && m.records[0].plate === 'ABC1D23', 'placas restauradas passam pela validação');
    const enc = await Backup.plan(await Backup.encrypt(Core.buildZip(built.files), 'senha-forte-1', { iterations: 1000 }), [], 'senha-forte-1').catch((e) => e);
    ok(!(enc instanceof Error) && enc.plates && enc.plates.length === 1, 'backup cifrado também leva as placas ' + (enc.message || ''));
    const plain = await Backup.build([], { now: 0 });
    ok(!('plates' in plain.manifest), 'sem placas, manifesto igual ao anterior');
  }
  let ort = null;
  try { ort = require(process.env.ORT_NODE || 'onnxruntime-web'); } catch (e) { /* opcional */ }
  if (ort) {
    ort.env.wasm.numThreads = 1;
    const rt = await Plate.createRuntime(ort, (f) => fs.readFileSync(__dirname + '/' + f.replace('./', '')));
    // placa sintética: fundo branco, faixa azul e "ABC1D23" desenhado em blocos não existe aqui;
    // o teste de ponta a ponta com fotos fica no roteiro de testes (TESTES-APARELHO.md). Aqui só conferimos que roda.
    const r = await Plate.read(rt, solid(640, 480, [128, 128, 128]));
    ok(Array.isArray(r), 'modelos carregam e rodam no ONNX Runtime 1.14');
    let dets = 0; const det0 = rt.det.run.bind(rt.det); rt.det.run = (x) => { dets++; return det0(x); };
    await Plate.read(rt, solid(640, 480, [128, 128, 128]), { live: true });
    ok(dets === 1, 'ao vivo: uma só detecção por quadro, sem buscas extras');
  }
  console.log('Testes de placas: ' + passes + ' aprovados, ' + fails + ' falhas');
  if (fails) process.exitCode = 1;
})();
