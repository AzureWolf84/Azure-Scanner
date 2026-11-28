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
// 6) Classificação de câmeras pelo rótulo
{
  ok(Core.describeCamera('camera2 2, macro', 1).kind === 'macro', 'rótulo com "macro" vira macro');
  ok(Core.describeCamera('Ultra Wide Camera', 2).kind === 'ultrawide', 'rótulo com "ultra wide" vira ultra-grande-angular');
  ok(Core.describeCamera('Front Camera', 3).kind === 'front', 'rótulo frontal');
  ok(Core.describeCamera('', 0).kind === 'main' && Core.describeCamera('', 0).name === 'Câmera 1', 'sem rótulo: principal com nome genérico');
}

console.log(`Testes da Etapa 7 (câmera): ${passes} aprovados, ${fails} falhas`);
process.exit(fails ? 1 : 0);
