/* Azure Scanner - extração de campos do texto reconhecido e exportação da biblioteca em CSV.
 * Parte pura (sem DOM). CNPJ/CPF só entram se os dígitos verificadores conferem. Datas só se existem no calendário.
 * O valor total é heurístico: só é preenchido quando há uma linha com a palavra "total" e um valor em reais. */
(function (root) {
  'use strict';
  const Fields = {};
  const Pii = typeof require === 'function' && typeof module !== 'undefined' ? require('./pii.js') : root.Pii;

  const MONTHS = { janeiro: 1, fevereiro: 2, marco: 3, 'março': 3, abril: 4, maio: 5, junho: 6, julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12 };
  const MIN_YEAR = 1990, MAX_YEAR = 2100;

  const pad = (n) => String(n).padStart(2, '0');
  Fields.validDate = (d, m, y) => {
    if (y < MIN_YEAR || y > MAX_YEAR || m < 1 || m > 12 || d < 1) return false;
    return d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
  };
  const iso = (d, m, y) => y + '-' + pad(m) + '-' + pad(d);
  const uniq = (a) => [...new Set(a)];

  /** Datas do texto em ISO, na ordem em que aparecem: 12/03/2024, 12-03-24, 12.03.2024, "12 de março de 2024". */
  Fields.dates = (text) => {
    const found = [];
    const t = String(text || '');
    const re = /(?<!\d)(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4}|\d{2})(?!\d)/g;
    let m;
    while ((m = re.exec(t))) {
      let y = +m[3];
      if (m[3].length === 2) y += 2000;
      if (Fields.validDate(+m[1], +m[2], y)) found.push({ at: m.index, v: iso(+m[1], +m[2], y) });
    }
    const re2 = /(?<!\d)(\d{1,2}) de ([a-zA-ZçÇ]+) de (\d{4})(?!\d)/gi;
    while ((m = re2.exec(t))) {
      const mo = MONTHS[m[2].toLowerCase()];
      if (mo && Fields.validDate(+m[1], mo, +m[3])) found.push({ at: m.index, v: iso(+m[1], mo, +m[3]) });
    }
    found.sort((a, b) => a.at - b.at);
    return uniq(found.map((x) => x.v));
  };

  /** Data de emissão: primeira data na linha que contém "emiss"; senão, a primeira do texto. */
  Fields.mainDate = (text) => {
    for (const line of String(text || '').split('\n')) {
      if (/emiss/i.test(line)) { const d = Fields.dates(line); if (d.length) return d[0]; }
    }
    return Fields.dates(text)[0] || '';
  };

  const MONEY = /(?:R\$\s*)?(\d{1,3}(?:\.\d{3})+|\d+),(\d{2})(?!\d)/g;
  /** "1.234,56" -> 1234.56 */
  Fields.parseMoney = (s) => {
    const m = /^(?:R\$\s*)?(\d{1,3}(?:\.\d{3})+|\d+),(\d{2})$/.exec(String(s).trim());
    return m ? Number(m[1].replace(/\./g, '') + '.' + m[2]) : null;
  };

  /**
   * Valor total: último valor em reais encontrado em linha com "total" (exceto "subtotal"), na própria
   * linha ou na seguinte quando a linha do rótulo não tem valor. Retorna número ou null.
   */
  Fields.total = (text) => {
    const lines = String(text || '').split('\n');
    let best = null;
    lines.forEach((line, i) => {
      if (!/total/i.test(line.replace(/sub-?\s*total/gi, ''))) return; // "subtotal" sozinho não conta
      const pick = (s) => { let last = null, m; MONEY.lastIndex = 0; while ((m = MONEY.exec(s))) last = Fields.parseMoney(m[0]); return last; };
      let v = pick(line);
      if (v === null && lines[i + 1]) v = pick(lines[i + 1]);
      if (v !== null) best = v;
    });
    return best;
  };

  /** Todos os campos de um documento {ocrText, nfe}. Listas já sem repetição. */
  Fields.extract = (doc) => {
    const text = String((doc && doc.ocrText) || '');
    const cnpj = [], cpf = [], plates = [];
    // reaproveita o detector de dados pessoais, linha a linha, para tolerar espaços e quebras do OCR
    for (const line of text.split('\n')) {
      const ws = line.split(/\s+/).filter(Boolean).map((t, k) => ({ text: t, x0: k * 10, x1: k * 10 + 9, y0: 0, y1: 10 }));
      for (const f of Pii.find(ws)) {
        const digits = f.text.replace(/[^0-9A-Z]/g, '');
        if (f.type === 'cnpj') cnpj.push(digits); else if (f.type === 'cpf') cpf.push(digits); else plates.push(digits);
      }
    }
    return {
      cnpj: uniq(cnpj), cpf: uniq(cpf), placa: uniq(plates),
      datas: Fields.dates(text), data: Fields.mainDate(text),
      total: Fields.total(text),
      chaveNfe: doc && doc.nfe && doc.nfe.key ? String(doc.nfe.key) : ''
    };
  };

  const fmtCnpj = (d) => d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
  const fmtCpf = (d) => d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
  const fmtMoney = (v) => (v === null || v === undefined ? '' : v.toFixed(2).replace('.', ','));

  Fields.COLUMNS = ['Nome', 'Pasta', 'Etiquetas', 'Digitalizado em', 'Páginas', 'Data do documento', 'Datas encontradas', 'CNPJ', 'CPF', 'Placa', 'Valor total (R$)', 'Chave NF-e'];

  /** Linha do CSV de um documento; `protegido` deixa os campos extraídos em branco. */
  Fields.row = (doc, opts) => {
    const protegido = !!(opts && opts.protegido);
    const f = protegido ? { cnpj: [], cpf: [], placa: [], datas: [], data: '', total: null, chaveNfe: '' } : Fields.extract(doc);
    return [
      doc.name || '', doc.folder || '', (doc.tags || []).join(', '),
      doc.createdAt ? new Date(doc.createdAt).toISOString().slice(0, 10) : '', String(doc.pageCount || ''),
      f.data, f.datas.join(' | '), f.cnpj.map(fmtCnpj).join(' | '), f.cpf.map(fmtCpf).join(' | '), f.placa.join(' | '),
      fmtMoney(f.total), f.chaveNfe
    ];
  };

  /** Célula segura para planilha: neutraliza fórmulas (=, +, -, @, tab) e escapa aspas, ; e quebras de linha. */
  Fields.cell = (v) => {
    let s = String(v == null ? '' : v);
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+([.,]\d+)?$/.test(s)) s = "'" + s;
    return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };

  /** CSV com ';' (padrão do Excel em pt-BR), CRLF e BOM UTF-8. `rows` já em células de texto. */
  Fields.toCsv = (rows) => '\uFEFF' + [Fields.COLUMNS, ...rows].map((r) => r.map(Fields.cell).join(';')).join('\r\n') + '\r\n';

  /* ---------- Vencimentos e arquivo de calendário (.ics) ---------- */
  const DUE_KEY = /(?:data\s+de\s+)?(venc(?:imento|e|\.)|pagar\s+at[eé]|pag[aá]vel\s+at[eé]|data\s+limite|validade)/gi;
  const DUE_KEY_ONCE = new RegExp(DUE_KEY.source, 'gi');
  const dueLabel = (k) => (/validade/i.test(k) ? 'Validade' : /limite/i.test(k) ? 'Data limite' : /pag/i.test(k) ? 'Pagar até' : 'Vencimento');

  /** Datas ligadas a "vencimento", "pagar até", "data limite" ou "validade": na mesma linha, depois da palavra, ou na primeira data da linha seguinte (boletos trazem o rótulo acima do valor). */
  Fields.dueDates = (text) => {
    const lines = String(text || '').split('\n');
    const out = [], seen = new Set();
    const push = (date, label) => { const k = date + '|' + label; if (!seen.has(k)) { seen.add(k); out.push({ date, label }); } };
    lines.forEach((line, i) => {
      for (const m of line.matchAll(DUE_KEY)) {
        const label = dueLabel(m[1]);
        const rest = line.slice(m.index + m[0].length).replace(DUE_KEY_ONCE, ' ');
        const here = Fields.dates(rest);
        if (here.length) { push(here[0], label); continue; }
        let next = '';
        for (let k = i + 1; k < lines.length && k <= i + 4; k++) { if (lines[k].trim()) { next = lines[k].trim(); break; } } // o OCR costuma intercalar linhas em branco
        if (next && next.length <= 60 && !/venc|validade|emiss/i.test(next)) {
          const d = Fields.dates(next);
          if (d.length) push(d[0], label);
        }
      }
    });
    return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  };

  const icsEscape = (t) => String(t).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  /** Dobra linhas com mais de 75 bytes (RFC 5545), sem partir caracteres UTF-8. */
  const icsFold = (line) => {
    const enc = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
    const bytes = (c) => (enc ? enc.encode(c).length : c.length);
    const out = [];
    let cur = '', n = 0, limit = 75;
    for (const ch of line) {
      const b = bytes(ch);
      if (n + b > limit) { out.push(cur); cur = ' '; n = 1; limit = 75; }
      cur += ch; n += b;
    }
    out.push(cur);
    return out.join('\r\n');
  };
  const icsDay = (iso) => iso.replace(/-/g, '');
  const nextDay = (iso) => {
    const [y, m, d] = iso.split('-').map(Number);
    const t = new Date(Date.UTC(y, m - 1, d + 1));
    return t.getUTCFullYear() + pad(t.getUTCMonth() + 1) + pad(t.getUTCDate());
  };

  /** Arquivo .ics (eventos de dia inteiro com lembretes às 9h do dia anterior e do próprio dia).
   * events: [{ uid, date:'AAAA-MM-DD', summary, description }]. Não leva o texto do documento, só o que for passado. */
  Fields.toIcs = (events, opts) => {
    const now = (opts && opts.now) || new Date();
    const stamp = now.getUTCFullYear() + pad(now.getUTCMonth() + 1) + pad(now.getUTCDate()) + 'T' + pad(now.getUTCHours()) + pad(now.getUTCMinutes()) + pad(now.getUTCSeconds()) + 'Z';
    const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Azure Scanner//Vencimentos//PT-BR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
    for (const e of events || []) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date)) continue;
      L.push('BEGIN:VEVENT', 'UID:' + icsEscape(e.uid), 'DTSTAMP:' + stamp,
        'DTSTART;VALUE=DATE:' + icsDay(e.date), 'DTEND;VALUE=DATE:' + nextDay(e.date),
        'SUMMARY:' + icsEscape(e.summary), 'DESCRIPTION:' + icsEscape(e.description || ''), 'TRANSP:TRANSPARENT',
        'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsEscape(e.summary), 'TRIGGER:-PT15H', 'END:VALARM',
        'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsEscape(e.summary), 'TRIGGER:PT9H', 'END:VALARM',
        'END:VEVENT');
    }
    L.push('END:VCALENDAR');
    return L.map(icsFold).join('\r\n') + '\r\n';
  };


  /* ---------- Intercâmbio com o Prosperity (contas a pagar) ----------
   * Gera o JSON que o "Restaurar backup" do Prosperity já aceita (app 'prosperity', format 3). Só metadados:
   * nome, valor, vencimento e uma nota. O PDF e o texto reconhecido não entram no arquivo. */

  /** Hash determinístico de 128 bits (cyrb128) formatado como UUID v4: o mesmo documento+data gera sempre o mesmo id. */
  Fields.stableUuid = (str) => {
    let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
    const s = String(str);
    for (let i = 0; i < s.length; i++) {
      const k = s.charCodeAt(i);
      h1 = h2 ^ Math.imul(h1 ^ k, 597399067); h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
      h3 = h4 ^ Math.imul(h3 ^ k, 951274213); h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
    }
    h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067); h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
    h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213); h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
    const hex = [(h1 ^ h2 ^ h3 ^ h4) >>> 0, (h2 ^ h1) >>> 0, (h3 ^ h1) >>> 0, (h4 ^ h1) >>> 0]
      .map((n) => n.toString(16).padStart(8, '0')).join('');
    return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-4' + hex.slice(13, 16) + '-' +
      '89ab'[parseInt(hex.charAt(16), 16) & 3] + hex.slice(17, 20) + '-' + hex.slice(20, 32);
  };

  /** "dd/mm/aaaa" (ou "d/m/aa") -> "AAAA-MM-DD"; '' se inválida ou inexistente no calendário. */
  Fields.parseDateBr = (s) => {
    const m = /^\s*(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4}|\d{2})\s*$/.exec(String(s));
    if (!m) return '';
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    const mo = Number(m[2]), d = Number(m[1]);
    const t = new Date(Date.UTC(y, mo - 1, d));
    if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return '';
    return String(y).padStart(4, '0') + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  };

  /** Reais (número ou texto "1.234,56") -> centavos inteiros; null se inválido ou <= 0. */
  Fields.toCents = (v) => {
    const n = typeof v === 'number' ? v : Fields.parseMoney(String(v).replace(/^\s*R\$\s*/, '')
      .replace(/^(\d+)$/, '$1,00'));
    if (n === null || !isFinite(n)) return null;
    const c = Math.round(n * 100);
    return Number.isSafeInteger(c) && c > 0 ? c : null;
  };

  /** "Parcela 3/12", "parcela 03 de 12", "Prestação: 3/12" -> { no, total } ou null. Não confunde com data (03/12/2026). */
  Fields.parseInstallment = (text) => {
    const m = /(?:parcela|parc\.?|presta[cç][aã]o|prest\.?)\s*(?:n[º°o.]*\s*)?[:\-]?\s*(\d{1,3})\s*(?:\/|de|-)\s*(\d{1,3})(?!\d|\s*[\/.]\d)/i.exec(String(text || ''));
    if (!m) return null;
    const no = Number(m[1]), total = Number(m[2]);
    return total >= 2 && total <= 480 && no >= 1 && no <= total ? { no, total } : null;
  };

  const addMonths = (ym, n) => {
    const t = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + n;
    return String(Math.floor(t / 12)).padStart(4, '0') + '-' + String(t % 12 + 1).padStart(2, '0');
  };
  const dateIn = (ym, day) => {
    const last = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate();
    return ym + '-' + String(Math.min(day, last)).padStart(2, '0');
  };
  /** Mesma regra do Prosperity (bills.js: instanceId): série + mês = id fixo, então reexportar não duplica. */
  Fields.instanceId = (seriesId, ym) => seriesId.slice(0, -6) + ym.replace('-', '');

  /**
   * bills: [{ docId, name, dueOn:'AAAA-MM-DD', cents, note?, series? }] -> JSON (texto) no formato de backup do Prosperity.
   * series (opcional): { key, no, total, day?, expand? } transforma a conta numa parcela de uma série "installment".
   *   key  = identifica a série (a mesma chave em vários itens = mesma série, como num carnê);
   *   expand = também gera as parcelas seguintes (no+1..total) com o mesmo valor, no mesmo dia, marcadas como estimadas.
   * Sem group_id: o Prosperity coloca no grupo padrão. Valor marcado como estimado (veio de OCR): confirmar ao pagar.
   */
  Fields.toProsperity = (bills, opts) => {
    const now = (opts && opts.now) || new Date();
    const rows = [];
    const base = (b, due, cents) => ({
      id: Fields.stableUuid('azure-scanner:' + b.docId + ':' + due),
      name: String(b.name).replace(/\s+/g, ' ').trim().slice(0, 80),
      amount_cents: cents,
      amount_estimated: b.estimated !== false,
      due_on: due,
      category: null,
      note: String(b.note || 'Criada pelo Azure Scanner. Confira valor e vencimento no documento original.').slice(0, 300)
    });
    for (const b of bills) {
      const sr = b.series;
      if (!sr) { rows.push(base(b, b.dueOn, b.cents)); continue; }
      if (!Number.isInteger(sr.no) || !Number.isInteger(sr.total) || sr.no < 1 || sr.no > sr.total || sr.total > 480) throw new Error('parcela inválida');
      const series_id = Fields.stableUuid('azure-scanner:series:' + sr.key);
      const day = sr.day || Number(b.dueOn.slice(8)), first = b.dueOn.slice(0, 7);
      const last = sr.expand ? sr.total : sr.no;
      for (let n = sr.no; n <= last; n++) {
        const ym = addMonths(first, n - sr.no);
        const due = n === sr.no ? b.dueOn : dateIn(ym, day);
        rows.push({
          ...base(b, due, b.cents), ...(n === sr.no ? {} : { amount_estimated: true }), id: Fields.instanceId(series_id, ym), series_id, series_kind: 'installment', series_day: day,
          ref_month: ym, installment_no: n, installment_total: sr.total, ...(n === sr.no ? {} : { note: 'Parcela prevista pelo Azure Scanner (mesmo valor e dia da parcela lida). Confira no carnê.' })
        });
      }
    }
    const seen = new Set();
    for (const r of rows) { if (seen.has(r.id)) throw new Error('duas parcelas no mesmo mês da mesma série'); seen.add(r.id); }
    return JSON.stringify({ app: 'prosperity', format: 3, exported_at: now.toISOString(), default_group: null, groups: [], bills: rows, receipts: [] }, null, 2);
  };

  root.Fields = Fields;
  if (typeof module !== 'undefined' && module.exports) module.exports = Fields;
})(typeof self !== 'undefined' ? self : this);
