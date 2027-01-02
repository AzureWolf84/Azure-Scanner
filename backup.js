/* Azure Scanner - backup verificável e restauração.
 * O ZIP continua legível (PDFs na raiz, como antes) e ganha uma pasta "azure-backup/" com os dados completos
 * (páginas em JPEG, miniatura, texto do OCR, pasta e etiquetas) e um "manifesto.json" com o SHA-256 de cada arquivo.
 * Na restauração, cada arquivo é conferido pelo SHA-256; documentos com arquivo adulterado ou corrompido são
 * recusados individualmente, e os que já existem no aparelho (mesmo id) nunca são sobrescritos.
 * Módulo puro (sem DOM nem IndexedDB): testável em Node. */
(function (root) {
  'use strict';

  const Backup = {};
  Backup.FORMAT = 1;
  Backup.DIR = 'azure-backup/';
  Backup.MANIFEST = 'manifesto.json';
  Backup.MAX_DOCS = 5000;

  // ---------------------------------------------------------------- SHA-256

  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01,
    0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc,
    0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
    0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08,
    0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);

  /** SHA-256 em JavaScript puro (reserva para contextos sem WebCrypto, como o arquivo HTML aberto direto). */
  Backup.sha256Sync = (data) => {
    const n = data.length;
    const total = ((n + 9 + 63) >> 6) << 6;
    const buf = new Uint8Array(total);
    buf.set(data);
    buf[n] = 0x80;
    const dv = new DataView(buf.buffer);
    dv.setUint32(total - 8, Math.floor(n / 0x20000000), false);
    dv.setUint32(total - 4, (n << 3) >>> 0, false);
    const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const w = new Uint32Array(64);
    for (let off = 0; off < total; off += 64) {
      for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, false);
      for (let i = 16; i < 64; i++) {
        const a = w[i - 15], b = w[i - 2];
        const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
        const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
      }
      let [a, b, c, d, e, f, g, h] = H;
      for (let i = 0; i < 64; i++) {
        const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        const ch = (e & f) ^ (~e & g);
        const t1 = (h + S1 + ch + K[i] + w[i]) | 0;
        const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        const mj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + mj) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
    }
    return Array.from(H, (v) => (v >>> 0).toString(16).padStart(8, '0')).join('');
  };

  Backup.sha256 = async (data) => {
    let subtle = root.crypto && root.crypto.subtle;
    if (!subtle && typeof require === 'function') { try { subtle = require('crypto').webcrypto.subtle; } catch (e) { /* usa o JS puro */ } }
    if (subtle) {
      const h = await subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, '0')).join('');
    }
    return Backup.sha256Sync(data);
  };

  // ---------------------------------------------------------------- criptografia do backup (AES-256-GCM + PBKDF2)

  Backup.MAGIC = [0x41, 0x5a, 0x42, 0x32]; // "AZB2"
  Backup.PBKDF2_ITER = 600000;             // recomendação OWASP 2023 para PBKDF2-HMAC-SHA256
  Backup.MIN_PASSWORD = 8;

  function getSubtle() {
    let subtle = root.crypto && root.crypto.subtle;
    if (!subtle && typeof require === 'function') { try { subtle = require('crypto').webcrypto.subtle; } catch (e) { /* sem WebCrypto */ } }
    if (!subtle) throw new Error('Criptografia indisponível neste contexto (abra o app por https ou como app instalado).');
    return subtle;
  }
  function randomBytes(n) {
    const out = new Uint8Array(n);
    if (root.crypto && root.crypto.getRandomValues) root.crypto.getRandomValues(out);
    else out.set(require('crypto').randomBytes(n));
    return out;
  }
  async function deriveKey(password, salt, iter) {
    const subtle = getSubtle();
    const base = await subtle.importKey('raw', new TextEncoder().encode(String(password).normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
    return subtle.deriveKey({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  /** Formato: "AZB2" | iterações (4, big-endian) | sal (16) | IV (12) | texto cifrado + etiqueta GCM. Cabeçalho autenticado como dado adicional. */
  Backup.encrypt = async (data, password, opts) => {
    if (typeof password !== 'string' || password.length < Backup.MIN_PASSWORD) throw new Error('A senha do backup precisa ter pelo menos ' + Backup.MIN_PASSWORD + ' caracteres.');
    const iter = (opts && opts.iterations) || Backup.PBKDF2_ITER;
    const salt = randomBytes(16), iv = randomBytes(12);
    const head = new Uint8Array(4 + 4 + 16 + 12);
    head.set(Backup.MAGIC, 0);
    new DataView(head.buffer).setUint32(4, iter, false);
    head.set(salt, 8); head.set(iv, 24);
    const key = await deriveKey(password, salt, iter);
    const ct = new Uint8Array(await getSubtle().encrypt({ name: 'AES-GCM', iv, additionalData: head.subarray(0, 24) }, key, data));
    const out = new Uint8Array(head.length + ct.length);
    out.set(head, 0); out.set(ct, head.length);
    return out;
  };

  Backup.isEncrypted = (bytes) => bytes.length > 44 && Backup.MAGIC.every((v, i) => bytes[i] === v);

  Backup.decrypt = async (bytes, password) => {
    if (!Backup.isEncrypted(bytes)) throw new Error('Arquivo não é um backup cifrado do Azure Scanner.');
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const iter = dv.getUint32(4, false);
    if (iter < 1000 || iter > 5000000) throw new Error('Backup cifrado com parâmetros inválidos.');
    const salt = bytes.slice(8, 24), iv = bytes.slice(24, 36);
    const key = await deriveKey(password, salt, iter);
    try {
      return new Uint8Array(await getSubtle().decrypt({ name: 'AES-GCM', iv, additionalData: bytes.slice(0, 24) }, key, bytes.subarray(36)));
    } catch (e) {
      throw new Error('Senha incorreta ou backup corrompido.');
    }
  };

  /** PDF protegido por senha (AES-256 do app): o dicionário /Encrypt fica no trailer, no fim do arquivo. */
  Backup.isEncryptedPdf = (bytes) => {
    const tail = bytes.subarray(Math.max(0, bytes.length - 4096));
    let s = '';
    for (let i = 0; i < tail.length; i++) s += String.fromCharCode(tail[i]);
    return s.indexOf('/Encrypt') >= 0;
  };

  // ---------------------------------------------------------------- ZIP (leitura)

  const crcTable = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  Backup.crc32 = (d) => { let c = 0xFFFFFFFF; for (let i = 0; i < d.length; i++) c = crcTable[(c ^ d[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };

  async function inflateRaw(data) {
    if (typeof DecompressionStream === 'undefined') throw new Error('Este navegador não abre ZIP comprimido; use um ZIP gerado pelo Azure Scanner.');
    const ds = new DecompressionStream('deflate-raw');
    const out = new Response(new Blob([data]).stream().pipeThrough(ds));
    return new Uint8Array(await out.arrayBuffer());
  }

  /** Lê um ZIP (métodos 0 e 8) pelo diretório central. Retorna Map nome -> Uint8Array, conferindo o CRC-32. */
  Backup.readZip = async (bytes) => {
    const len = bytes.length;
    const dv = new DataView(bytes.buffer, bytes.byteOffset, len);
    let end = -1;
    for (let i = len - 22; i >= Math.max(0, len - 22 - 65535); i--) { if (dv.getUint32(i, true) === 0x06054b50) { end = i; break; } }
    if (end < 0) throw new Error('Arquivo não é um ZIP válido.');
    const count = dv.getUint16(end + 10, true);
    let p = dv.getUint32(end + 16, true);
    const dec = new TextDecoder();
    const out = new Map();
    for (let i = 0; i < count; i++) {
      if (p + 46 > len || dv.getUint32(p, true) !== 0x02014b50) throw new Error('ZIP corrompido (diretório central).');
      const flags = dv.getUint16(p + 8, true), method = dv.getUint16(p + 10, true);
      const crc = dv.getUint32(p + 16, true), csize = dv.getUint32(p + 20, true), usize = dv.getUint32(p + 24, true);
      const nlen = dv.getUint16(p + 28, true), elen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
      const lho = dv.getUint32(p + 42, true);
      const name = dec.decode(bytes.subarray(p + 46, p + 46 + nlen));
      p += 46 + nlen + elen + clen;
      if (flags & 1) throw new Error('ZIP protegido por senha não é suportado.');
      if (lho + 30 > len || dv.getUint32(lho, true) !== 0x04034b50) throw new Error('ZIP corrompido (cabeçalho de ' + name + ').');
      const start = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true);
      if (start + csize > len) throw new Error('ZIP truncado em ' + name + '.');
      const raw = bytes.subarray(start, start + csize);
      let data;
      if (method === 0) data = raw;
      else if (method === 8) data = await inflateRaw(raw);
      else throw new Error('Método de compressão não suportado em ' + name + '.');
      if (data.length !== usize || Backup.crc32(data) !== crc) throw new Error('Arquivo corrompido dentro do ZIP: ' + name);
      if (/(^|\/)\.\.(\/|$)/.test(name) || name.startsWith('/')) continue; // caminho suspeito: ignora
      out.set(name, data);
    }
    return out;
  };

  // ---------------------------------------------------------------- geração

  const safeName = (s) => String(s || 'documento').replace(/[\\/:*?"<>|]+/g, '_');
  const toBytes = async (v) => {
    if (!v) return null;
    if (v instanceof Uint8Array) return v;
    if (typeof v.arrayBuffer === 'function') return new Uint8Array(await v.arrayBuffer());
    if (v instanceof ArrayBuffer) return new Uint8Array(v);
    return null;
  };

  /**
   * Monta a lista de arquivos do ZIP. docs: registros do app (pdf/thumb em Blob, images em Uint8Array).
   * Retorna { files, manifest }. O app converte `files` em ZIP com Core.buildZip.
   */
  Backup.build = async (docs, opts) => {
    opts = opts || {};
    const enc = new TextEncoder();
    const files = [];
    const legacy = [];
    const entries = [];
    let n = 0;
    for (const d of docs) {
      n++;
      const prefix = String(n).padStart(3, '0');
      const readable = prefix + ' - ' + safeName(d.name) + '.pdf';
      const pdf = await toBytes(d.pdf);
      if (!pdf) continue; // sem PDF não há o que salvar
      const guarded = Backup.isEncryptedPdf(pdf) && !opts.encrypted; // documento com senha em backup sem senha: só o PDF cifrado sai
      files.push({ name: readable, data: pdf });
      legacy.push({ tipo: 'documento', arquivo: readable, nome: d.name, criado: new Date(d.createdAt).toISOString(),
        paginas: d.pageCount, pasta: d.folder || '', etiquetas: d.tags || [] });
      const base = Backup.DIR + d.id + '/';
      const ref = async (suffix, bytes) => {
        const name = base + suffix;
        files.push({ name, data: bytes });
        return { file: name, sha256: await Backup.sha256(bytes), size: bytes.length };
      };
      const e = {
        id: d.id, name: d.name, createdAt: d.createdAt, pageCount: d.pageCount, folder: d.folder || '',
        tags: Array.isArray(d.tags) ? d.tags : [], ocrText: guarded ? '' : (d.ocrText || ''), ocrLang: guarded ? '' : (d.ocrLang || ''),
        pdf: await ref('documento.pdf', pdf), images: []
      };
      if (guarded) e.protected = true;
      if (d.nfe && !guarded) e.nfe = d.nfe;
      if (Array.isArray(d.codes) && d.codes.length && !guarded) e.codes = d.codes;
      const th = guarded ? null : await toBytes(d.thumb);
      if (th) e.thumb = await ref('miniatura.jpg', th);
      const imgs = guarded ? [] : (Array.isArray(d.images) ? d.images : []);
      for (let i = 0; i < imgs.length; i++) {
        const b = await toBytes(imgs[i]);
        if (b) e.images.push(await ref('pagina-' + String(i + 1).padStart(3, '0') + '.jpg', b));
      }
      entries.push(e);
    }
    const manifest = {
      format: Backup.FORMAT, app: 'Azure Scanner', appVersion: opts.appVersion || '',
      createdAt: new Date(opts.now || Date.now()).toISOString(), encrypted: !!opts.encrypted, count: entries.length, docs: entries
    };
    // placas de veículos salvas (texto digitado e miniatura do recorte); versões antigas ignoram este campo
    if (Array.isArray(opts.plates) && opts.plates.length) manifest.plates = opts.plates.slice(0, 5000);
    files.push({ name: 'dados.json', data: enc.encode(JSON.stringify(legacy, null, 2)) });
    files.push({ name: Backup.DIR + Backup.MANIFEST, data: enc.encode(JSON.stringify(manifest, null, 2)) });
    return { files, manifest };
  };

  // ---------------------------------------------------------------- restauração

  const isStr = (v, max) => typeof v === 'string' && v.length <= max;

  /**
   * Analisa o ZIP e devolve o que pode ser restaurado, sem gravar nada.
   * existingIds: ids já presentes no aparelho (nunca são sobrescritos).
   * Retorna { docs: [registro pronto], skipped: [{name, reason}], existing, total, legacy }.
   */
  Backup.plan = async (zipBytes, existingIds, password) => {
    if (Backup.isEncrypted(zipBytes)) {
      if (!password) { const err = new Error('Este backup é protegido por senha.'); err.needsPassword = true; throw err; }
      zipBytes = await Backup.decrypt(zipBytes, password);
    }
    const have = new Set(existingIds || []);
    const files = await Backup.readZip(zipBytes);
    const mdata = files.get(Backup.DIR + Backup.MANIFEST);
    if (!mdata) return Backup.planLegacy(files, have);
    let manifest;
    try { manifest = JSON.parse(new TextDecoder().decode(mdata)); } catch (e) { throw new Error('Manifesto do backup ilegível.'); }
    if (!manifest || manifest.format !== Backup.FORMAT || !Array.isArray(manifest.docs)) throw new Error('Backup de formato desconhecido (versão mais nova do app?).');
    if (manifest.docs.length > Backup.MAX_DOCS) throw new Error('Backup grande demais.');
    const out = { docs: [], skipped: [], existing: 0, total: manifest.docs.length, legacy: false,
      plates: Array.isArray(manifest.plates) ? manifest.plates.slice(0, 5000) : [] }; // o app valida cada placa antes de gravar
    const seen = new Set();
    for (const e of manifest.docs) {
      const label = (e && isStr(e.name, 200) && e.name) || '(sem nome)';
      try {
        if (!e || !isStr(e.id, 80) || !e.id || !isStr(e.name, 200) || typeof e.createdAt !== 'number' || !e.pdf) throw new Error('registro incompleto');
        if (seen.has(e.id)) throw new Error('id repetido no backup');
        seen.add(e.id);
        if (have.has(e.id)) { out.existing++; continue; }
        const get = async (r, prefix) => {
          if (!r || !isStr(r.file, 300) || !r.file.startsWith(prefix) || !isStr(r.sha256, 64)) throw new Error('referência de arquivo inválida');
          const data = files.get(r.file);
          if (!data) throw new Error('arquivo ausente: ' + r.file.split('/').pop());
          if (data.length !== r.size) throw new Error('tamanho diferente do esperado: ' + r.file.split('/').pop());
          if ((await Backup.sha256(data)) !== r.sha256) throw new Error('conteúdo alterado ou corrompido: ' + r.file.split('/').pop());
          return data;
        };
        const prefix = Backup.DIR + e.id + '/';
        const pdf = await get(e.pdf, prefix);
        if (String.fromCharCode(pdf[0], pdf[1], pdf[2], pdf[3]) !== '%PDF') throw new Error('o PDF não é válido');
        const rec = {
          id: e.id, name: e.name, createdAt: e.createdAt,
          pageCount: Number.isFinite(e.pageCount) ? e.pageCount : 1,
          folder: isStr(e.folder, 40) ? e.folder : '',
          tags: Array.isArray(e.tags) ? e.tags.filter((t) => isStr(t, 40)).slice(0, 50) : [],
          ocrText: isStr(e.ocrText, 5e6) ? e.ocrText : '', ocrLang: isStr(e.ocrLang, 20) ? e.ocrLang : '',
          pdf: new Blob([pdf], { type: 'application/pdf' }), images: []
        };
        if (e.nfe && isStr(e.nfe.key, 44) && /^\d{44}$/.test(e.nfe.key)) rec.nfe = e.nfe;
        if (Array.isArray(e.codes)) rec.codes = e.codes.filter((c) => c && isStr(c.text, 600) && isStr(c.format, 40)).slice(0, 8).map((c) => ({ format: c.format, text: c.text }));
        if (e.thumb) rec.thumb = new Blob([await get(e.thumb, prefix)], { type: 'image/jpeg' });
        for (const im of Array.isArray(e.images) ? e.images : []) rec.images.push(Uint8Array.from(await get(im, prefix)));
        out.docs.push(rec);
      } catch (err) { out.skipped.push({ name: label, reason: err.message }); }
    }
    return out;
  };

  /** ZIP antigo (sem manifesto): restaura só o PDF de cada documento listado em dados.json. Sem prova de integridade. */
  Backup.planLegacy = async (files, have) => {
    const dj = files.get('dados.json');
    if (!dj) throw new Error('Este ZIP não é um backup do Azure Scanner.');
    let list;
    try { list = JSON.parse(new TextDecoder().decode(dj)); } catch (e) { throw new Error('dados.json ilegível.'); }
    if (!Array.isArray(list)) throw new Error('dados.json inválido.');
    const out = { docs: [], skipped: [], existing: 0, total: list.length, legacy: true };
    for (const m of list) {
      const label = (m && m.nome) || '(sem nome)';
      try {
        const pdf = files.get(m.arquivo);
        if (!pdf) throw new Error('PDF ausente');
        if (String.fromCharCode(pdf[0], pdf[1], pdf[2], pdf[3]) !== '%PDF') throw new Error('o PDF não é válido');
        const created = Date.parse(m.criado);
        // id estável derivado do conteúdo: restaurar duas vezes o mesmo ZIP não duplica
        const id = 'bk-' + Backup.sha256Sync(pdf).slice(0, 24);
        if (have.has(id)) { out.existing++; continue; }
        out.docs.push({ id, name: String(m.nome || 'Documento').slice(0, 200), createdAt: Number.isFinite(created) ? created : Date.now(),
          pageCount: Number.isFinite(m.paginas) ? m.paginas : 1, folder: isStr(m.pasta, 40) ? m.pasta : '',
          tags: Array.isArray(m.etiquetas) ? m.etiquetas.filter((t) => isStr(t, 40)) : [], ocrText: '', ocrLang: '',
          pdf: new Blob([pdf], { type: 'application/pdf' }), images: [] });
      } catch (err) { out.skipped.push({ name: label, reason: err.message }); }
    }
    return out;
  };

  // ---------------------------------------------------------------- lembrete

  /** Dias desde o último backup; null quando nunca foi feito. */
  Backup.daysSince = (iso, now) => {
    const t = Date.parse(iso || '');
    return Number.isFinite(t) ? Math.floor(((now || Date.now()) - t) / 86400000) : null;
  };

  /**
   * Deve lembrar do backup? Só com documentos, e se nunca houve backup (a partir do documento mais antigo com `graceDays`)
   * ou o último tem mais de `maxDays`. Após lembrar, só volta a lembrar depois de `snoozeDays`.
   */
  Backup.shouldRemind = (o) => {
    const maxDays = o.maxDays || 14, graceDays = o.graceDays || 3, snoozeDays = o.snoozeDays || 3;
    if (!o.docCount) return false;
    const snoozed = Backup.daysSince(o.lastRemindAt, o.now);
    if (snoozed !== null && snoozed < snoozeDays) return false;
    const last = Backup.daysSince(o.lastBackupAt, o.now);
    if (last !== null) return last >= maxDays;
    const oldest = o.oldestDocAt ? Math.floor(((o.now || Date.now()) - o.oldestDocAt) / 86400000) : 0;
    return oldest >= graceDays;
  };

  root.Backup = Backup;
  if (typeof module !== 'undefined' && module.exports) module.exports = Backup;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this));
