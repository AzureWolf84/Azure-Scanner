global.self = {};
const Core = require('./core.js');
self.Core = Core;
const fs = require('fs');
const sent = [];
self.postMessage = (msg, transfer) => sent.push({ msg, transfer });
new Function('self', 'importScripts', fs.readFileSync('./worker.js', 'utf-8'))(self, () => {});
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }
const W = 1200, H = 900;
const img = new Uint8ClampedArray(W * H * 4);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const o = (y * W + x) * 4;
  const v = (x > 240 && x < 960 && y > 180 && y < 720) ? 236 : 35;
  img[o] = v; img[o + 1] = v; img[o + 2] = v; img[o + 3] = 255;
}
// 1) Redução mantém as proporções e o alfa
{
  const s = Core.downsample(img, W, H, 300);
  ok(s.w === 300 && s.h === 225, 'redução mantém a proporção');
  ok(s.data[3] === 255, 'alfa preenchido');
}
// 2) Detecção reduzida devolve cantos na escala da imagem original
{
  const list = Core.detectSmall(img, W, H, 360);
  ok(list.length > 0, 'detecção reduzida encontra a folha');
  // deve existir um candidato cujo canto superior esquerdo esteja perto do canto real (240, 180), na escala original
  const near = list.some((q) => Math.abs(q[0][0] - 240) < 40 && Math.abs(q[0][1] - 180) < 40);
  ok(near, 'canto superior esquerdo do candidato na escala original (perto de 240,180)');
}
// 3) Worker guarda a foto e processa nela (cacheRun) com o mesmo resultado do núcleo
{
  self.onmessage({ data: { id: 1, op: 'cachePut', cacheId: 'cap1', data: img, w: W, h: H } });
  const put = sent.pop();
  ok(put.msg.ok && put.msg.out.w === W && put.msg.out.h === H, 'foto guardada no worker');
  const quad = [[260, 200], [940, 200], [940, 700], [260, 700]];
  self.onmessage({ data: { id: 2, op: 'cacheRun', cacheId: 'cap1', fn: 'warp', args: [quad, 500], replace: false } });
  const r = sent.pop();
  const direct = Core.warp(img, W, H, quad, 500);
  ok(r.msg.ok && r.msg.out.w === direct.w && r.msg.out.h === direct.h, 'recorte no worker tem a mesma dimensão do núcleo');
  ok(JSON.stringify(Array.from(r.msg.out.data.slice(0, 64))) === JSON.stringify(Array.from(direct.data.slice(0, 64))), 'recorte no worker tem os mesmos pixels');
}
// 4) Girar a foto guardada troca a imagem do worker sem devolver os pixels
{
  self.onmessage({ data: { id: 3, op: 'cacheRun', cacheId: 'cap1', fn: 'rotate90', args: [1], replace: true } });
  const r = sent.pop();
  ok(r.msg.ok && r.msg.out.w === H && r.msg.out.h === W, 'rotação troca largura e altura');
  ok(r.msg.out.data === undefined, 'rotação não devolve os pixels para a thread principal');
}
// 5) Foto ausente vira erro controlado
{
  self.onmessage({ data: { id: 4, op: 'cacheRun', cacheId: 'nao-existe', fn: 'warp', args: [[[0,0],[1,0],[1,1],[0,1]], 100], replace: false } });
  const r = sent.pop();
  ok(r.msg.ok === false && /não está mais disponível/.test(r.msg.error), 'foto ausente responde erro controlado');
}
// 6) Descartar libera a foto
{
  self.onmessage({ data: { id: 5, op: 'cacheDrop', cacheId: 'cap1' } });
  sent.pop();
  self.onmessage({ data: { id: 6, op: 'cacheRun', cacheId: 'cap1', fn: 'warp', args: [[[0,0],[1,0],[1,1],[0,1]], 100], replace: false } });
  ok(sent.pop().msg.ok === false, 'foto descartada não está mais no worker');
}
console.log(`Testes da Etapa 27 (captura sem pausa): ${passes} aprovados, ${fails} falhas`);
process.exit(fails ? 1 : 0);
