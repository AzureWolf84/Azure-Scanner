const Identity = require('./identity.js');
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }
const subtle = globalThis.crypto.subtle;
const FAST = 1000; // iterações reduzidas só para o teste; o padrão é Identity.PBKDF2_ITER

(async () => {
  // 1) Constantes de segurança
  ok(Identity.PBKDF2_ITER >= 600000, 'PBKDF2 com pelo menos 600 mil iterações');
  ok(Identity.MIN_PASSWORD >= 8, 'senha mínima de 8 caracteres');

  // 2) Validação da senha
  ok(Identity.validatePassword('1234567') === Identity.ERR_SHORT, 'senha com 7 caracteres é recusada');
  ok(Identity.validatePassword('12345678') === null, 'senha com 8 caracteres é aceita');
  ok(Identity.validatePassword(null) === Identity.ERR_SHORT, 'valor não textual é recusado');

  // 3) Derivação determinística: mesma senha e salt geram a mesma chave
  const salt = Identity.newSalt(16);
  const k1 = await Identity.deriveFromPassword(subtle, 'senha-forte-123', salt, FAST);
  const k2 = await Identity.deriveFromPassword(subtle, 'senha-forte-123', salt, FAST);
  const verifier = await Identity.makeVerifier(subtle, k1);
  ok(await Identity.checkVerifier(subtle, k2, verifier), 'mesma senha e salt conferem o verificador');

  // 4) Senha errada não confere
  const wrong = await Identity.deriveFromPassword(subtle, 'senha-errada-999', salt, FAST);
  ok(!(await Identity.checkVerifier(subtle, wrong, verifier)), 'senha errada é recusada pelo verificador');

  // 5) Salt diferente gera chave diferente (mesma senha)
  const other = await Identity.deriveFromPassword(subtle, 'senha-forte-123', Identity.newSalt(16), FAST);
  ok(!(await Identity.checkVerifier(subtle, other, verifier)), 'salt diferente não confere');

  // 6) Dados cifrados com a chave da senha abrem só com ela
  const plain = Identity.packPayload({ name: 'RG Teste', createdAt: 1 }, new Uint8Array([1, 2, 3]));
  const sealed = await Identity.encrypt(subtle, k1, plain);
  const opened = Identity.unpackPayload(await Identity.decrypt(subtle, k2, sealed));
  ok(opened.meta.name === 'RG Teste', 'mesma senha abre o documento');
  let blocked = false;
  try { await Identity.decrypt(subtle, wrong, sealed); } catch (e) { blocked = true; }
  ok(blocked, 'senha errada não abre o documento');

  // 7) Verificador adulterado é recusado sem lançar erro
  const bad = new Uint8Array(verifier); bad[15] ^= 0x01;
  ok(!(await Identity.checkVerifier(subtle, k1, bad)), 'verificador adulterado é recusado');

  // 8) A chave derivada não pode ser exportada
  let exportBlocked = false;
  try { await subtle.exportKey('raw', k1); } catch (e) { exportBlocked = true; }
  ok(exportBlocked, 'chave derivada da senha não é exportável');

  // 9) Caracteres não ASCII são tratados como UTF-8
  const ka = await Identity.deriveFromPassword(subtle, 'açúcar-ção-42', salt, FAST);
  const kb = await Identity.deriveFromPassword(subtle, 'açúcar-ção-42', salt, FAST);
  ok(await Identity.checkVerifier(subtle, kb, await Identity.makeVerifier(subtle, ka)), 'senha com acentos é reproduzida corretamente');

  console.log(`Testes da proteção por senha: ${passes} aprovados, ${fails} falhas`);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('ERRO INESPERADO:', e); process.exit(1); });
