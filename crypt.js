/* Azure Scanner - criptografia de PDF com senha (AES-256, PDF 2.0, R6).
 * Gera o dicionário /Encrypt e cifra os fluxos (imagens e conteúdo) com AESV3.
 * Usa Web Crypto (SHA-2 e AES-CBC). A senha do dono é aleatória: só a senha do usuário abre o arquivo. */
(function () {
  const C = (typeof module !== 'undefined' && module.exports) ? require('./core.js') : self.Core;
  const webcrypto = (typeof crypto !== 'undefined' && crypto.subtle) ? crypto : require('crypto').webcrypto;
  const subtle = webcrypto.subtle;
  const rnd = (n) => webcrypto.getRandomValues(new Uint8Array(n));
  const enc8 = new TextEncoder();

  function concat(...arrs) {
    const out = new Uint8Array(arrs.reduce((s, a) => s + a.length, 0));
    let p = 0;
    for (const a of arrs) { out.set(a, p); p += a.length; }
    return out;
  }
  const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

  /** AES-CBC sem padding útil: o WebCrypto sempre acrescenta um bloco de padding; o prefixo é o resultado exato. */
  async function aesCbcRaw(keyBytes, iv, data) {
    const key = await subtle.importKey('raw', keyBytes, { name: 'AES-CBC' }, false, ['encrypt']);
    const out = new Uint8Array(await subtle.encrypt({ name: 'AES-CBC', iv }, key, data));
    return out.slice(0, data.length);
  }

  /** Algoritmo 2.B (ISO 32000-2): hash de senha com SHA-256/384/512 e rodadas de AES. */
  async function hash2B(password, salt, udata) {
    let K = new Uint8Array(await subtle.digest('SHA-256', concat(password, salt, udata)));
    let e = null;
    for (let i = 0; i < 64 || e[e.length - 1] > i - 32; i++) {
      const block = concat(password, K, udata);
      let K1 = new Uint8Array(block.length * 64);
      for (let r = 0; r < 64; r++) K1.set(block, r * block.length);
      e = await aesCbcRaw(K.slice(0, 16), K.slice(16, 32), K1);
      let sum = 0;
      for (let b = 0; b < 16; b++) sum += e[b];
      const alg = sum % 3 === 0 ? 'SHA-256' : sum % 3 === 1 ? 'SHA-384' : 'SHA-512';
      K = new Uint8Array(await subtle.digest(alg, e));
    }
    return K.slice(0, 32);
  }

  const ZERO16 = new Uint8Array(16);
  const utf8 = (s) => enc8.encode(String(s)).slice(0, 127);
  const PERM_P = -4; // todas as permissões liberadas; a senha é a única barreira

  /** Gera chave de arquivo, valores U/UE/O/OE/Perms e o texto do dicionário /Encrypt. */
  async function makeEncryption(userPassword) {
    const pw = utf8(userPassword);
    const empty = new Uint8Array(0);
    const fileKey = rnd(32);
    const ownerPw = utf8(hex(rnd(16)));

    const uvs = rnd(8), uks = rnd(8);
    const U = concat(await hash2B(pw, uvs, empty), uvs, uks);
    const UE = await aesCbcRaw(await hash2B(pw, uks, empty), ZERO16, fileKey);

    const ovs = rnd(8), oks = rnd(8);
    const O = concat(await hash2B(ownerPw, ovs, U), ovs, oks);
    const OE = await aesCbcRaw(await hash2B(ownerPw, oks, U), ZERO16, fileKey);

    const perm = new Uint8Array(16);
    new DataView(perm.buffer).setInt32(0, PERM_P, true);
    perm.set([0xff, 0xff, 0xff, 0xff, 0x54, 0x61, 0x64, 0x62], 4); // ffffffff 'T' 'a' 'd' 'b'
    perm.set(rnd(4), 12);
    const Perms = await aesCbcRaw(fileKey, ZERO16, perm);

    const dict = '<< /Filter /Standard /V 5 /R 6 /Length 256 ' +
      '/CF << /StdCF << /CFM /AESV3 /AuthEvent /DocOpen /Length 32 >> >> /StmF /StdCF /StrF /StdCF ' +
      '/O <' + hex(O) + '> /U <' + hex(U) + '> /OE <' + hex(OE) + '> /UE <' + hex(UE) + '> ' +
      '/Perms <' + hex(Perms) + '> /P ' + PERM_P + ' >>';
    return { fileKey, dict, id: hex(rnd(16)) };
  }

  /** Cifra um fluxo: IV aleatório de 16 bytes + AES-256-CBC com padding PKCS#7. */
  async function encryptStream(data, fileKey) {
    const iv = rnd(16);
    const key = await subtle.importKey('raw', fileKey, { name: 'AES-CBC' }, false, ['encrypt']);
    const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-CBC', iv }, key, data));
    return concat(iv, ct);
  }

  /**
   * Gera um PDF protegido por senha a partir do layout de Core.pdfLayout.
   * Lança erro se a senha estiver vazia.
   */
  async function encryptPdf(layout, userPassword) {
    if (!userPassword) throw new Error('Senha vazia');
    const info = await makeEncryption(userPassword);
    for (const o of layout.objs) {
      if (o.stream) o.data = await encryptStream(o.data, info.fileKey);
    }
    const maxNum = Math.max(...layout.objs.map((o) => o.num));
    const encNum = maxNum + 1;
    layout.objs.push({ num: encNum, dict: info.dict });
    return C.pdfSerialize(layout, { id: info.id, encryptNum: encNum });
  }

  const api = { encryptPdf, makeEncryption, hash2B };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else self.PdfCrypt = api;
})();
