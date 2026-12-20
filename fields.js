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

  root.Fields = Fields;
  if (typeof module !== 'undefined' && module.exports) module.exports = Fields;
})(typeof self !== 'undefined' ? self : this);
