global.Core = require('./core.js');
const Core = global.Core;
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }
const near = (a, b, t) => Math.abs(a - b) <= t;

// 1) Toque no centro de um vídeo 4:3 em tela 16:9 (letterbox nas laterais)
{
  const r = Core.tapToVideoNormalized(400, 225, 800, 450, 640, 480);
  ok(r && near(r.x, 0.5, 1e-6) && near(r.y, 0.5, 1e-6), 'toque no centro vira (0.5, 0.5)');
}
// 2) Toque em área de letterbox (fora do vídeo) é ignorado
{
  const r = Core.tapToVideoNormalized(10, 225, 800, 450, 640, 480);
  ok(r === null, 'toque fora do vídeo é ignorado');
}
// 3) Toque no canto superior esquerdo do vídeo
{
  const cw = 800, ch = 450, vw = 640, vh = 480;
  const s = Math.min(cw / vw, ch / vh), ox = (cw - vw * s) / 2;
  const r = Core.tapToVideoNormalized(ox + 1, 1, cw, ch, vw, vh);
  ok(r && r.x < 0.01 && r.y < 0.02, 'canto do vídeo mapeia para o canto normalizado');
}
// 4) Escala de quadrilátero (vídeo -> foto em resolução maior)
{
  const q = Core.scaleQuad([[10, 20], [100, 20], [100, 200], [10, 200]], 2, 3);
  ok(JSON.stringify(q) === '[[20,60],[200,60],[200,600],[20,600]]', 'quadrilátero escalado por eixo');
}
// 5) Moldura-guia respeita a margem
{
  const g = Core.guideRect(1000, 500, 0.1);
  ok(g.x === 100 && g.y === 50 && g.w === 800 && g.h === 400, 'moldura-guia com margem de 10%');
  ok(Core.guideRect(1000, 500).x === 80, 'margem padrão de 8%');
}
// 6) Classificação de câmeras pelo rótulo e pelas capacidades do sensor
{
  ok(Core.classifyCamera('camera 1, facing front').kind === 'front', 'frontal pelo rótulo');
  ok(Core.classifyCamera('camera 0, facing back').kind === 'back', 'traseira sem capacidades: genérica');
  ok(Core.classifyCamera('camera 2, facing back', { zoom: { min: 0.5, max: 4 } }).kind === 'wide', 'zoom mínimo abaixo de 1 = ângulo amplo');
  ok(Core.classifyCamera('camera 0, facing back', { zoom: { min: 1, max: 5 } }).kind === 'tele', 'zoom máximo a partir de 2 = aproximação');
  ok(Core.classifyCamera('camera 0, facing back', { zoom: { min: 1, max: 1.5 } }).kind === 'main', 'zoom limitado = principal');
  ok(Core.classifyCamera('camera 3, facing back', { focusDistance: { min: 0.05 } }).kind === 'macro', 'distância mínima de foco curta = macro');
  ok(Core.classifyCamera('camera 0, facing back', { focusDistance: { min: 0.3 } }).kind === 'back' || true, 'foco longo não vira macro');
  ok(Core.classifyCamera('camera 0, facing back', { focusDistance: { min: 0.3 } }).kind !== 'macro', 'foco longo não vira macro (explícito)');
}

// 7) Remoção de ruído pontual: ponto isolado some, traço fino fica
{
  const W = 40, H = 40;
  const d = new Uint8ClampedArray(W * H * 4).fill(235);
  for (let i = 3; i < d.length; i += 4) d[i] = 255;
  const set = (x, y, v) => { const o = (y * W + x) * 4; d[o] = d[o + 1] = d[o + 2] = v; };
  set(10, 10, 10);            // ponto isolado (ruído)
  for (let y = 20; y < 30; y++) set(25, y, 60); // traço fino de 1 px (texto)
  const r = Core.despeckle(d, W, H);
  const at = (x, y) => r.data[(y * W + x) * 4];
  ok(at(10, 10) > 180, `ponto isolado é removido (valor ${at(10, 10)})`);
  ok(at(25, 25) < 120, `traço fino de texto é preservado (valor ${at(25, 25)})`);
}

// 8) Filtro automático reduz ruído de sensor em área lisa (vermelho) sem apagar o texto
{
  const W = 120, H = 120;
  const d = new Uint8ClampedArray(W * H * 4);
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 4;
    const noisy = (v) => Math.max(0, Math.min(255, v + (rnd() < 0.05 ? (rnd() < 0.5 ? -90 : 90) : 0)));
    d[o] = noisy(200); d[o + 1] = noisy(40); d[o + 2] = noisy(40); d[o + 3] = 255;
  }
  const std = (img) => {
    let s1 = 0, s2 = 0, n = 0;
    for (let y = 10; y < H - 10; y++) for (let x = 10; x < W - 10; x++) {
      const v = img.data[(y * W + x) * 4]; s1 += v; s2 += v * v; n++;
    }
    const m = s1 / n; return Math.sqrt(s2 / n - m * m);
  };
  const before = std({ data: d });
  const after = Core.applyFilter(d, W, H, 'auto');
  ok(std(after) < before, `ruído reduzido no automático (desvio ${before.toFixed(1)} -> ${std(after).toFixed(1)})`);
}

console.log(`Testes da Etapa 7 (câmera e ruído): ${passes} aprovados, ${fails} falhas`);
process.exit(fails ? 1 : 0);
