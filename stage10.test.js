global.Core = require('./core.js');
const Core = global.Core;
const fs = require('fs');
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }

// 1) Margens escuras são recortadas; papel claro é preservado
{
  const W = 200, H = 160;
  const d = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const dark = x < 10 || x >= W - 10 || y < 8 || y >= H - 8;
    const v = dark ? 20 : 240, o = (y * W + x) * 4; d[o] = d[o + 1] = d[o + 2] = v; d[o + 3] = 255;
  }
  const t = Core.trimMargins(d, W, H, 0.2);
  ok(t.w === W - 20 && t.h === H - 16, `margens escuras recortadas (${t.w}x${t.h})`);
  const clean = new Uint8ClampedArray(W * H * 4).fill(240);
  const k = Core.trimMargins(clean, W, H, 0.2);
  ok(k.w === W && k.h === H, 'papel claro nas bordas não é recortado');
  // limite de 8%: não come mais que a fração máxima
  const dark = new Uint8ClampedArray(W * H * 4).fill(10);
  const lim = Core.trimMargins(dark, W, H, 0.08);
  ok(lim.w >= W - 2 * Math.floor(W * 0.08) && lim.h >= H - 2 * Math.floor(H * 0.08), 'recorte nunca passa do limite de 8%');
}

// 2) Remoção de pele: pixel de pele vira a cor do papel vizinho
{
  const W = 60, H = 60;
  const d = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < d.length; i += 4) { d[i] = 235; d[i + 1] = 235; d[i + 2] = 230; d[i + 3] = 255; }
  // dedo entrando pela borda esquerda da página
  for (let y = 20; y < 40; y++) for (let x = 0; x < 20; x++) { const o = (y * W + x) * 4; d[o] = 225; d[o + 1] = 160; d[o + 2] = 120; }
  const r = Core.removeSkin(d, W, H);
  const o = (30 * W + 10) * 4;
  ok(r.skinPixels > 0, 'pele detectada na região');
  ok(r.data[o] > 200 && r.data[o + 1] > 200, `pele trocada pela cor do papel (${r.data[o]},${r.data[o + 1]})`);
  const p = (5 * W + 5) * 4;
  ok(r.data[p] === 235, 'papel fora da região permanece igual');
}
// 2b) Região bege no meio da página (cartão, papel envelhecido) com ruído não é tocada
{
  const W = 120, H = 120; const d = new Uint8ClampedArray(W * H * 4);
  let s = 5; const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const card = x > 15 && x < 105 && y > 15 && y < 105;
    const o = (y * W + x) * 4, nz = () => (rnd() - 0.5) * 24;
    d[o] = (card ? 214 : 238) + nz(); d[o + 1] = (card ? 206 : 236) + nz(); d[o + 2] = (card ? 184 : 245) + nz(); d[o + 3] = 255;
  }
  const r = Core.removeSkin(d, W, H);
  ok(r.skinPixels === 0 && r.data.every((v, i) => v === d[i]), 'cartão bege no meio da página fica intacto');
}
// 3) Papel sem pele não muda
{
  const W = 40, H = 40; const d = new Uint8ClampedArray(W * H * 4).fill(230);
  for (let i = 3; i < d.length; i += 4) d[i] = 255;
  const r = Core.removeSkin(d, W, H);
  ok(r.skinPixels === 0 && r.data.every((v, i) => v === d[i]), 'imagem sem pele fica idêntica');
}

// 4) Perfis de PDF com ordem de qualidade
{
  const P = Core.PDF_PROFILES;
  ok(P.leve.maxSide < P.padrao.maxSide && P.padrao.maxSide < P.impressao.maxSide, 'perfis: leve < padrão < impressão em resolução');
  ok(P.leve.quality < P.padrao.quality && P.padrao.quality < P.impressao.quality, 'perfis: qualidade crescente');
}

// 5) Lixeira: expira após 30 dias, mantém o que está dentro do prazo
{
  const now = Date.now(), day = 24 * 3600 * 1000;
  const docs = [
    { id: 'a', deletedAt: now - 31 * day },
    { id: 'b', deletedAt: now - 5 * day },
    { id: 'c' }
  ];
  const ids = Core.expiredTrashIds(docs, now, 30);
  ok(JSON.stringify(ids) === '["a"]', 'só o item com mais de 30 dias é removido');
}

// 6) ZIP: assinaturas e contagem corretas
{
  const enc = new TextEncoder();
  const z = Core.buildZip([{ name: 'a.txt', data: enc.encode('olá') }, { name: 'pasta-nao/b.txt', data: enc.encode('mundo') }]);
  const dv = new DataView(z.buffer);
  ok(dv.getUint32(0, true) === 0x04034b50, 'assinatura do primeiro cabeçalho local');
  const eocd = z.length - 22;
  ok(dv.getUint32(eocd, true) === 0x06054b50, 'fim do diretório central no final');
  ok(dv.getUint16(eocd + 8, true) === 2, 'duas entradas no diretório');
  fs.writeFileSync(require('path').join(require('os').tmpdir(), 'teste.zip'), Buffer.from(z));
}

console.log(`Testes da Etapa 10 (margens, pele, PDF, lixeira, ZIP): ${passes} aprovados, ${fails} falhas`);
process.exit(fails ? 1 : 0);
