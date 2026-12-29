/* Azure Scanner - leitura de códigos de barras/QR e validação da chave de acesso da NF-e.
 * A leitura usa o BarcodeDetector do navegador (Android/Chrome) quando existe; senão, o ZXing (zxing.min.js, Apache-2.0),
 * carregado só nesse momento. A parte de validação é pura (sem DOM) e testável em Node. */
(function (root) {
  'use strict';
  const Codes = {};
  Codes.VENDOR_SCRIPT = './zxing.min.js';
  Codes.MAX_PAGES = 6;        // páginas examinadas por documento
  Codes.MAX_CODES = 8;        // códigos guardados por documento
  Codes.MAX_TEXT = 600;       // tamanho máximo de cada texto guardado

  const UF = { 11: 'RO', 12: 'AC', 13: 'AM', 14: 'RR', 15: 'PA', 16: 'AP', 17: 'TO', 21: 'MA', 22: 'PI', 23: 'CE', 24: 'RN', 25: 'PB',
    26: 'PE', 27: 'AL', 28: 'SE', 29: 'BA', 31: 'MG', 32: 'ES', 33: 'RJ', 35: 'SP', 41: 'PR', 42: 'SC', 43: 'RS', 50: 'MS', 51: 'MT',
    52: 'GO', 53: 'DF' };

  /** Dígito verificador (módulo 11, pesos 2..9 da direita para a esquerda) dos 43 primeiros dígitos. */
  Codes.nfeCheckDigit = (first43) => {
    let sum = 0, w = 2;
    for (let i = first43.length - 1; i >= 0; i--) { sum += (first43.charCodeAt(i) - 48) * w; w = w === 9 ? 2 : w + 1; }
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };

  /** Valida e decompõe uma chave de 44 dígitos. Retorna null se não for uma chave válida. */
  Codes.parseNfeKey = (key) => {
    const k = String(key || '').replace(/\D/g, '');
    if (k.length !== 44) return null;
    if (Codes.nfeCheckDigit(k.slice(0, 43)) !== +k[43]) return null;
    const uf = UF[+k.slice(0, 2)];
    const mm = +k.slice(4, 6);
    if (!uf || mm < 1 || mm > 12) return null;
    const model = k.slice(20, 22);
    return {
      key: k, uf, year: 2000 + +k.slice(2, 4), month: mm, cnpj: k.slice(6, 20), model, serie: +k.slice(22, 25), number: +k.slice(25, 34),
      kind: model === '55' ? 'NF-e' : model === '65' ? 'NFC-e' : model === '57' ? 'CT-e' : 'DF-e'
    };
  };

  Codes.formatNfeKey = (key) => String(key).replace(/\D/g, '').replace(/(\d{4})(?=\d)/g, '$1 ');
  Codes.formatCnpj = (c) => String(c).replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');

  /** Procura em um texto (OCR, URL de QR) a primeira chave de NF-e válida; aceita grupos separados por espaço ou ponto. */
  Codes.findNfeKey = (text) => {
    const t = String(text || '');
    const runs = t.match(/\d(?:[ .\-]?\d)+/g) || [];
    for (const run of runs) {
      const d = run.replace(/\D/g, '');
      for (let i = 0; i + 44 <= d.length && i < 40; i++) {
        const p = Codes.parseNfeKey(d.slice(i, i + 44));
        if (p) return p;
      }
    }
    return null;
  };

  /** Resumo pronto para guardar no documento: chave validada + códigos lidos (sem duplicatas). */
  Codes.summarize = (codes, ocrText) => {
    const seen = new Set(), list = [];
    let nfe = null;
    for (const c of codes || []) {
      const text = String(c.text || '').slice(0, Codes.MAX_TEXT);
      if (!text || seen.has(text)) continue;
      seen.add(text);
      if (!nfe) nfe = Codes.findNfeKey(text);
      if (list.length < Codes.MAX_CODES) list.push({ format: String(c.format || ''), text });
    }
    if (!nfe) nfe = Codes.findNfeKey(ocrText);
    return { nfe: nfe ? { key: nfe.key, uf: nfe.uf, cnpj: nfe.cnpj, number: nfe.number, serie: nfe.serie, kind: nfe.kind, year: nfe.year, month: nfe.month, fromOcr: !list.some((c) => Codes.findNfeKey(c.text)) } : null, codes: list };
  };

  /** Texto indexável para a busca da biblioteca. */
  Codes.searchText = (d) => [d.nfe && d.nfe.key, d.nfe && Codes.formatNfeKey(d.nfe.key), ...((d.codes || []).map((c) => c.text))].filter(Boolean).join(' ').toLowerCase();

  // ------------------------------------------------------------------ leitura (precisa de DOM)

  const FORMATS = ['code_128', 'qr_code', 'ean_13', 'code_39', 'itf', 'data_matrix'];
  let zxingPromise = null;
  function loadZxing() {
    if (root.ZXing) return Promise.resolve(root.ZXing);
    if (!zxingPromise) {
      zxingPromise = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = Codes.VENDOR_SCRIPT;
        s.onload = () => (root.ZXing ? resolve(root.ZXing) : reject(new Error('ZXing indisponível.')));
        s.onerror = () => reject(new Error('Leitor de códigos (zxing.min.js) não encontrado nesta instalação do app.'));
        document.head.appendChild(s);
      }).catch((e) => { zxingPromise = null; throw e; });
    }
    return zxingPromise;
  }

  Codes.nativeAvailable = () => typeof root.BarcodeDetector === 'function';

  function zxingDecode(Z, imageData) {
    const { width, height, data } = imageData;
    const lum = new Uint8ClampedArray(width * height);
    for (let i = 0, j = 0; j < lum.length; i += 4, j++) lum[j] = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000;
    const hints = new Map();
    hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.CODE_128, Z.BarcodeFormat.QR_CODE, Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.CODE_39, Z.BarcodeFormat.ITF, Z.BarcodeFormat.DATA_MATRIX]);
    hints.set(Z.DecodeHintType.TRY_HARDER, true);
    const reader = new Z.MultiFormatReader();
    reader.setHints(hints);
    const bmp = new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.RGBLuminanceSource(lum, width, height)));
    try {
      const r = reader.decode(bmp);
      return { format: Z.BarcodeFormat[r.getBarcodeFormat()].toLowerCase(), text: r.getText() };
    } catch (e) { return null; }
  }

  /** Lê os códigos de uma imagem (JPEG em bytes). Retorna [{format, text}]. */
  Codes.readImage = async (jpegBytes) => {
    const blob = new Blob([jpegBytes], { type: 'image/jpeg' });
    const bmp = await createImageBitmap(blob);
    try {
      if (Codes.nativeAvailable()) {
        try {
          const det = new root.BarcodeDetector({ formats: FORMATS.filter((f) => !root.BarcodeDetector.getSupportedFormats || true) });
          const found = await det.detect(bmp);
          if (found.length) return found.map((f) => ({ format: f.format, text: f.rawValue }));
        } catch (e) { /* cai para o ZXing */ }
      }
      const Z = await loadZxing();
      const out = [];
      for (const side of [1600, 2600]) {
        const k = Math.min(1, side / Math.max(bmp.width, bmp.height));
        const w = Math.max(8, Math.round(bmp.width * k)), h = Math.max(8, Math.round(bmp.height * k));
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        const cx = cv.getContext('2d', { willReadFrequently: true });
        cx.drawImage(bmp, 0, 0, w, h);
        // a página inteira e, se falhar, a faixa superior e a inferior (onde ficam os códigos de um DANFE/cupom)
        const bands = [[0, h], [0, Math.round(h * 0.45)], [Math.round(h * 0.55), h - Math.round(h * 0.55)]];
        for (const [y, hh] of bands) {
          await new Promise((res) => setTimeout(res, 0)); // devolve o controle ao navegador entre as tentativas (a decodificação é síncrona)
          const r = zxingDecode(Z, cx.getImageData(0, y, w, hh));
          if (r) { out.push(r); break; }
        }
        if (out.length || k === 1) break;
      }
      return out;
    } finally { if (bmp.close) bmp.close(); }
  };

  /** Examina as páginas (até MAX_PAGES) e devolve {nfe, codes}. Nunca lança: falha de leitura vira resultado vazio. */
  Codes.PAGE_TIMEOUT_MS = 25000;
  Codes.scanPages = async (jpegList, ocrText) => {
    const all = [];
    for (let i = 0; i < Math.min(jpegList.length, Codes.MAX_PAGES); i++) {
      let t;
      const limit = new Promise((_, rej) => { t = setTimeout(() => rej(new Error('leitura de códigos demorou demais')), Codes.PAGE_TIMEOUT_MS); });
      try { all.push(...(await Promise.race([Codes.readImage(jpegList[i]), limit]))); } catch (e) { /* segue para a próxima página */ }
      finally { clearTimeout(t); }
    }
    return Codes.summarize(all, ocrText);
  };

  root.Codes = Codes;
  if (typeof module !== 'undefined' && module.exports) module.exports = Codes;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this));
