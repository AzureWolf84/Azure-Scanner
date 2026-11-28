/* Azure Scanner - documentos de identidade (Etapa 4).
 * Cifragem AES-GCM com chave derivada (HKDF) da extensão WebAuthn PRF, que só é liberada
 * após autenticação biométrica do aparelho (userVerification = required).
 * Sem PRF não há armazenamento: o app recusa salvar documentos de identidade.
 * Dependências injetáveis (subtle, random, credentials) para testes sem navegador. */
(function (root) {
  'use strict';

  const Identity = {};
  const INFO = new TextEncoder().encode('azure-scanner-identity-v1');
  const META_MAX = 64 * 1024;
  const RP_NAME = 'Azure Scanner';

  Identity.ERR_PRF = 'PRF_UNSUPPORTED';

  /* ---------- utilidades ---------- */
  function random(n) {
    return root.crypto.getRandomValues(new Uint8Array(n));
  }

  Identity.b64 = (bytes) => {
    let s = '';
    const u = new Uint8Array(bytes);
    for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
    return btoa(s);
  };
  Identity.unb64 = (str) => {
    const s = atob(str);
    const u = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    return u;
  };

  /* ---------- payload: [len(4)] [metadados JSON] [PDF] ---------- */
  Identity.packPayload = (meta, pdfBytes) => {
    const metaBytes = new TextEncoder().encode(JSON.stringify(meta));
    const out = new Uint8Array(4 + metaBytes.length + pdfBytes.length);
    new DataView(out.buffer).setUint32(0, metaBytes.length);
    out.set(metaBytes, 4);
    out.set(pdfBytes, 4 + metaBytes.length);
    return out;
  };

  Identity.unpackPayload = (bytes) => {
    if (bytes.length < 4) throw new Error('Payload inválido');
    const len = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
    if (len > META_MAX || 4 + len > bytes.length) throw new Error('Payload inválido');
    const meta = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + len)));
    return { meta, pdf: bytes.subarray(4 + len) };
  };

  /* ---------- criptografia ---------- */
  /** Deriva a chave AES-GCM 256 (não extraível) a partir do segredo PRF de 32 bytes. */
  Identity.deriveKey = async (subtle, prfBytes) => {
    if (!prfBytes || prfBytes.length < 16) throw new Error('Segredo PRF inválido');
    const base = await subtle.importKey('raw', prfBytes, 'HKDF', false, ['deriveKey']);
    return subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: INFO },
      base,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  };

  /** Cifra: saída = IV (12 bytes) + texto cifrado. IV aleatório a cada operação. */
  Identity.encrypt = async (subtle, key, plain) => {
    const iv = random(12);
    const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, key, plain));
    const out = new Uint8Array(12 + ct.length);
    out.set(iv, 0);
    out.set(ct, 12);
    return out;
  };

  Identity.decrypt = async (subtle, key, bytes) => {
    const iv = bytes.subarray(0, 12);
    const ct = bytes.subarray(12);
    return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv }, key, ct));
  };

  /* ---------- Proteção por senha (opcional) ----------
   * A senha não é guardada. A chave AES-GCM é derivada com PBKDF2-SHA256 e um salt aleatório.
   * Um verificador cifrado confere a senha sem expor a chave. Sem a senha, os dados não são recuperáveis. */
  Identity.PBKDF2_ITER = 600000;
  Identity.MIN_PASSWORD = 8;
  Identity.VERIFIER_TEXT = 'azure-scanner-check-v1';

  Identity.newSalt = (n) => random(n || 16);

  /** Mensagem de erro para a senha escolhida, ou null se for aceitável. */
  Identity.validatePassword = (pw) => {
    if (typeof pw !== 'string' || pw.length < Identity.MIN_PASSWORD) return Identity.ERR_SHORT;
    return null;
  };
  Identity.ERR_SHORT = 'PASSWORD_SHORT';

  Identity.deriveFromPassword = async (subtle, password, salt, iterations) => {
    const base = await subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
    return subtle.deriveKey(
      { name: 'PBKDF2', salt, iterations: iterations || Identity.PBKDF2_ITER, hash: 'SHA-256' },
      base,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  };

  /** Cifra um texto conhecido com a chave; usado para conferir a senha depois. */
  Identity.makeVerifier = (subtle, key) =>
    Identity.encrypt(subtle, key, new TextEncoder().encode(Identity.VERIFIER_TEXT));

  /** true somente se a chave decifra o verificador. Nunca lança erro para o chamador. */
  Identity.checkVerifier = async (subtle, key, verifier) => {
    try {
      const plain = await Identity.decrypt(subtle, key, verifier);
      return new TextDecoder().decode(plain) === Identity.VERIFIER_TEXT;
    } catch (e) {
      return false;
    }
  };

  /* ---------- WebAuthn ---------- */
  Identity.isSupported = (win) => {
    const w = win || root;
    return !!(w.PublicKeyCredential && w.navigator && w.navigator.credentials);
  };

  /**
   * Cadastra a credencial biométrica do aparelho (platform) com a extensão PRF.
   * Retorna { credentialId, prfSalt } para guardar. A validação do PRF ocorre em unlock().
   */
  Identity.register = async (credentials) => {
    const prfSalt = random(32);
    const cred = await credentials.create({
      publicKey: {
        rp: { name: RP_NAME },
        user: { id: random(16), name: 'azure-scanner-local', displayName: RP_NAME },
        challenge: random(32),
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
        attestation: 'none',
        timeout: 60000,
        extensions: { prf: { eval: { first: prfSalt } } }
      }
    });
    if (!cred) throw new Error('Cadastro de biometria cancelado');
    return { credentialId: Identity.b64(new Uint8Array(cred.rawId)), prfSalt: Identity.b64(prfSalt) };
  };

  /**
   * Autentica com biometria e devolve o segredo PRF (32 bytes).
   * Lança Identity.ERR_PRF se o aparelho/navegador não fornecer o segredo.
   */
  Identity.unlock = async (credentials, cfg) => {
    const assertion = await credentials.get({
      publicKey: {
        challenge: random(32),
        allowCredentials: [{ type: 'public-key', id: Identity.unb64(cfg.credentialId) }],
        userVerification: 'required',
        timeout: 60000,
        extensions: { prf: { eval: { first: Identity.unb64(cfg.prfSalt) } } }
      }
    });
    if (!assertion) throw new Error('Autenticação cancelada');
    const ext = assertion.getClientExtensionResults ? assertion.getClientExtensionResults() : {};
    const first = ext.prf && ext.prf.results && ext.prf.results.first;
    if (!first) {
      const e = new Error(Identity.ERR_PRF);
      e.code = Identity.ERR_PRF;
      throw e;
    }
    return new Uint8Array(first);
  };

  root.Identity = Identity;
  if (typeof module !== 'undefined' && module.exports) module.exports = Identity;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this));
