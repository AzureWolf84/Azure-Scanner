/* Azure Scanner - leitura de boletos (bancário e arrecadação/concessionária) e do QR Pix (BR Code).
 * Tudo puro (sem DOM) e testável em Node. O que não passa nos dígitos verificadores é descartado:
 * OCR errado nunca vira valor ou data "confirmados".
 * Fontes: Circular BCB 2.926 e Layout de Código de Barras de Arrecadação da FEBRABAN (v8) para os módulos 10 e 11,
 * comunicados FEBRABAN/bancos para o reinício do fator de vencimento (22/02/2025 = 1000) e o Manual do Pix (BR Code). */
(function (root) {
  'use strict';
  const Boleto = {};

  // ---------------------------------------------------------------- dígitos verificadores
  /** Módulo 10: pesos 2,1,2,1... da direita para a esquerda; soma os algarismos dos produtos. */
  Boleto.mod10 = (s) => {
    let sum = 0, w = 2;
    for (let i = s.length - 1; i >= 0; i--) {
      const p = (s.charCodeAt(i) - 48) * w;
      sum += p > 9 ? p - 9 : p;
      w = w === 2 ? 1 : 2;
    }
    return (10 - (sum % 10)) % 10;
  };
  const sum11 = (s) => {
    let sum = 0, w = 2;
    for (let i = s.length - 1; i >= 0; i--) { sum += (s.charCodeAt(i) - 48) * w; w = w === 9 ? 2 : w + 1; }
    return sum;
  };
  /** Módulo 11 do código de barras bancário (posição 5): restos 0, 1 e 10 dão DV 1. */
  Boleto.mod11Bank = (s) => { const d = 11 - (sum11(s) % 11); return d === 0 || d === 10 || d === 11 ? 1 : d; };
  /** Módulo 11 da arrecadação: restos 0 e 1 dão DV 0; resto 10 dá DV 1. */
  Boleto.mod11Arr = (s) => { const r = sum11(s) % 11; return r <= 1 ? 0 : r === 10 ? 1 : 11 - r; };

  // ---------------------------------------------------------------- datas
  const DAY = 86400000;
  const BASE = Date.UTC(1997, 9, 7);          // 07/10/1997: fator 0 do primeiro ciclo
  const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
  const todayMs = () => { const n = new Date(); return Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()); };
  const refMs = (ref) => (ref ? Date.parse(String(ref).slice(0, 10) + 'T00:00:00Z') : todayMs());

  /**
   * Fator de vencimento -> data. O fator tem 4 dígitos e o ciclo recomeçou em 22/02/2025 (fator 1000), então a mesma
   * sequência serve a datas separadas por 9.000 dias: fica a mais próxima de `ref` (hoje, por padrão).
   * Fator 0 = sem vencimento. Retorna 'AAAA-MM-DD' ou null.
   */
  Boleto.dueFromFactor = (factor, ref) => {
    const f = Number(factor);
    if (!Number.isInteger(f) || f < 1000 || f > 9999) return null;
    const r = refMs(ref);
    let best = null;
    for (let k = 0; k <= 4; k++) {
      const ms = BASE + (f + 9000 * k) * DAY;
      if (best === null || Math.abs(ms - r) < Math.abs(best - r)) best = ms;
    }
    return iso(best);
  };

  const validIso = (s) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false; const t = Date.parse(s + 'T00:00:00Z'); return Number.isFinite(t) && iso(t) === s; };

  // ---------------------------------------------------------------- boleto bancário (44 / 47)
  /** Aceita a linha digitável (47) ou o código de barras (44). Só devolve algo se todos os dígitos verificadores batem. */
  Boleto.parseBank = (digits, ref) => {
    let bc;
    if (digits.length === 47) {
      const L = digits;
      if (Boleto.mod10(L.slice(0, 9)) !== +L[9] || Boleto.mod10(L.slice(10, 20)) !== +L[20] || Boleto.mod10(L.slice(21, 31)) !== +L[31]) return null;
      bc = L.slice(0, 4) + L[32] + L.slice(33, 47) + L.slice(4, 9) + L.slice(10, 20) + L.slice(21, 31);
    } else if (digits.length === 44) bc = digits;
    else return null;
    if (bc[0] === '8' || bc[3] !== '9') return null;                         // moeda 9 = real; 8... é arrecadação
    if (Boleto.mod11Bank(bc.slice(0, 4) + bc.slice(5)) !== +bc[4]) return null;
    const factor = +bc.slice(5, 9), cents = Number(bc.slice(9, 19));
    return {
      kind: 'bancario', barcode: bc, bank: bc.slice(0, 3), factor,
      cents: cents > 0 && Number.isSafeInteger(cents) ? cents : null,         // 0 = valor em aberto (preenchido no pagamento)
      dueOn: Boleto.dueFromFactor(factor, ref), dueSource: factor >= 1000 ? 'fator' : null
    };
  };

  // ---------------------------------------------------------------- arrecadação / concessionária (44 / 48)
  const SEGMENTS = { 1: 'Prefeitura', 2: 'Saneamento', 3: 'Energia elétrica e gás', 4: 'Telecomunicações', 5: 'Órgão governamental', 6: 'Carnê e assemelhados', 7: 'Multa de trânsito', 9: 'Uso exclusivo do banco' };
  Boleto.SEGMENTS = SEGMENTS;

  Boleto.parseArrecadacao = (digits, ref) => {
    let bc;
    const mod = (idv) => (idv === '6' || idv === '7' ? Boleto.mod10 : idv === '8' || idv === '9' ? Boleto.mod11Arr : null);
    if (digits.length === 48) {
      const idv = digits[2], f = mod(idv);
      if (digits[0] !== '8' || !f) return null;
      bc = '';
      for (let b = 0; b < 4; b++) {
        const block = digits.slice(b * 12, b * 12 + 11);
        if (f(block) !== +digits[b * 12 + 11]) return null;
        bc += block;
      }
    } else if (digits.length === 44) bc = digits;
    else return null;
    const f = mod(bc[2]);
    if (bc[0] !== '8' || !f || !SEGMENTS[bc[1]]) return null;
    if (f(bc.slice(0, 3) + bc.slice(4)) !== +bc[3]) return null;
    const real = bc[2] === '6' || bc[2] === '8';                               // 7 e 9 = quantidade de moeda/índice, não é valor em reais
    const cents = real ? Number(bc.slice(4, 15)) : 0;
    // Campo livre (a partir da posição 20): se houver vencimento, vem primeiro, como AAAAMMDD (FEBRABAN v8). Não é obrigatório.
    const free = bc.slice(19), r = refMs(ref);
    let dueFree = null;
    const cand = `${free.slice(0, 4)}-${free.slice(4, 6)}-${free.slice(6, 8)}`;
    if (validIso(cand) && Math.abs(Date.parse(cand + 'T00:00:00Z') - r) <= 1100 * DAY) dueFree = cand;
    return {
      kind: 'arrecadacao', barcode: bc, segment: +bc[1], segmentName: SEGMENTS[bc[1]], valueType: +bc[2], company: bc.slice(15, 19),
      cents: cents > 0 && Number.isSafeInteger(cents) ? cents : null,
      dueOn: dueFree, dueSource: dueFree ? 'campoLivre' : null
    };
  };

  /** Linha digitável ou código de barras em qualquer formatação. */
  Boleto.parse = (input, ref) => {
    const d = String(input || '').replace(/\D/g, '');
    if (d.length === 47) return Boleto.parseBank(d, ref);
    if (d.length === 48) return Boleto.parseArrecadacao(d, ref);
    if (d.length === 44) return d[0] === '8' ? Boleto.parseArrecadacao(d, ref) : Boleto.parseBank(d, ref);
    return null;
  };

  /** Procura, num texto (OCR), uma linha digitável válida (47 ou 48 dígitos). Os 44 dígitos soltos no texto não entram:
   *  uma chave de NF-e também tem 44 dígitos e passaria no módulo 11 por acaso. */
  Boleto.findInText = (text, ref) => {
    const runs = String(text || '').match(/\d[\d .\-]{36,80}\d/g) || [];
    for (const run of runs) {
      const d = run.replace(/\D/g, '');
      for (const len of [47, 48]) {
        for (let i = 0; i + len <= d.length && i <= 8; i++) {
          const p = Boleto.parse(d.slice(i, i + len), ref);
          if (p) return p;
        }
      }
    }
    return null;
  };

  // ---------------------------------------------------------------- QR Pix (BR Code, padrão EMV)
  Boleto.crc16 = (s) => {
    let crc = 0xFFFF;
    for (let i = 0; i < s.length; i++) {
      crc ^= (s.charCodeAt(i) & 0xFF) << 8;
      for (let b = 0; b < 8; b++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xFFFF : (crc << 1) & 0xFFFF;
    }
    return crc.toString(16).toUpperCase().padStart(4, '0');
  };
  const tlv = (s) => {
    const out = {};
    let i = 0;
    while (i < s.length) {
      if (i + 4 > s.length) return null;
      const id = s.slice(i, i + 2), len = +s.slice(i + 2, i + 4);
      if (!/^\d{2}$/.test(id) || !/^\d{2}$/.test(s.slice(i + 2, i + 4)) || i + 4 + len > s.length) return null;
      out[id] = s.slice(i + 4, i + 4 + len);
      i += 4 + len;
    }
    return out;
  };
  /** Valida e lê um "Pix copia e cola"/QR. Retorna null se não for um BR Code com CRC16 correto. */
  Boleto.parsePix = (text) => {
    const s = String(text || '').trim();
    if (!/^000201/.test(s) || s.length < 30) return null;
    const at = s.length - 8;
    if (s.slice(at, at + 4) !== '6304') return null;
    if (Boleto.crc16(s.slice(0, s.length - 4)) !== s.slice(-4).toUpperCase()) return null;
    const top = tlv(s);
    if (!top || !top['26']) return null;
    const acct = tlv(top['26']);
    if (!acct || !/br\.gov\.bcb\.pix/i.test(acct['00'] || '')) return null;
    const amount = top['54'];
    let cents = null;
    if (amount && /^\d+(\.\d{1,2})?$/.test(amount)) {
      const c = Math.round(Number(amount) * 100);
      cents = Number.isSafeInteger(c) && c > 0 ? c : null;
    }
    const extra = top['62'] ? tlv(top['62']) : null;
    return {
      kind: 'pix', cents, name: top['59'] || '', city: top['60'] || '', key: acct['01'] || '', url: acct['25'] || '',
      dynamic: !!acct['25'], txid: extra && extra['05'] && extra['05'] !== '***' ? extra['05'] : ''
    };
  };

  // ---------------------------------------------------------------- melhor leitura de um documento
  /**
   * doc: { codes: [{format, text}], ocrText }. Procura primeiro nos códigos lidos pela câmera/ZXing, depois no texto.
   * opts.isNfeKey(texto) -> true para chave de NF-e (44 dígitos), que nunca é tratada como boleto.
   */
  Boleto.best = (doc, opts) => {
    const o = opts || {};
    const isNfe = o.isNfeKey || (() => false);
    for (const c of (doc && doc.codes) || []) {
      const t = String(c.text || '');
      const pix = Boleto.parsePix(t);
      if (pix) return { ...pix, source: 'pix' };
      const d = t.replace(/\D/g, '');
      if (d.length === 44 && isNfe(d)) continue;
      const p = Boleto.parse(d, o.ref);
      if (p) return { ...p, source: 'codigo' };
    }
    const p = Boleto.findInText((doc && doc.ocrText) || '', o.ref);
    return p ? { ...p, source: 'texto' } : null;
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Boleto;
  else root.Boleto = Boleto;
})(typeof self !== 'undefined' ? self : this);
