/* Azure Scanner - detecção de dados pessoais (CPF, CNPJ, placas) a partir das palavras do OCR.
 * Parte pura (sem DOM), testável em Node. CPF e CNPJ são validados pelos dígitos verificadores;
 * placas (antiga e Mercosul) não têm dígito verificador, então entram só como sugestão para o usuário conferir. */
(function (root) {
  'use strict';
  const Pii = {};
  Pii.TYPES = ['cnpj', 'cpf', 'placa'];

  const digitsOf = (s) => String(s).replace(/\D/g, '');

  Pii.validCpf = (d) => {
    d = digitsOf(d);
    if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
    for (let n = 9; n <= 10; n++) {
      let sum = 0;
      for (let i = 0; i < n; i++) sum += (d.charCodeAt(i) - 48) * (n + 1 - i);
      const dv = (sum * 10) % 11 % 10;
      if (dv !== d.charCodeAt(n) - 48) return false;
    }
    return true;
  };

  Pii.validCnpj = (d) => {
    d = digitsOf(d);
    if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false;
    for (let n = 12; n <= 13; n++) {
      let sum = 0, w = n - 7;
      for (let i = 0; i < n; i++) { sum += (d.charCodeAt(i) - 48) * w; w = w === 2 ? 9 : w - 1; }
      const r = sum % 11;
      const dv = r < 2 ? 0 : 11 - r;
      if (dv !== d.charCodeAt(n) - 48) return false;
    }
    return true;
  };

  /** 'antiga' (ABC-1234), 'mercosul' (ABC1D23) ou null. */
  Pii.plateKind = (s) => {
    const t = String(s).replace(/[\s-]/g, '');
    if (/^[A-Z]{3}\d{4}$/.test(t)) return 'antiga';
    if (/^[A-Z]{3}\d[A-Z]\d{2}$/.test(t)) return 'mercosul';
    return null;
  };

  // separadores opcionais entre os grupos (o OCR costuma inserir ou perder pontos e espaços)
  const RE = {
    cnpj: /(?<!\d)\d{2}[. ]?\d{3}[. ]?\d{3} ?\/? ?\d{4} ?-? ?\d{2}(?!\d)/g,
    cpf: /(?<!\d)\d{3}[. ]?\d{3}[. ]?\d{3} ?-? ?\d{2}(?!\d)/g,
    placa: /(?<![A-Za-z0-9])[A-Z]{3}[- ]?\d[A-Z0-9]\d{2}(?![A-Za-z0-9])/g
  };

  /** Agrupa palavras em linhas (por sobreposição vertical), preservando a ordem de leitura. */
  Pii.groupLines = (words) => {
    const lines = [];
    let cur = null;
    words.forEach((w, i) => {
      const cy = (w.y0 + w.y1) / 2, h = Math.max(1, w.y1 - w.y0);
      if (cur && Math.abs(cy - cur.cy) <= Math.max(cur.h, h) * 0.6) { cur.items.push(i); cur.cy = (cur.cy * (cur.items.length - 1) + cy) / cur.items.length; cur.h = Math.max(cur.h, h); }
      else { cur = { items: [i], cy, h }; lines.push(cur); }
    });
    return lines.map((l) => l.items);
  };

  /**
   * Procura dados pessoais nas palavras de uma página: [{x0,y0,x1,y1,text}] em pixels.
   * Devolve [{type, text, boxes, wordIdx}] sem sobreposição; CNPJ tem prioridade sobre CPF, que
   * tem prioridade sobre placa. `text` é o trecho como lido pelo OCR.
   */
  Pii.find = (words) => {
    const out = [];
    for (const idxs of Pii.groupLines(words || [])) {
      // texto da linha e mapa char -> palavra
      let s = '';
      const spans = [];
      idxs.forEach((wi, k) => {
        if (k) s += ' ';
        spans.push({ wi, a: s.length, b: s.length + words[wi].text.length });
        s += words[wi].text;
      });
      const used = new Array(s.length).fill(false);
      for (const type of Pii.TYPES) {
        RE[type].lastIndex = 0;
        let m;
        while ((m = RE[type].exec(s))) {
          const a = m.index, b = a + m[0].length;
          let ok = true;
          for (let c = a; c < b; c++) if (used[c]) { ok = false; break; }
          if (ok && type === 'cnpj') ok = Pii.validCnpj(m[0]);
          if (ok && type === 'cpf') ok = Pii.validCpf(m[0]);
          if (ok && type === 'placa') ok = !!Pii.plateKind(m[0]);
          if (!ok) { RE[type].lastIndex = a + 1; continue; }
          for (let c = a; c < b; c++) used[c] = true;
          const boxes = [], wordIdx = [];
          for (const sp of spans) {
            const lo = Math.max(a, sp.a), hi = Math.min(b, sp.b);
            if (hi <= lo) continue;
            const w = words[sp.wi], len = Math.max(1, sp.b - sp.a), wd = w.x1 - w.x0;
            // palavra só em parte coberta (ex.: "CPF:123...") recebe tarja proporcional ao trecho
            boxes.push({ x0: w.x0 + wd * (lo - sp.a) / len, y0: w.y0, x1: w.x0 + wd * (hi - sp.a) / len, y1: w.y1 });
            wordIdx.push(sp.wi);
          }
          out.push({ type, text: m[0], boxes, wordIdx });
          RE[type].lastIndex = b;
        }
      }
    }
    return out;
  };

  /** Tarjas (com folga) das ocorrências escolhidas, limitadas à imagem w x h. */
  Pii.boxesFor = (findings, pad, w, h) => {
    const out = [];
    for (const f of findings) for (const b of f.boxes) {
      const p = pad == null ? 3 : pad;
      out.push({ x0: Math.max(0, Math.floor(b.x0 - p)), y0: Math.max(0, Math.floor(b.y0 - p)), x1: Math.min(w, Math.ceil(b.x1 + p)), y1: Math.min(h, Math.ceil(b.y1 + p)) });
    }
    return out;
  };

  const overlaps = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

  /** Palavras que sobrevivem à tarja: fora da camada de texto toda palavra tocada por alguma tarja. */
  Pii.surviving = (words, boxes) => words.filter((w) => !boxes.some((b) => overlaps(w, b)));

  /** Texto corrido a partir de palavras, uma linha por linha visual. */
  Pii.wordsToText = (words) => Pii.groupLines(words).map((idxs) => idxs.map((i) => words[i].text).join(' ')).join('\n');

  /** Texto mostrado na lista de conferência: só os 2 últimos caracteres úteis aparecem. */
  Pii.maskForDisplay = (text) => {
    const t = String(text);
    let keep = 2, out = '';
    for (let i = t.length - 1; i >= 0; i--) {
      const ch = t[i];
      if (/[A-Za-z0-9]/.test(ch)) { if (keep > 0) { out = ch + out; keep--; } else out = '•' + out; } else out = ch + out;
    }
    return out;
  };

  root.Pii = Pii;
  if (typeof module !== 'undefined' && module.exports) module.exports = Pii;
})(typeof self !== 'undefined' ? self : this);
