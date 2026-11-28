global.Core = require('./core.js');
const Identity = require('./identity.js');
const Core = global.Core;
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }
const subtle = globalThis.crypto.subtle;

(async () => {
  // ---------- 1. Payload: empacotamento ----------
  {
    const meta = { name: 'RG João', createdAt: 123 };
    const pdf = new Uint8Array([37, 80, 68, 70, 1, 2, 3]);
    const packed = Identity.packPayload(meta, pdf);
    const { meta: m2, pdf: p2 } = Identity.unpackPayload(packed);
    ok(m2.name === 'RG João' && m2.createdAt === 123, 'metadados preservados no empacotamento');
    ok(p2.length === pdf.length && p2.every((v, i) => v === pdf[i]), 'PDF preservado no empacotamento');
    let rejected = false;
    try { Identity.unpackPayload(new Uint8Array([0, 0])); } catch (e) { rejected = true; }
    ok(rejected, 'payload truncado é recusado');
    const bad = new Uint8Array(8); new DataView(bad.buffer).setUint32(0, 999999);
    let rejected2 = false;
    try { Identity.unpackPayload(bad); } catch (e) { rejected2 = true; }
    ok(rejected2, 'tamanho de metadados absurdo é recusado');
  }

  // ---------- 2. Cifragem AES-GCM com chave derivada do PRF ----------
  const prfSecret = new Uint8Array(32).map((_, i) => (i * 7 + 3) & 0xff);
  const key = await Identity.deriveKey(subtle, prfSecret);
  const plain = Identity.packPayload({ name: 'CNH Maria', createdAt: 1 }, new Uint8Array([9, 8, 7, 6]));
  const enc1 = await Identity.encrypt(subtle, key, plain);
  const enc2 = await Identity.encrypt(subtle, key, plain);
  ok(enc1.length === plain.length + 12 + 16, 'cifrado = IV (12) + texto + tag (16)');
  ok(!Buffer.from(enc1).includes(Buffer.from('CNH Maria')), 'nome não aparece em texto claro');
  ok(Buffer.from(enc1).toString('hex') !== Buffer.from(enc2).toString('hex'), 'IV aleatório: cifras diferentes para o mesmo texto');
  const dec = await Identity.decrypt(subtle, key, enc1);
  ok(Buffer.from(dec).equals(Buffer.from(plain)), 'decifragem recupera o texto original');

  const wrongKey = await Identity.deriveKey(subtle, new Uint8Array(32).fill(1));
  let wrongFails = false;
  try { await Identity.decrypt(subtle, wrongKey, enc1); } catch (e) { wrongFails = true; }
  ok(wrongFails, 'chave errada não decifra');

  const tampered = new Uint8Array(enc1); tampered[20] ^= 0x01;
  let tamperFails = false;
  try { await Identity.decrypt(subtle, key, tampered); } catch (e) { tamperFails = true; }
  ok(tamperFails, 'adulteração do texto cifrado é detectada (GCM)');

  let shortFails = false;
  try { await Identity.deriveKey(subtle, new Uint8Array(4)); } catch (e) { shortFails = true; }
  ok(shortFails, 'segredo PRF curto é recusado');

  // ---------- 3. WebAuthn simulado ----------
  const calls = [];
  const fakeCred = {
    rawId: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer,
    getClientExtensionResults: () => ({ prf: { enabled: true } })
  };
  // Autenticador simulado: segredo PRF determinístico a partir do salt pedido
  const prfFromSalt = (salt) => {
    const out = new Uint8Array(32);
    for (let i = 0; i < 32; i++) out[i] = (salt[i % salt.length] ^ (i * 13)) & 0xff;
    return out.buffer;
  };
  const credentials = {
    async create(opts) {
      calls.push({ op: 'create', opts });
      return fakeCred;
    },
    async get(opts) {
      calls.push({ op: 'get', opts });
      const salt = new Uint8Array(opts.publicKey.extensions.prf.eval.first);
      return {
        getClientExtensionResults: () => ({ prf: { results: { first: prfFromSalt(salt) } } })
      };
    }
  };

  // Cadastro: opções exigidas
  const reg = await Identity.register(credentials);
  const co = calls[0].opts.publicKey;
  ok(co.authenticatorSelection.authenticatorAttachment === 'platform', 'cadastro usa autenticador da plataforma');
  ok(co.authenticatorSelection.userVerification === 'required', 'cadastro exige verificação do usuário (biometria/PIN)');
  ok(co.extensions.prf && co.extensions.prf.eval.first.byteLength === 32, 'cadastro pede PRF com salt de 32 bytes');
  ok(co.pubKeyCredParams.some((p) => p.alg === -7), 'algoritmo ES256 disponível');
  ok(typeof reg.credentialId === 'string' && typeof reg.prfSalt === 'string', 'cadastro devolve id e salt em base64');
  ok(Identity.unb64(reg.credentialId).length === 8, 'id da credencial preservado');

  // Desbloqueio: exige biometria e usa o salt salvo
  const seg = await Identity.unlock(credentials, reg);
  const go = calls[1].opts.publicKey;
  ok(go.userVerification === 'required', 'desbloqueio exige verificação do usuário');
  ok(go.allowCredentials[0].id.byteLength === 8, 'desbloqueio aponta para a credencial cadastrada');
  ok(Buffer.from(go.extensions.prf.eval.first).equals(Buffer.from(Identity.unb64(reg.prfSalt))), 'desbloqueio usa o mesmo salt PRF');
  ok(seg.length === 32, 'segredo PRF de 32 bytes devolvido');

  // Fluxo completo: desbloquear, cifrar, reabrir com nova autenticação e decifrar
  const k1 = await Identity.deriveKey(subtle, seg);
  const sealed = await Identity.encrypt(subtle, k1, plain);
  const seg2 = await Identity.unlock(credentials, reg);
  const k2 = await Identity.deriveKey(subtle, seg2);
  const opened = Identity.unpackPayload(await Identity.decrypt(subtle, k2, sealed));
  ok(opened.meta.name === 'CNH Maria', 'após nova biometria, o documento abre');

  // PRF ausente: erro específico (o app não salva sem proteção reforçada)
  const noPrf = { async get() { return { getClientExtensionResults: () => ({}) }; } };
  let prfErr = null;
  try { await Identity.unlock(noPrf, reg); } catch (e) { prfErr = e; }
  ok(prfErr && prfErr.code === Identity.ERR_PRF, 'sem PRF: erro específico PRF_UNSUPPORTED');

  // Cancelamentos
  const cancelCreate = { async create() { return null; } };
  let c1 = false; try { await Identity.register(cancelCreate); } catch (e) { c1 = /cancelado/.test(e.message); }
  ok(c1, 'cadastro cancelado gera erro claro');
  const cancelGet = { async get() { return null; } };
  let c2 = false; try { await Identity.unlock(cancelGet, reg); } catch (e) { c2 = /cancelada/.test(e.message); }
  ok(c2, 'autenticação cancelada gera erro claro');

  // Suporte ao WebAuthn
  ok(!Identity.isSupported({}), 'sem WebAuthn, suporte = falso');
  ok(Identity.isSupported({ PublicKeyCredential: function () {}, navigator: { credentials: {} } }), 'com WebAuthn, suporte = verdadeiro');

  // ---------- 4. Composição frente e verso ----------
  const front = { w: 100, h: 60, data: new Uint8ClampedArray(100 * 60 * 4) };
  const back = { w: 100, h: 60, data: new Uint8ClampedArray(100 * 60 * 4) };
  for (let i = 0; i < front.data.length; i += 4) { front.data[i] = 10; front.data[i + 1] = 20; front.data[i + 2] = 30; front.data[i + 3] = 255; }
  for (let i = 0; i < back.data.length; i += 4) { back.data[i] = 200; back.data[i + 1] = 210; back.data[i + 2] = 220; back.data[i + 3] = 255; }
  const sheet = Core.composeIdentitySheet(front, back, 10);
  ok(sheet.w === 120 && sheet.h === 150, `dimensões da página (${sheet.w}x${sheet.h})`);
  const px = (x, y) => { const o = (y * sheet.w + x) * 4; return [sheet.data[o], sheet.data[o + 1], sheet.data[o + 2]]; };
  ok(JSON.stringify(px(0, 0)) === '[255,255,255]', 'fundo branco');
  ok(JSON.stringify(px(10, 10)) === '[10,20,30]', 'frente posicionada na margem superior');
  ok(JSON.stringify(px(10, 80)) === '[200,210,220]', 'verso posicionado abaixo da frente, com margem');
  ok(JSON.stringify(px(10, 75)) === '[255,255,255]', 'espaço entre frente e verso em branco');
  ok(sheet.data.every((v, i) => i % 4 !== 3 || v === 255), 'alfa 255 em toda a página');

  console.log(`Testes da Etapa 4: ${passes} aprovados, ${fails} falhas`);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('ERRO INESPERADO:', e); process.exit(1); });
