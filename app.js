/* Azure Scanner - interface (Etapas 1 e 2). Depende de core.js. */
(function () {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  // escolha explícita do usuário no toggle de OCR (null = ainda não escolheu, usa o padrão)
  let ocrUserChoice = null;
  const FILTER_LABELS = { auto: 'Automático', original: 'Cor original', gray: 'Cinza', bw: 'Preto e branco', contrast: 'Contraste' };

  const APP_INFO = window.AZURE_SCANNER_VERSION;
  document.getElementById('splashVersion').textContent = 'v' + APP_INFO.version;

  const state = {
    session: [],      // páginas: {orig:{jpeg,w,h}, thumbUrl, filter, shadows, rendered}
    current: null,    // página em revisão
    stream: null,
    importQueue: [],
    defaults: { filter: 'original', shadows: false }, // padrão recomendado: cor original; última escolha reaproveitada no lote
    lastDocs: [],
    selectMode: false,
    selected: new Set()
  };

  /* ---------- Utilidades ---------- */
  let toastTimer = null;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
  }

  function show(id) {
    ['home', 'camera', 'review', 'tray', 'settings', 'plates', 'plateLive'].forEach((v) => { $('#' + v).hidden = v !== id; });
  }

  function uid() {
    return crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2);
  }

  function stamp(d) {
    const p = (n) => String(n).padStart(2, '0');
    return 'Digitalização ' + d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
      ' ' + p(d.getHours()) + p(d.getMinutes());
  }

  function cleanText(s, max) {
    return String(s || '').replace(/\s+/g, ' ').trim().slice(0, max);
  }

  function parseTags(s) {
    const seen = new Set();
    return String(s || '').split(',').map((t) => cleanText(t, 30)).filter((t) => {
      if (!t || seen.has(t.toLowerCase())) return false;
      seen.add(t.toLowerCase());
      return true;
    }).slice(0, 12);
  }

  function blobFromBytes(bytes, type) {
    return new Blob([bytes], { type });
  }

  function canvasFromRGBA(img) {
    const c = document.createElement('canvas');
    c.width = img.w;
    c.height = img.h;
    c.getContext('2d').putImageData(new ImageData(img.data, img.w, img.h), 0, 0);
    return c;
  }

  function encodeJpeg(canvas, q) {
    return new Promise((res, rej) => canvas.toBlob(async (b) => {
      if (!b) { rej(new Error('Falha ao codificar JPEG')); return; }
      res(new Uint8Array(await b.arrayBuffer()));
    }, 'image/jpeg', q));
  }

  /* ---------- Armazenamento (IndexedDB) ---------- */
  const DB_NAME = 'azure-scanner', STORE = 'docs';

  function openDB() {
    return new Promise((res, rej) => {
      const r = indexedDB.open(DB_NAME, 2);
      r.onupgradeneeded = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
        if (!db.objectStoreNames.contains('config')) db.createObjectStore('config', { keyPath: 'key' });
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }

  function dbRun(mode, fn) {
    return openDB().then((db) => new Promise((res, rej) => {
      const t = db.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      t.oncomplete = () => { db.close(); res(req ? req.result : undefined); };
      t.onerror = () => { db.close(); rej(t.error); };
      t.onabort = () => { db.close(); rej(t.error || new Error('Transação abortada')); };
    }));
  }

  const saveDoc = (doc) => dbRun('readwrite', (s) => s.put(doc));
  const deleteDoc = (id) => dbRun('readwrite', (s) => s.delete(id));
  const listDocs = () => dbRun('readonly', (s) => s.getAll());
  const getDoc = (id) => dbRun('readonly', (s) => s.get(id));

  /** Configuração do cofre de identidade (ID da credencial e salt PRF; nunca a chave). */
  /* ---------- Biblioteca ---------- */
  function docFolder(d) { return cleanText(d.folder, 40); }
  function docTags(d) { return Array.isArray(d.tags) ? d.tags : []; }

  function refreshFolderControls(docs) {
    const folders = Array.from(new Set(docs.map(docFolder).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'pt-BR'));
    const sel = $('#folderSelect');
    const current = sel.value;
    sel.textContent = '';
    sel.appendChild(new Option(I18N.t('home.allFolders'), ''));
    folders.forEach((f) => sel.appendChild(new Option(f, f)));
    sel.value = folders.includes(current) ? current : '';

    const dl = $('#folderList');
    dl.textContent = '';
    folders.forEach((f) => { const o = document.createElement('option'); o.value = f; dl.appendChild(o); });
  }

  /** Resumo para o Azure Den: até 2 KB neste navegador, só com a permissão dada no Den. Nada sai do aparelho. */
  function resumoDen(docs) {
    try {
      if (!(localStorage.getItem('azure-den.resumo.ok') || '').split(' ').includes('scanner')) return;
      const d = { total: docs.length, lista: [...docs].sort((a, b) => b.createdAt - a.createdAt).slice(0, 3).map((x) => [String(x.name).slice(0, 60), x.createdAt, x.pageCount]) };
      const k = 'azure-den.resumo.scanner'; let s = JSON.stringify(d); if (!(localStorage.getItem(k) || '').endsWith(s + '}')) localStorage.setItem(k, `{"v":1,"em":${Date.now()},"dados":${s}}`);
    } catch (e) { /* sem espaço ou sem acesso: o app segue igual */ }
  }

  async function renderLibrary() {
    const docs = (await listDocs()).filter((d) => d.kind !== 'identity' && !d.deletedAt).sort((a, b) => b.createdAt - a.createdAt);
    state.lastDocs = docs;
    resumoDen(docs);
    refreshFolderControls(docs);

    const term = cleanText($('#searchInput').value, 80).toLowerCase();
    const folder = $('#folderSelect').value;
    const visible = docs.filter((d) => {
      if (folder && docFolder(d) !== folder) return false;
      if (!term) return true;
      return d.name.toLowerCase().includes(term) ||
        (d.ocrText || '').toLowerCase().includes(term) ||
        Codes.searchText(d).includes(term) ||
        docFolder(d).toLowerCase().includes(term) ||
        docTags(d).some((t) => t.toLowerCase().includes(term));
    });

    // seleção só guarda documentos que continuam visíveis
    state.selected = new Set(Core.pruneSelection([...state.selected], visible.map((d) => d.id)));
    updateBulkBar(visible.length);

    const ul = $('#library');
    ul.textContent = '';
    if (!visible.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = docs.length
        ? I18N.t('home.emptyFilter')
        : I18N.t('home.empty');
      ul.appendChild(li);
      return;
    }
    visible.forEach((d) => ul.appendChild(documentItem(d)));
  }

  function documentItem(d) {
    const li = document.createElement('li');
    if (state.selectMode) {
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.className = 'select-box';
      box.checked = state.selected.has(d.id);
      box.setAttribute('aria-label', I18N.t('bulk.select', { name: d.name }));
      box.addEventListener('change', () => {
        if (box.checked) state.selected.add(d.id); else state.selected.delete(d.id);
        li.classList.toggle('selected', box.checked);
        updateBulkBar(state.lastDocs.length);
      });
      li.classList.toggle('selected', box.checked);
      li.appendChild(box);
    }

    if (d.thumb) {
      const img = document.createElement('img');
      img.className = 'doc-thumb';
      img.alt = '';
      const thumbUrl = URL.createObjectURL(d.thumb);
      // a URL só precisa existir até a imagem carregar; liberar depois evita vazamento a cada renderização
      const releaseThumb = () => URL.revokeObjectURL(thumbUrl);
      img.addEventListener('load', releaseThumb, { once: true });
      img.addEventListener('error', releaseThumb, { once: true });
      img.src = thumbUrl;
      li.appendChild(img);
    }
    const name = document.createElement('div');
    name.className = 'doc-name';
    name.textContent = d.name;
    li.appendChild(name);

    if (docFolder(d)) {
      const f = document.createElement('div');
      f.className = 'folder';
      f.textContent = '📁 ' + docFolder(d);
      li.appendChild(f);
    }

    const meta = document.createElement('div');
    meta.className = 'doc-meta';
    meta.textContent = new Date(d.createdAt).toLocaleString('pt-BR') + ' · ' +
      d.pageCount + (d.pageCount === 1 ? ' página' : ' páginas');
    li.appendChild(meta);

    if (docTags(d).length) {
      const tags = document.createElement('div');
      tags.className = 'tags';
      docTags(d).forEach((t) => {
        const chip = document.createElement('span');
        chip.className = 'tag';
        chip.textContent = t;
        tags.appendChild(chip);
      });
      li.appendChild(tags);
    }

    if (d.nfe || (d.codes && d.codes.length)) li.appendChild(codesBox(d));

    if (d.ocrText) {
      const det = document.createElement('details');
      det.className = 'ocr-text';
      const sum = document.createElement('summary');
      sum.textContent = I18N.t('doc.recognized');
      const pre = document.createElement('pre');
      pre.textContent = d.ocrText;
      det.append(sum, pre);
      li.appendChild(det);
    }

    if (d.ocrText) li.appendChild(translationBox(d));

    const actions = document.createElement('div');
    actions.className = 'doc-actions';
    actions.appendChild(actionButton(I18N.t('btn.view'), 'secondary', () => openViewer(d)));
    actions.appendChild(actionButton(I18N.t('btn.open'), 'secondary', () => openDocument(d)));
    actions.appendChild(actionButton(I18N.t('btn.install'), 'secondary', () => downloadDocument(d)));
    actions.appendChild(actionButton(I18N.t('btn.print'), 'secondary', () => printDocument(d)));
    if (d.ocrText) actions.appendChild(actionButton(I18N.t('btn.copyText'), 'secondary', () => copyText(d)));
    if (d.ocrText) actions.appendChild(actionButton(I18N.t('btn.ics'), 'secondary', () => exportIcs(d)));
    if (d.ocrText) actions.appendChild(actionButton(I18N.t('btn.prosp'), 'secondary', () => exportProsperity(d)));
    if (navigator.canShare) actions.appendChild(actionButton(I18N.t('btn.share'), 'secondary', () => shareDocument(d)));
    if (folderSupported()) actions.appendChild(actionButton(I18N.t('btn.toFolder'), 'secondary', () => copyDocsToFolder([d], { interactive: true })));
    actions.appendChild(actionButton(I18N.t('btn.rename'), 'secondary', () => renameDocument(d)));
    actions.appendChild(actionButton(I18N.t('btn.redact'), 'secondary', () => redactDocument(d)));
    if (d.pageCount > 1) actions.appendChild(actionButton(I18N.t('btn.split'), 'secondary', () => splitDocument(d)));
    actions.appendChild(actionButton(I18N.t('btn.organize'), 'secondary', () => organizeDocument(d)));
    actions.appendChild(actionButton(I18N.t('btn.delete'), 'secondary danger', () => removeDocument(d)));
    li.appendChild(actions);
    return li;
  }

  /* ---------- Seleção múltipla (Etapa 4, subetapa 2) ---------- */
  function updateBulkBar() {
    const n = state.selected.size;
    $('#btnSelectMode').textContent = I18N.t(state.selectMode ? 'btn.done' : 'btn.select');
    $('#btnSelectMode').setAttribute('aria-pressed', String(state.selectMode));
    $('#bulkBar').hidden = !state.selectMode;
    $('#bulkCount').textContent = I18N.t('bulk.count', { n });
    $('#btnBulkOrganize').disabled = n === 0;
    $('#btnBulkTrash').disabled = n === 0;
    $('#btnBulkMerge').disabled = n < 2;
    $('#btnBulkCsv').disabled = n === 0;
    $('#btnBulkProsp').disabled = n === 0;
  }

  function setSelectMode(on) {
    state.selectMode = on;
    if (!on) state.selected.clear();
    renderLibrary();
  }

  async function bulkOrganize() {
    const ids = [...state.selected];
    if (!ids.length) return;
    const pasta = prompt('Pasta para os ' + ids.length + ' documentos (deixe em branco para remover):', '');
    if (pasta === null) return;
    const etiquetas = prompt('Etiquetas separadas por vírgula (deixe em branco para remover):', '');
    if (etiquetas === null) return;
    for (const id of ids) {
      const d = await getDoc(id);
      if (!d) continue;
      d.folder = cleanText(pasta, 40);
      d.tags = parseTags(etiquetas);
      await saveDoc(d);
    }
    toast('Organização aplicada a ' + ids.length + (ids.length === 1 ? ' documento.' : ' documentos.'));
    state.selected.clear();
    renderLibrary();
  }

  /* ---------- Juntar e dividir documentos salvos ---------- */
  /** Páginas {w,h,jpeg,extra} de um documento salvo; lança erro com o motivo se não der. */
  async function docPages(d) {
    if (!d.pdf) throw new Error(I18N.t('mix.noPdf', { name: d.name }));
    const bytes = new Uint8Array(await d.pdf.arrayBuffer());
    if (Backup.isEncryptedPdf(bytes)) throw new Error(I18N.t('mix.protected', { name: d.name }));
    const pages = Core.extractPdfPages(bytes);
    if (!pages) throw new Error(I18N.t('mix.foreign', { name: d.name }));
    return pages;
  }

  /** Monta o registro de um documento novo a partir de páginas já extraídas. */
  async function docFromPages(pages, fields) {
    return Object.assign({
      id: uid(), createdAt: Date.now(), pageCount: pages.length, folder: '', tags: [],
      thumb: await makeThumb(pages[0]), images: pages.map((x) => x.jpeg),
      pdf: blobFromBytes(Core.buildPdf(pages), 'application/pdf'), ocrText: '', ocrLang: ''
    }, fields);
  }

  /** Grava os novos e manda os originais para a lixeira; desfaz tudo se algo falhar. */
  async function commitMix(created, originals) {
    const verdict = await checkSpaceFor(created);
    if (verdict.level === 'block') throw Object.assign(new Error('space'), { spaceBlock: verdict });
    const saved = [];
    try {
      for (const d of created) { await saveDoc(d); saved.push(d.id); }
      const now = Date.now();
      for (const o of originals) { o.deletedAt = now; await saveDoc(o); }
    } catch (err) {
      for (const id of saved) { try { await deleteDoc(id); } catch (e2) { /* melhor esforço */ } }
      for (const o of originals) { if (o.deletedAt) { delete o.deletedAt; try { await saveDoc(o); } catch (e3) { /* melhor esforço */ } } }
      throw err;
    }
  }

  function mixFailed(e) {
    if (e && e.spaceBlock) alert(I18N.t('space.block', { need: Core.formatBytes(e.spaceBlock.needed), free: Core.formatBytes(e.spaceBlock.free || 0) }));
    else if (Core.isQuotaError(e)) alert(I18N.t('space.quota'));
    else alert(I18N.t('mix.fail', { msg: (e && e.message) || String(e) }));
  }

  async function bulkMerge() {
    const ids = [...state.selected];
    if (ids.length < 2) { toast(I18N.t('mix.needTwo')); return; }
    try {
      const docs = (await Promise.all(ids.map(getDoc))).filter(Boolean).sort((x, y) => x.createdAt - y.createdAt);
      const parts = [];
      for (const d of docs) parts.push(await docPages(d));
      const total = parts.reduce((n, x) => n + x.length, 0);
      if (!confirm(I18N.t('mix.mergeConfirm', { n: docs.length, pages: total, list: docs.map((d, i) => (i + 1) + '. ' + d.name).join('\n') }))) return;
      toast(I18N.t('mix.working'));
      const texts = docs.map((d, i) => Core.splitPageTexts(d.ocrText, parts[i].length));
      const pageTexts = texts.every(Boolean) ? [].concat(...texts) : null;
      const rawTexts = docs.map((d) => d.ocrText || '').filter(Boolean);
      const codes = [];
      const seen = new Set();
      for (const d of docs) for (const c of d.codes || []) { const k = JSON.stringify(c); if (!seen.has(k)) { seen.add(k); codes.push(c); } }
      const merged = await docFromPages([].concat(...parts), {
        name: docs[0].name + I18N.t('mix.mergedSuffix'),
        folder: docs[0].folder || '',
        tags: [...new Set([].concat(...docs.map((d) => docTags(d))))].slice(0, 20),
        ocrText: pageTexts ? (pageTexts.some(Boolean) ? Core.joinPageTexts(pageTexts) : '') : rawTexts.join('\n\n'),
        ocrLang: (docs.find((d) => d.ocrLang) || {}).ocrLang || ''
      });
      const nfe = docs.find((d) => d.nfe);
      if (nfe) merged.nfe = nfe.nfe;
      if (codes.length) merged.codes = codes;
      await commitMix([merged], docs);
      state.selected.clear();
      setSelectMode(false);
      toast(I18N.t('mix.merged', { pages: total }));
    } catch (e) { mixFailed(e); }
  }

  async function splitDocument(d) {
    try {
      const pages = await docPages(d);
      if (pages.length < 2) { toast(I18N.t('mix.onePage')); return; }
      const input = prompt(I18N.t('mix.splitAsk', { name: d.name, n: pages.length }), '');
      if (input === null) return;
      const r = Core.parsePageRanges(input, pages.length);
      if (r.error) { alert(I18N.t('mix.rangeErr.' + r.error, { at: r.at || '' })); return; }
      const texts = Core.splitPageTexts(d.ocrText, pages.length);
      const names = r.groups.map((_, i) => d.name + I18N.t('mix.partSuffix', { i: i + 1 }));
      if (!confirm(I18N.t('mix.splitConfirm', { n: r.groups.length, list: r.groups.map((g, i) => names[i] + ' (' + g.length + ')').join('\n') }))) return;
      toast(I18N.t('mix.working'));
      const created = [];
      for (let i = 0; i < r.groups.length; i++) {
        const g = r.groups[i];
        const gt = texts ? g.map((p) => texts[p - 1]) : null;
        created.push(await docFromPages(g.map((p) => pages[p - 1]), {
          name: names[i], createdAt: Date.now() + i, folder: d.folder || '', tags: docTags(d).slice(),
          ocrText: gt && gt.some(Boolean) ? Core.joinPageTexts(gt) : '', ocrLang: gt && gt.some(Boolean) ? (d.ocrLang || '') : ''
        }));
      }
      await commitMix(created, [d]);
      toast(I18N.t(texts || !d.ocrText ? 'mix.split' : 'mix.splitNoText', { n: created.length }));
      renderLibrary();
    } catch (e) { mixFailed(e); }
  }

  /* ---------- Tarja de dados pessoais ---------- */
  /** OCR direto sobre páginas {w,h,jpeg}, sem depender dos controles da tela de salvar. */
  async function ocrJpegPages(pages, lang) {
    const session = await Ocr.openSession(lang);
    const out = [];
    try {
      for (let i = 0; i < pages.length; i++) {
        toast(I18N.t('redact.reading', { i: i + 1, n: pages.length }));
        try { out.push(await session.recognize(blobFromBytes(pages[i].jpeg, 'image/jpeg'), pages[i].w, pages[i].h)); }
        catch (e) { out.push({ text: '', words: [] }); }
      }
    } finally { await session.close(); }
    return out;
  }

  /** Pinta tarjas pretas sobre o JPEG e devolve o JPEG novo; os pixels originais não sobrevivem. */
  async function paintBoxes(jpeg, w, h, boxes) {
    const bmp = await createImageBitmap(blobFromBytes(jpeg, 'image/jpeg'));
    const c = document.createElement('canvas');
    c.width = bmp.width; c.height = bmp.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(bmp, 0, 0);
    if (bmp.close) bmp.close();
    ctx.fillStyle = '#000';
    const sx = c.width / w, sy = c.height / h;
    for (const b of boxes) ctx.fillRect(b.x0 * sx, b.y0 * sy, (b.x1 - b.x0) * sx, (b.y1 - b.y0) * sy);
    return encodeJpeg(c, 0.92);
  }

  /** Mostra as ocorrências para conferência; devolve o conjunto de índices marcados ou null. */
  function askRedactions(items) {
    return new Promise((resolve) => {
      const dlg = $('#redactDialog');
      const ul = $('#rdList');
      ul.textContent = '';
      $('#rdHint').textContent = I18N.t('redact.hint', { n: items.length });
      const boxes = items.map((it, i) => {
        const li = document.createElement('li');
        const lab = document.createElement('label');
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = true;
        const span = document.createElement('span');
        span.textContent = I18N.t('redact.item', { page: it.page + 1, type: I18N.t('redact.type.' + it.f.type), text: Pii.maskForDisplay(it.f.text) });
        lab.append(cb, span);
        li.appendChild(lab);
        ul.appendChild(li);
        return cb;
      });
      dlg.hidden = false;
      const done = (v) => { dlg.hidden = true; $('#rdOk').removeEventListener('click', ok); $('#rdCancel').removeEventListener('click', no); resolve(v); };
      const ok = () => done(new Set(boxes.map((b, i) => (b.checked ? i : -1)).filter((i) => i >= 0)));
      const no = () => done(null);
      $('#rdOk').addEventListener('click', ok);
      $('#rdCancel').addEventListener('click', no);
    });
  }

  async function redactDocument(d) {
    try {
      const pages = await docPages(d);
      const lang = d.ocrLang || $('#ocrLang').value || 'por';
      const cache = await getCache();
      if (!(await Models.isInstalled(cache, lang))) { alert(I18N.t('redact.noOcr')); return; }
      const ocr = await ocrJpegPages(pages, lang);
      const items = [];
      ocr.forEach((pg, i) => Pii.find(pg.words || []).forEach((f) => items.push({ page: i, f })));
      if (!items.length) { alert(I18N.t('redact.none')); return; }
      const chosen = await askRedactions(items);
      if (!chosen) return;
      if (!chosen.size) { toast(I18N.t('redact.nothing')); return; }
      toast(I18N.t('mix.working'));
      const out = [];
      const texts = [];
      for (let i = 0; i < pages.length; i++) {
        const mine = items.map((it, k) => ({ it, k })).filter((x) => x.it.page === i && chosen.has(x.k)).map((x) => x.it.f);
        if (!mine.length) { out.push(pages[i]); texts.push(ocr[i].text || ''); continue; }
        const pg = pages[i];
        const boxes = Pii.boxesFor(mine, 4, pg.w, pg.h);
        const live = Pii.surviving(ocr[i].words || [], boxes);
        // a camada de texto original contém o dado: é descartada; só a marca d'água é mantida
        const mark = pg.extra.split('\n').filter((l) => l.startsWith('q BT ')).join('\n');
        out.push({ w: pg.w, h: pg.h, jpeg: await paintBoxes(pg.jpeg, pg.w, pg.h, boxes), words: live, extra: mark });
        texts.push(Pii.wordsToText(live));
      }
      const created = await docFromPages(out, {
        name: d.name + I18N.t('redact.suffix'), folder: d.folder || '', tags: docTags(d).slice(),
        ocrText: texts.some(Boolean) ? Core.joinPageTexts(texts) : '', ocrLang: lang
      });
      await commitMix([created], []);
      renderLibrary();
      toast(I18N.t('redact.done', { n: chosen.size }));
      if (confirm(I18N.t('redact.trashOriginal', { name: d.name }))) {
        const o = await getDoc(d.id);
        if (o) { o.deletedAt = Date.now(); await saveDoc(o); renderLibrary(); }
      }
    } catch (e) {
      if (/Ocr|worker|tesseract|OCR/i.test(String((e && e.message) || ''))) alert(I18N.t('redact.noOcr'));
      else mixFailed(e);
    }
  }

  /* ---------- Planilha (CSV) da biblioteca ---------- */
  async function isProtectedDoc(d) {
    if (!d.pdf || !d.pdf.size) return false;
    return Backup.isEncryptedPdf(new Uint8Array(await d.pdf.slice(Math.max(0, d.pdf.size - 4096)).arrayBuffer()));
  }

  async function exportCsv(docs) {
    docs = (docs || []).filter((d) => d && d.kind !== 'identity' && !d.deletedAt).sort((a, b) => a.createdAt - b.createdAt);
    if (!docs.length) { toast(I18N.t('settings.noData')); return; }
    try {
      const rows = [];
      let prot = 0;
      for (const d of docs) {
        const p = await isProtectedDoc(d);
        if (p) prot++;
        rows.push(Fields.row(d, { protegido: p }));
      }
      const url = URL.createObjectURL(new Blob([Fields.toCsv(rows)], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'azure-scanner-biblioteca.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      toast(I18N.t('csv.done', { n: docs.length }));
      if (prot) alert(I18N.t('csv.protectedNote', { n: prot }));
    } catch (e) { alert(I18N.t('mix.fail', { msg: (e && e.message) || String(e) })); }
  }

  async function bulkTrash() {
    const ids = [...state.selected];
    if (!ids.length) return;
    if (!confirm('Mover ' + ids.length + (ids.length === 1 ? ' documento' : ' documentos') + ' para a lixeira? Eles ficam disponíveis por 30 dias.')) return;
    for (const id of ids) {
      const d = await getDoc(id);
      if (d) { d.deletedAt = Date.now(); await saveDoc(d); }
    }
    toast('Movido para a lixeira.');
    state.selected.clear();
    renderLibrary();
  }

  function actionButton(label, cls, onClick) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.textContent = label;
    b.addEventListener('click', onClick);
    return b;
  }

  function pdfFile(d) {
    return new File([d.pdf], d.name.replace(/[\\/:*?"<>|]+/g, '_') + '.pdf', { type: 'application/pdf' });
  }

  /** Imprime um documento da biblioteca pelas imagens tratadas guardadas. Documentos antigos não as têm. */
  function printDocument(d) {
    if (d.images && d.images.length) {
      printPages(d.images.map((jpeg) => ({ jpeg }))).catch(() => toast('Não foi possível imprimir neste aparelho.'));
      return;
    }
    toast(I18N.t('doc.printOld'));
  }

  function openDocument(d) {
    const url = URL.createObjectURL(d.pdf);
    window.open(url, '_blank');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  /**
   * Visualizador interno: mostra as páginas (os JPEGs do próprio PDF) em rolagem vertical.
   * Não usa iframe porque o Chrome do Android não exibe PDF dentro da página (mostra só "Abrir").
   * PDF com senha não pode ser lido sem a senha: oferece abrir no leitor do aparelho.
   */
  let viewerUrls = [];
  let viewerDoc = null;
  async function openViewer(d) {
    closeViewerUrls();
    viewerDoc = d;
    $('#viewerTitle').textContent = d.name;
    const box = $('#viewerPages');
    box.textContent = '';
    box.hidden = false;
    $('#viewerFallback').hidden = true;
    $('#btnViewerShare').hidden = !navigator.canShare;
    $('#viewerDialog').hidden = false;
    let pages = null;
    try { pages = Core.extractPdfJpegs(new Uint8Array(await d.pdf.arrayBuffer())); } catch (e) { pages = null; }
    if (viewerDoc !== d) return;
    if (!pages) { box.hidden = true; $('#viewerFallback').hidden = false; return; }
    pages.forEach((p, i) => {
      const fig = document.createElement('figure');
      fig.className = 'viewer-page';
      const img = document.createElement('img');
      const url = URL.createObjectURL(new Blob([p.jpeg], { type: 'image/jpeg' }));
      viewerUrls.push(url);
      img.src = url;
      img.width = p.w;
      img.height = p.h;
      img.loading = 'lazy';
      img.decoding = 'async';
      img.alt = I18N.t('viewer.page', { n: i + 1, t: pages.length });
      const cap = document.createElement('figcaption');
      cap.textContent = I18N.t('viewer.page', { n: i + 1, t: pages.length });
      fig.appendChild(img);
      fig.appendChild(cap);
      box.appendChild(fig);
    });
    box.scrollTop = 0;
  }
  function closeViewerUrls() {
    viewerUrls.forEach((u) => URL.revokeObjectURL(u));
    viewerUrls = [];
  }
  function closeViewer() {
    $('#viewerDialog').hidden = true;
    $('#viewerPages').textContent = '';
    closeViewerUrls();
    viewerDoc = null;
  }

  /* ---------- Tela de abertura e tour da primeira vez ---------- */
  const TOUR_STEPS = ['tour.step1', 'tour.step2', 'tour.step3'];
  let tourIndex = 0;
  function renderTour() {
    $('#tourText').textContent = I18N.t(TOUR_STEPS[tourIndex]);
    $('#tourDots').textContent = TOUR_STEPS.map((_, i) => (i === tourIndex ? '●' : '○')).join(' ');
    $('#btnTourPrev').hidden = tourIndex === 0;
    $('#btnTourNext').textContent = I18N.t(tourIndex === TOUR_STEPS.length - 1 ? 'btn.start' : 'btn.next');
  }
  function openTour() { tourIndex = 0; renderTour(); $('#tourDialog').hidden = false; }
  function finishTour() {
    localStorage.setItem('azure-scanner.tourSeen', '1');
    $('#tourDialog').hidden = true;
  }
  function tourNext() {
    if (tourIndex === TOUR_STEPS.length - 1) { finishTour(); return; }
    tourIndex++;
    renderTour();
  }
  function tourPrev() { if (tourIndex > 0) { tourIndex--; renderTour(); } }
  function showSplash() {
    const s = $('#splash');
    setTimeout(() => { s.classList.add('hide'); setTimeout(() => { s.hidden = true; }, 400); }, 1100);
  }

  function downloadDocument(d) {
    const url = URL.createObjectURL(d.pdf);
    const a = document.createElement('a');
    a.href = url;
    a.download = pdfFile(d).name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  async function shareDocument(d) {
    const file = pdfFile(d);
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: d.name });
      } else {
        toast('Este navegador não compartilha arquivos. Use "Baixar".');
      }
    } catch (e) {
      if (e.name !== 'AbortError') toast('Não foi possível compartilhar.');
    }
  }

  /* ---------- Pasta de sincronização (computador) ---------- */
  // Grava cópias dos PDFs numa pasta que o cliente de Drive/Dropbox/OneDrive do computador já sincroniza.
  // Só existe onde o navegador oferece showDirectoryPicker (Chrome/Edge no computador); no Android fica oculto.
  let syncFolder = null;
  function folderSupported() { return typeof window.showDirectoryPicker === 'function'; }
  function autoFolderOn() { return localStorage.getItem('azure-scanner.autoFolder') === 'on'; }
  async function loadSyncFolder() {
    if (!folderSupported()) return null;
    syncFolder = (await getConfig('syncFolder')) || null;
    return syncFolder;
  }
  async function renderFolderSection() {
    $('#folderSection').hidden = !folderSupported();
    if (!folderSupported()) return;
    await loadSyncFolder();
    $('#folderInfo').textContent = syncFolder ? I18N.t('folder.current', { name: syncFolder.name }) : I18N.t('folder.none');
    $('#btnForgetFolder').hidden = !syncFolder;
    $('#autoFolderToggle').checked = autoFolderOn() && !!syncFolder;
  }
  async function pickSyncFolder() {
    try {
      const h = await window.showDirectoryPicker({ id: 'azure-scanner', mode: 'readwrite' });
      await setConfig('syncFolder', h);
      if (!(await getConfig('syncFolder'))) throw new Error('A pasta não pôde ser guardada neste navegador.');
      syncFolder = h;
      toast(I18N.t('folder.picked', { name: h.name }));
      renderFolderSection().catch(() => {});
      return h;
    } catch (e) {
      if (!e || e.name !== 'AbortError') toast(I18N.t('folder.failed'));
      return null;
    }
  }
  async function forgetSyncFolder() {
    try {
      const db = await openDB();
      await new Promise((res, rej) => { const t = db.transaction('config', 'readwrite'); t.objectStore('config').delete('syncFolder'); t.oncomplete = res; t.onerror = () => rej(t.error); });
      db.close();
    } catch (e) { /* se falhar, a pasta continua guardada e o botão continua visível */ }
    syncFolder = null;
    localStorage.removeItem('azure-scanner.autoFolder');
    await renderFolderSection();
    toast(I18N.t('folder.forgotten'));
  }
  /** Copia PDFs da biblioteca para a pasta. interactive=true (toque do usuário) pode escolher a pasta e pedir permissão. */
  async function copyDocsToFolder(docs, opts) {
    const interactive = !!(opts && opts.interactive);
    if (!folderSupported()) return false;
    let h = syncFolder || await loadSyncFolder();
    if (!h) {
      if (!interactive) return false;
      h = await pickSyncFolder();
      if (!h) return false;
    }
    if (!(await Core.folderPermission(h, interactive))) { toast(I18N.t('folder.denied')); return false; }
    const names = [];
    try {
      for (const d of docs) names.push(await Core.writeToFolder(h, d.name, d.pdf, 'pdf'));
    } catch (e) {
      toast(I18N.t('folder.failed'));
      return false;
    }
    toast(names.length === 1 ? I18N.t('folder.saved', { name: names[0] }) : I18N.t('folder.savedMany', { n: names.length }));
    return true;
  }

  /* ---------- Vencimentos para o calendário (.ics) ---------- */
  async function exportIcs(d) {
    if (await isProtectedDoc(d)) { toast(I18N.t('ics.protected')); return; }
    const found = Fields.dueDates(d.ocrText || '');
    if (!found.length) { alert(I18N.t('ics.none')); return; }
    const today = new Date();
    const todayIso = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-' + String(today.getDate()).padStart(2, '0');
    const br = (iso) => iso.split('-').reverse().join('/');
    const list = found.map((e) => '• ' + e.label + ': ' + br(e.date) + (e.date < todayIso ? ' (' + I18N.t('ics.past') + ')' : '')).join('\n');
    if (!confirm(I18N.t('ics.confirm', { name: d.name, list }))) return;
    const events = found.map((e, k) => ({
      uid: d.id + '-' + e.date + '-' + k + '@azure-scanner',
      date: e.date,
      summary: e.label + ': ' + d.name,
      description: 'Documento: ' + d.name + '. Gerado pelo Azure Scanner a partir de texto reconhecido: confira no documento original.'
    }));
    const url = URL.createObjectURL(new Blob([Fields.toIcs(events)], { type: 'text/calendar;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = Core.folderFileName(d.name) + '.ics';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    toast(I18N.t('ics.done', { n: events.length }));
  }

  /* Intercâmbio com o Prosperity: gera um arquivo que o "Restaurar backup" dele já aceita. Só metadados (nome, valor, vencimento). */
  const PROSP_KEY = 'azure-scanner.prospExported';
  function prospExported() { try { return JSON.parse(localStorage.getItem(PROSP_KEY) || '{}') || {}; } catch (e) { return {}; } }

  /** Dados de cobrança de um documento. Só o que passa nos dígitos verificadores (boleto) ou no CRC (Pix) é "confirmado". */
  function billFacts(d) {
    const text = d.ocrText || '';
    const code = Boleto.best(d, { isNfeKey: (k) => !!Codes.parseNfeKey(k) });
    const due = Fields.dueDates(text);
    const first = due.find((e) => e.label === 'Vencimento') || due[0];
    const total = Fields.total(text);
    return {
      code,
      cents: code && code.cents ? code.cents : (total === null ? null : Fields.toCents(total)),
      centsConfirmed: !!(code && code.cents),
      dueOn: code && code.dueOn ? code.dueOn : (first ? first.date : ''),
      dueConfirmed: !!(code && code.dueOn),
      inst: Fields.parseInstallment(text)
    };
  }

  function downloadProsperity(json, baseName) {
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = Core.folderFileName(baseName) + ' - Prosperity.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  async function exportProsperity(d) {
    if (await isProtectedDoc(d)) { toast(I18N.t('prosp.protected')); return; }
    const fx = billFacts(d);
    const br = (iso) => iso.split('-').reverse().join('/');
    const amountHint = fx.centsConfirmed
      ? I18N.t(fx.code.kind === 'pix' ? 'prosp.fromPix' : 'prosp.fromCode')
      : (fx.cents === null ? I18N.t('prosp.noGuess') : I18N.t('prosp.guess'));
    const valor = prompt(I18N.t('prosp.askAmount', { hint: amountHint }), fx.cents === null ? '' : (fx.cents / 100).toFixed(2).replace('.', ','));
    if (valor === null) return;
    const cents = Fields.toCents(valor);
    if (cents === null) { alert(I18N.t('prosp.badAmount')); return; }
    const data = prompt(I18N.t('prosp.askDate', { hint: fx.dueConfirmed ? I18N.t('prosp.dateFromCode') : '' }), fx.dueOn ? br(fx.dueOn) : '');
    if (data === null) return;
    const dueOn = Fields.parseDateBr(data);
    if (!dueOn) { alert(I18N.t('prosp.badDate')); return; }
    const nome = prompt(I18N.t('prosp.askName'), d.name);
    if (nome === null) return;
    const name = cleanText(nome, 80);
    if (!name) { alert(I18N.t('prosp.badName')); return; }
    let series = null;
    if (fx.inst) {
      const expand = fx.inst.no < fx.inst.total &&
        confirm(I18N.t('prosp.expand', { no: fx.inst.no, total: fx.inst.total, from: fx.inst.no + 1 }));
      series = { key: d.id, no: fx.inst.no, total: fx.inst.total, expand };
    }
    const id = Fields.stableUuid('azure-scanner:' + d.id + ':' + dueOn);
    const done = prospExported();
    if (done[id] && !confirm(I18N.t('prosp.again', { when: new Date(done[id]).toLocaleString() }))) return;
    const exact = fx.centsConfirmed && cents === fx.cents;
    let json;
    try { json = Fields.toProsperity([{ docId: d.id, name, dueOn, cents, estimated: !exact, series }]); }
    catch (e) { alert(I18N.t('prosp.seriesError')); return; }
    downloadProsperity(json, d.name);
    done[id] = new Date().toISOString();
    try { localStorage.setItem(PROSP_KEY, JSON.stringify(done)); } catch (e) { /* sem persistência: só perde o aviso de repetição */ }
    toast(I18N.t('prosp.done'));
  }

  /** Em lote: só entra o que tem valor E vencimento confirmados pelo código do boleto. Nada é adivinhado por OCR. */
  async function bulkProsperity() {
    const docs = (await Promise.all([...state.selected].map(getDoc))).filter(Boolean);
    const ok = [];
    let skipped = 0;
    for (const d of docs) {
      if (await isProtectedDoc(d)) { skipped++; continue; }
      const fx = billFacts(d);
      if (!fx.centsConfirmed || !fx.dueConfirmed) { skipped++; continue; }
      ok.push({ d, fx });
    }
    if (!ok.length) { alert(I18N.t('prosp.bulkNone')); return; }
    ok.sort((x, y) => x.fx.dueOn.localeCompare(y.fx.dueOn));
    const br = (iso) => iso.split('-').reverse().join('/');
    const list = ok.slice(0, 12).map((x) => `• ${x.d.name} — ${br(x.fx.dueOn)} — R$ ${(x.fx.cents / 100).toFixed(2).replace('.', ',')}`).join('\n') +
      (ok.length > 12 ? '\n… +' + (ok.length - 12) : '');
    if (!confirm(I18N.t('prosp.bulkConfirm', { n: ok.length, list, skipped: skipped ? I18N.t('prosp.bulkSkipped', { n: skipped }) : '' }))) return;
    const done = prospExported();
    const before = ok.filter((x) => done[Fields.stableUuid('azure-scanner:' + x.d.id + ':' + x.fx.dueOn)]).length;
    if (before && !confirm(I18N.t('prosp.bulkAgain', { n: before }))) return;
    const totals = new Set(ok.map((x) => x.fx.inst && x.fx.inst.total));
    const asSeries = ok.length >= 2 && ok.every((x) => x.fx.inst) && totals.size === 1 && !totals.has(null) &&
      confirm(I18N.t('prosp.bulkSeries', { total: [...totals][0] }));
    const key = 'carne:' + ok.map((x) => x.d.id).sort().join(',');
    const day = Number(ok[0].fx.dueOn.slice(8));
    let json;
    try {
      json = Fields.toProsperity(ok.map((x) => ({
        docId: x.d.id, name: cleanText(x.d.name, 80) || x.d.name, dueOn: x.fx.dueOn, cents: x.fx.cents, estimated: false,
        series: asSeries ? { key, no: x.fx.inst.no, total: x.fx.inst.total, day } : null
      })));
    } catch (e) { alert(I18N.t('prosp.seriesError')); return; }
    downloadProsperity(json, ok.length === 1 ? ok[0].d.name : 'Contas (' + ok.length + ')');
    const stamp = new Date().toISOString();
    ok.forEach((x) => { done[Fields.stableUuid('azure-scanner:' + x.d.id + ':' + x.fx.dueOn)] = stamp; });
    try { localStorage.setItem(PROSP_KEY, JSON.stringify(done)); } catch (e) { /* idem */ }
    toast(I18N.t('prosp.done'));
  }

  async function renameDocument(d) {
    const bruto = prompt('Novo nome do documento:', d.name);
    if (bruto === null) return; // cancelado pelo usuário
    const novo = cleanText(bruto, 80);
    if (!novo) { toast('O nome não pode ficar vazio.'); return; }
    const atual = await getDoc(d.id);
    if (!atual) { toast('Documento não encontrado.'); return; }
    atual.name = novo;
    await saveDoc(atual);
    toast('Documento renomeado.');
    renderLibrary();
  }

  async function organizeDocument(d) {
    const pasta = prompt('Pasta (deixe em branco para remover):', docFolder(d));
    if (pasta === null) return;
    const etiquetas = prompt('Etiquetas separadas por vírgula (deixe em branco para remover):', docTags(d).join(', '));
    if (etiquetas === null) return;
    const atual = await getDoc(d.id);
    if (!atual) { toast('Documento não encontrado.'); return; }
    atual.folder = cleanText(pasta, 40);
    atual.tags = parseTags(etiquetas);
    await saveDoc(atual);
    toast('Organização atualizada.');
    renderLibrary();
  }

  async function removeDocument(d) {
    if (!confirm('Mover "' + d.name + '" para a lixeira? Ele fica disponível por 30 dias.')) return;
    const cur = await getDoc(d.id);
    if (cur) { cur.deletedAt = Date.now(); await saveDoc(cur); }
    toast('Movido para a lixeira.');
    renderLibrary();
  }

  /* ---------- Câmera ---------- */
  const cam = { track: null, caps: null, deviceId: null, focusTimer: 0 };

  async function openCameraStream(deviceId) {
    // Pede o máximo que o sensor oferece; o aparelho limita ao que suporta.
    const video = { width: { ideal: 4096 }, height: { ideal: 3072 } };
    if (deviceId) video.deviceId = { exact: deviceId };
    else video.facingMode = { ideal: 'environment' };
    return navigator.mediaDevices.getUserMedia({ video, audio: false });
  }

  function showCamFilter() {
    document.querySelectorAll('#camFilters .chip').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.filter === state.defaults.filter));
    });
  }

  const CAM_KEY = 'azure-scanner.camKinds';
  function loadCamKinds() {
    try { return JSON.parse(localStorage.getItem(CAM_KEY) || '{}'); } catch (e) { return {}; }
  }
  function saveCamKind(deviceId, kind) {
    const map = loadCamKinds();
    if (map[deviceId] === kind) return;
    map[deviceId] = kind;
    try { localStorage.setItem(CAM_KEY, JSON.stringify(map)); } catch (e) { /* armazenamento indisponível */ }
  }

  async function populateCameraSelect() {
    const sel = $('#cameraSelect');
    const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput' && d.deviceId);
    sel.textContent = '';
    const known = loadCamKinds();
    devs.forEach((d) => {
      const kind = known[d.deviceId] || Core.classifyCamera(d.label, null).kind;
      sel.appendChild(new Option(I18N.t('camera.kind.' + kind), d.deviceId));
    });
    sel.value = cam.deviceId || '';
    sel.hidden = devs.length < 2;
  }

  function setupZoom() {
    const z = cam.caps && cam.caps.zoom;
    const input = $('#zoomRange');
    if (!z) { input.hidden = true; return; }
    input.min = z.min;
    input.max = z.max;
    input.step = z.step || 0.1;
    input.value = (cam.track.getSettings().zoom) || z.min;
    input.hidden = false;
  }

  async function applyCamera(advanced) {
    if (!cam.track) return;
    try {
      await cam.track.applyConstraints({ advanced: [advanced] });
    } catch (e) {
      toast(I18N.t('camera.unsupported'));
    }
  }

  async function startCamera(deviceId) {
    show('camera');
    showCamFilter();
    $('#camHint').textContent = I18N.t('camera.hint');
    try {
      state.stream = await openCameraStream(deviceId || cam.deviceId);
      cam.track = state.stream.getVideoTracks()[0];
      cam.deviceId = cam.track.getSettings().deviceId || cam.deviceId;
      cam.caps = cam.track.getCapabilities ? cam.track.getCapabilities() : {};
      if (cam.deviceId && cam.caps && (cam.caps.zoom || cam.caps.focusDistance)) {
        saveCamKind(cam.deviceId, Core.classifyCamera(cam.track.label, cam.caps).kind);
      }
      if (cam.caps.width && cam.caps.height) {
        await cam.track.applyConstraints({
          width: { ideal: cam.caps.width.max },
          height: { ideal: cam.caps.height.max }
        }).catch(() => {});
      }
      const v = $('#video');
      v.srcObject = state.stream;
      await v.play();
      await populateCameraSelect();
      setupZoom();
      startLive();
    } catch (e) {
      stopCamera();
      showTrayOrHome();
      toast('Câmera indisponível. Use "Importar imagem".');
    }
  }

  /* ----- foco por toque ----- */
  function showFocusRing(x, y) {
    const r = $('#focusRing');
    r.style.left = x + 'px';
    r.style.top = y + 'px';
    r.hidden = false;
    clearTimeout(r._t);
    r._t = setTimeout(() => { r.hidden = true; }, 900);
  }

  function setupTapFocus() {
    const ov = $('#liveOverlay');
    ov.addEventListener('pointerdown', async (e) => {
      if (!cam.track) return;
      const r = ov.getBoundingClientRect();
      const v = $('#video');
      const px = e.clientX - r.left, py = e.clientY - r.top;
      const n = Core.tapToVideoNormalized(px, py, r.width, r.height, v.videoWidth, v.videoHeight);
      if (!n) return;
      showFocusRing(px, py);
      const modes = (cam.caps && cam.caps.focusMode) || [];
      const mode = modes.includes('single-shot') ? 'single-shot' : (modes.includes('manual') ? 'manual' : null);
      if (!mode) { toast(I18N.t('camera.focusUnavailable')); return; }
      try {
        await cam.track.applyConstraints({ advanced: [{ focusMode: mode, pointsOfInterest: [{ x: n.x, y: n.y }] }] });
        clearTimeout(cam.focusTimer);
        cam.focusTimer = setTimeout(() => {
          if (cam.track) cam.track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
        }, 2500);
      } catch (err) {
        toast(I18N.t('camera.focusUnavailable'));
      }
    });
  }

  /* ---------- Detecção ao vivo (enquadramento na tela antes de capturar) ---------- */
  const live = { raf: 0, quad: null, stable: 0, last: 0, canvas: null, lastEnh: 0, enhCanvas: null, busy: false };
  /** Texto da marca d'água configurado em Configurações (vazio = sem marca). */
  function getWatermark() {
    return cleanText(localStorage.getItem('azure-scanner.watermark') || '', 40);
  }

  function livePreviewOn() { return localStorage.getItem('azure-scanner.livePreview') !== 'off'; }

  function videoLayout(v, cw, ch) {
    const s = Math.min(cw / v.videoWidth, ch / v.videoHeight);
    return { s, ox: (cw - v.videoWidth * s) / 2, oy: (ch - v.videoHeight * s) / 2 };
  }

  function drawLive() {
    const v = $('#video'), c = $('#liveOverlay');
    const cw = v.clientWidth, ch = v.clientHeight;
    if (!cw || !ch || !v.videoWidth) return;
    const dpr = window.devicePixelRatio || 1;
    c.style.width = cw + 'px';
    c.style.height = ch + 'px';
    c.width = Math.round(cw * dpr);
    c.height = Math.round(ch * dpr);
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);
    const L = videoLayout(v, cw, ch);
    if (livePreviewOn() && state.defaults.filter === 'auto' && live.enhCanvas) {
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, cw, ch);
      ctx.drawImage(live.enhCanvas, L.ox, L.oy, v.videoWidth * L.s, v.videoHeight * L.s);
    }
    if (!live.quad) {
      // guia tracejada: referência de enquadramento enquanto não há detecção
      const g = Core.guideRect(v.videoWidth, v.videoHeight);
      ctx.setLineDash([10, 8]);
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.strokeRect(g.x * L.s + L.ox, g.y * L.s + L.oy, g.w * L.s, g.h * L.s);
      ctx.setLineDash([]);
      return;
    }
    const pts = live.quad.map((p) => [p[0] * L.s + L.ox, p[1] * L.s + L.oy]);
    ctx.lineWidth = 3;
    ctx.strokeStyle = live.stable >= 3 ? '#2ecc71' : '#1f9bd7';
    ctx.fillStyle = live.stable >= 3 ? 'rgba(46,204,113,0.15)' : 'rgba(31,155,215,0.12)';
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  function liveLoop(ts) {
    live.raf = requestAnimationFrame(liveLoop);
    if (ts - live.last < 120) return; // ~8 análises por segundo, sem travar a câmera
    live.last = ts;
    const v = $('#video');
    if (!v.videoWidth || !state.stream) return;
    const ww = 320, hh = Math.round(ww * v.videoHeight / v.videoWidth);
    if (!live.canvas) live.canvas = document.createElement('canvas');
    live.canvas.width = ww;
    live.canvas.height = hh;
    const ctx = live.canvas.getContext('2d');
    ctx.drawImage(v, 0, 0, ww, hh);
    const px = ctx.getImageData(0, 0, ww, hh).data;
    // um quadro por vez: enquanto o worker analisa, os quadros seguintes são descartados
    if (live.busy) return;
    live.busy = true;
    const wantEnh = livePreviewOn() && state.defaults.filter === 'auto' && ts - live.lastEnh > 220;
    if (wantEnh) live.lastEnh = ts;
    Heavy.run('liveAnalyze', [px, ww, hh, wantEnh]).then((res) => {
      live.busy = false;
      if (!state.stream) return; // câmera fechada enquanto analisava
      if (res.enh) {
        if (!live.enhCanvas) live.enhCanvas = document.createElement('canvas');
        live.enhCanvas.width = ww;
        live.enhCanvas.height = hh;
        live.enhCanvas.getContext('2d').putImageData(new ImageData(res.enh, ww, hh), 0, 0);
      }
      if (res.corners) {
        const f = v.videoWidth / ww;
        const q = res.corners.map((p) => [p[0] * f, p[1] * f]);
        // suavização entre quadros para evitar tremor no contorno
        live.quad = live.quad ? live.quad.map((p, i) => [(p[0] + q[i][0]) / 2, (p[1] + q[i][1]) / 2]) : q;
        live.stable = Math.min(live.stable + 1, 10);
      } else {
        live.quad = null;
        live.stable = 0;
      }
      $('#camHint').textContent = I18N.t(live.stable >= 3 ? 'camera.detected' : 'camera.searching');
      drawLive();
      // 6 análises estáveis seguidas (antes 8): a precisão final vem do refinamento na foto,
      // a estabilidade aqui só garante que a folha parou (sem tremor)
      if (autoCaptureOn() && live.stable >= 6 && !live.firing && state.stream) {
        live.firing = true;
        captureFrame();
      }
    }).catch(() => { live.busy = false; });
    return;
  }

  function startLive() {
    live.firing = false;
    live.quad = null;
    live.stable = 0;
    live.last = 0;
    if (!live.raf) live.raf = requestAnimationFrame(liveLoop);
  }

  function stopLive() {
    if (live.raf) cancelAnimationFrame(live.raf);
    live.raf = 0;
    live.quad = null;
    live.stable = 0;
    const c = $('#liveOverlay');
    if (c) c.getContext('2d').clearRect(0, 0, c.width, c.height);
  }

  function stopCamera() {
    stopLive();
    cam.track = null;
    cam.caps = null;
    if (state.stream) { state.stream.getTracks().forEach((t) => t.stop()); state.stream = null; }
    const v = $('#video');
    if (v) v.srcObject = null;
  }

  function shutterFeedback() {
    if (navigator.vibrate) navigator.vibrate(25);
    if (localStorage.getItem('azure-scanner.shutterSound') !== 'on') return;
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.frequency.value = 1400;
      gain.gain.setValueAtTime(0.25, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.12);
      osc.connect(gain); gain.connect(ctx.destination);
      osc.start(); osc.stop(ctx.currentTime + 0.12);
    } catch (e) { /* som indisponível */ }
  }

  async function captureFrame() {
    shutterFeedback();
    const v = $('#video');
    if (!v.videoWidth) { toast('Aguarde a câmera iniciar.'); return; }
    // 1) quadro do vídeo na hora: o stream já roda na maior resolução que a câmera oferece
    const W = v.videoWidth, H = v.videoHeight;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    c.getContext('2d').drawImage(v, 0, 0);
    const preset = live.stable >= 3 && live.quad ? live.quad.map((p) => p.slice()) : null;
    // 2) a foto do sensor (takePhoto leva 1-3 s no Android) segue em segundo plano;
    //    a câmera sai da tela agora e a trilha só é desligada quando a foto termina
    const stream = state.stream, track = cam.track;
    state.stream = null;
    cam.track = null;
    cam.caps = null;
    stopLive();
    v.srcObject = null;
    let photo = null;
    if (track && track.readyState === 'live' && typeof ImageCapture !== 'undefined') {
      try { photo = new ImageCapture(track).takePhoto(); } catch (e) { photo = null; }
    }
    const release = () => { if (stream) stream.getTracks().forEach((t) => t.stop()); };
    const img = lazyImage(c, W, H);
    img.cacheId = 'cap' + Date.now();
    img.ready = createImageBitmap(c).then((b) => Heavy.cachePut(img.cacheId, b));
    img.ready.catch(() => {}); // o erro é tratado onde 'ready' é aguardado; isto só evita rejeição sem tratador
    openReview(img, false, preset);
    if (!photo) { release(); return; }
    const cur = state.current;
    const timeout = new Promise((r) => setTimeout(() => r(null), 8000));
    let blob = null;
    try { blob = await Promise.race([photo, timeout]); } catch (e) { blob = null; }
    release();
    if (blob) upgradeToPhoto(cur, img, blob);
  }

  /**
   * Troca o quadro do vídeo pela foto em resolução total, se a revisão ainda está nele:
   * mesma página aberta, sem rotação, sem confirmação em andamento. Se a proporção da foto
   * for a do vídeo, contorno e candidatos são escalados (e refinados na foto); se for outra
   * (sensor 4:3 e vídeo 16:9, por exemplo), o enquadramento muda e a detecção é refeita,
   * a não ser que o usuário já tenha ajustado os cantos: aí o quadro do vídeo é mantido.
   */
  async function upgradeToPhoto(cur, frameImg, blob) {
    const stillThere = () => state.current === cur && cur.img === frameImg && !cur.confirming;
    if (!stillThere()) return;
    let bmp;
    try { bmp = await createImageBitmap(blob); } catch (e) { return; }
    const W = bmp.width, H = bmp.height;
    const sameAspect = Math.abs(W / H - frameImg.w / frameImg.h) <= 0.015 * (frameImg.w / frameImg.h);
    if (!stillThere() || W * H <= frameImg.w * frameImg.h || (!sameAspect && cur.touched)) {
      if (bmp.close) bmp.close();
      return;
    }
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    c.getContext('2d').drawImage(bmp, 0, 0);
    if (bmp.close) bmp.close();
    const img = lazyImage(c, W, H);
    img.cacheId = 'cap' + Date.now();
    img.ready = createImageBitmap(c).then((b) => Heavy.cachePut(img.cacheId, b));
    img.ready.catch(() => {});
    const kx = W / frameImg.w, ky = H / frameImg.h;
    let preset = null;
    if (sameAspect) {
      cur.quad = Core.scaleQuad(cur.quad, kx, ky);
      cur.candidates = (cur.candidates || []).map((q) => Core.scaleQuad(q, kx, ky));
      preset = cur.touched ? null : cur.quad;
    } else {
      cur.quad = Core.defaultCorners(W, H);
      cur.candidates = [];
    }
    cur.img = img;
    cur.bitmap = c;
    $('#previewWrap').hidden = true; // a prévia era do quadro do vídeo
    drawReview();
    renderCandidates();
    // cantos ajustados à mão ficam como estão (só escalados); senão, refina/detecta na foto
    if (!cur.touched) findQuad(cur, preset);
  }

  /** Imagem com leitura preguiçosa dos pixels (ver Core.lazyImage). */
  function lazyImage(canvas, w, h) {
    return Core.lazyImage(canvas, w, h);
  }

  /* ---------- Importação ---------- */
  async function loadFileAsImage(file) {
    const bmp = await createImageBitmap(file);
    const c = document.createElement('canvas');
    c.width = bmp.width;
    c.height = bmp.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(bmp, 0, 0);
    if (bmp.close) bmp.close();
    const img = lazyImage(c, c.width, c.height);
    img.cacheId = 'imp' + Date.now();
    img.ready = createImageBitmap(c).then((b) => Heavy.cachePut(img.cacheId, b));
    img.ready.catch(() => {}); // o erro é tratado onde 'ready' é aguardado; isto só evita rejeição sem tratador
    return img;
  }

  /** Atalhos do ícone do app (manifest `shortcuts`): ?action=scan | import | search. */
  function takeLaunchAction() {
    const action = Core.parseLaunchAction(location.search);
    if (!action) return;
    history.replaceState(null, '', location.pathname); // recarregar não repete a ação
    if (action === 'scan') {
      const last = localStorage.getItem('azure-scanner.lastProfile');
      if (last && $('#scanProfile')) { $('#scanProfile').value = last; applyScanProfile(last); }
      startCamera();
    } else if (action === 'import') {
      // o navegador só abre o seletor de arquivos com um toque do usuário: destacamos o botão
      toast(I18N.t('shortcut.import'));
      const lbl = document.querySelector('label[for="importInput"]');
      if (lbl) { lbl.classList.add('pulse'); setTimeout(() => lbl.classList.remove('pulse'), 4000); }
    } else if (action === 'search') {
      const s = $('#searchInput');
      if (s) { s.focus(); s.scrollIntoView({ block: 'center' }); }
    }
  }

  /** Imagens enviadas pelo Compartilhar do Android: o service worker as guarda no cache até aqui. */
  async function takeSharedFiles() {
    const q = new URLSearchParams(location.search);
    if (!q.has('shared')) return;
    history.replaceState(null, '', location.pathname); // endereço limpo: recarregar não repete a importação
    if (!window.caches) return;
    try {
      const cache = await caches.open('azure-scanner-share');
      const files = [];
      for (const req of await cache.keys()) {
        const res = await cache.match(req);
        const blob = await res.blob();
        const name = decodeURIComponent(res.headers.get('X-Name') || 'foto');
        files.push(new File([blob], name, { type: blob.type || res.headers.get('Content-Type') || 'image/jpeg' }));
        await cache.delete(req);
      }
      const ok = Core.acceptSharedFiles(files);
      if (!ok.files.length) { toast(I18N.t('share.none')); return; }
      if (ok.rejected) toast(I18N.t('share.some', { n: ok.rejected }));
      state.importQueue.push(...ok.files);
      processImportQueue();
    } catch (e) { toast(I18N.t('share.none')); }
  }

  /** Bloco "Códigos lidos": chave da NF-e (validada) e demais códigos, com cópia em um toque. */
  function codesBox(d) {
    const box = document.createElement('div');
    box.className = 'codes-box';
    const row = (label, value, shown) => {
      const r = document.createElement('div');
      r.className = 'code-row';
      const t = document.createElement('span');
      t.className = 'code-text';
      t.textContent = label + ' ' + (shown || value);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'secondary';
      b.textContent = I18N.t('codes.copy');
      b.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(value); toast(I18N.t('codes.copied')); } catch (e) { toast(I18N.t('codes.copyFail')); }
      });
      r.append(t, b);
      box.appendChild(r);
    };
    if (d.nfe) {
      const n = d.nfe;
      row(n.kind + ' (' + I18N.t('codes.keyValid') + (n.fromOcr ? ', ' + I18N.t('codes.fromOcr') : '') + '):', n.key, Codes.formatNfeKey(n.key));
      const info = document.createElement('div');
      info.className = 'code-info';
      info.textContent = n.uf + ' · ' + String(n.month).padStart(2, '0') + '/' + n.year + ' · CNPJ ' + Codes.formatCnpj(n.cnpj) + ' · nº ' + n.number + ' · série ' + n.serie;
      box.appendChild(info);
    }
    for (const c of d.codes || []) {
      if (d.nfe && c.text === d.nfe.key) continue;
      row(c.format.replace('_', ' ').toUpperCase() + ':', c.text, c.text.length > 90 ? c.text.slice(0, 90) + '…' : c.text);
    }
    return box;
  }

  async function processImportQueue() {
    while (state.importQueue.length) {
      const file = state.importQueue.shift();
      try {
        const img = await loadFileAsImage(file);
        openReview(img, true);
        return;
      } catch (e) {
        toast('Arquivo inválido: ' + file.name);
      }
    }
    showTrayOrHome();
  }

  /* ---------- Detecção e revisão ---------- */
  /** Pipeline de uma página: borracha (opcional) e depois filtro. Retorna imagem RGBA. */
  function processPixels(img, filter, shadows, restore, tone) {
    let cur = img;
    if (restore) cur = Core.restorePhoto(cur.data, cur.w, cur.h);
    if (shadows) cur = Core.removeShadows(cur.data, cur.w, cur.h);
    const f = Core.applyFilter(cur.data, cur.w, cur.h, filter, { sharpen: sharpenAmount() });
    return tone && (tone.b || tone.c) ? Core.adjustTone(f.data, f.w, f.h, tone.b, tone.c) : f;
  }

  function setFilterUI(filter, shadows) {
    document.querySelectorAll('#filterGroup .chip').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.filter === filter));
    });
    $('#shadowToggle').checked = !!shadows;
  }

  /**
   * Cliente do worker (Etapa 2): roda funções do Core fora da tela principal.
   * Se o worker não puder ser criado ou falhar, executa no próprio app (mesmo resultado, sem alívio de desempenho).
   */
  const Heavy = (() => {
    let worker = null, seq = 0, unavailable = false;
    const pending = new Map();
    function makeWorker() {
      let url = 'worker.js';
      if (window.AZURE_BUNDLE) {
        const src = document.getElementById('azure-worker-src').textContent;
        url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
      }
      const w = new Worker(url);
      w.onmessage = (e) => {
        const p = pending.get(e.data.id);
        if (!p) return;
        pending.delete(e.data.id);
        if (e.data.ok) p.resolve(e.data.out);
        else p.reject(new Error(e.data.error));
      };
      w.onerror = () => {
        // o worker caiu: refaz no próprio app as tarefas que estavam em andamento
        unavailable = true;
        worker = null;
        for (const [id, p] of pending) {
          pending.delete(id);
          // operações de cache: os pixels da foto moravam só no worker, então não há o que refazer
          if (p.cache) { p.reject(new Error('Foto não está mais disponível.')); continue; }
          try { p.resolve(Core[p.fn](...p.args)); } catch (err) { p.reject(err); }
        }
      };
      return w;
    }
    // foto guardada no worker: a thread principal nunca lê os pixels da foto
    const mainCache = new Map();
    function cachePut(cacheId, bitmap) {
      if (!worker && !unavailable) {
        try { worker = makeWorker(); } catch (e) { unavailable = true; }
      }
      if (!worker) {
        return Promise.resolve().then(() => {
          const cv = document.createElement('canvas');
          cv.width = bitmap.width;
          cv.height = bitmap.height;
          const cx = cv.getContext('2d');
          cx.drawImage(bitmap, 0, 0);
          const d = cx.getImageData(0, 0, cv.width, cv.height);
          mainCache.clear();
          mainCache.set(cacheId, { data: d.data, w: cv.width, h: cv.height });
          return { w: cv.width, h: cv.height };
        });
      }
      return new Promise((resolve, reject) => {
        const id = ++seq;
        pending.set(id, { resolve, reject, fn: 'cachePut', args: [], cache: true });
        worker.postMessage({ id, op: 'cachePut', cacheId, bitmap }, [bitmap]);
      });
    }
    function cacheRun(fn, cacheId, args, opts) {
      const o = opts || {};
      if (!worker) {
        return Promise.resolve().then(() => {
          const c = mainCache.get(cacheId);
          if (!c) throw new Error('Foto não está mais disponível.');
          const out = Core[fn](c.data, c.w, c.h, ...args);
          if (o.replace) {
            mainCache.set(cacheId, { data: out.data, w: out.w, h: out.h });
            return { w: out.w, h: out.h };
          }
          return out;
        });
      }
      return new Promise((resolve, reject) => {
        const id = ++seq;
        pending.set(id, { resolve, reject, fn: 'cacheRun', args: [], cache: true });
        worker.postMessage({ id, op: 'cacheRun', cacheId, fn, args, replace: !!o.replace });
      });
    }
    function run(fn, args) {
      if (!worker && !unavailable) {
        try { worker = makeWorker(); } catch (e) { unavailable = true; }
      }
      if (!worker) return Promise.resolve().then(() => Core[fn](...args));
      return new Promise((resolve, reject) => {
        const id = ++seq;
        pending.set(id, { resolve, reject, fn, args });
        worker.postMessage({ id, fn, args });
      });
    }
    return { run, cachePut, cacheRun };
  })();

  /** Recorte da página atual, feito no worker quando a foto está guardada lá. */
  function warpForCurrent(cur, maxSide) {
    if (cur.img.cacheId) return Heavy.cacheRun('warp', cur.img.cacheId, [cur.quad, maxSide]);
    return Heavy.run('warp', [cur.img.data, cur.img.w, cur.img.h, cur.quad, maxSide]);
  }

  /** Abre a revisão já; a folha é procurada em segundo plano e o contorno chega depois. */
  function openReview(img, fromImport, presetQuad) {
    state.current = {
      img,
      bitmap: img.canvas || canvasFromRGBA(img),
      quad: presetQuad ? presetQuad.map((p) => p.slice()) : Core.defaultCorners(img.w, img.h),
      candidates: presetQuad ? [presetQuad] : [],
      auto: !!presetQuad,
      fromImport: !!fromImport,
      drag: -1,
      filter: state.defaults.filter,
      shadows: state.defaults.shadows,
      restore: !!state.defaults.restore,
      book: !!state.defaults.book,
      tone: { b: 0, c: 0 }
    };
    const cur = state.current;
    $('#brightRange').value = 0;
    $('#contrastRange').value = 0;
    setFilterUI(cur.filter, cur.shadows);
    $('#restoreToggle').checked = cur.restore;
    $('#bookToggle').checked = cur.book;
    $('#previewWrap').hidden = true;
    $('#formulaWrap').hidden = true;
    show('review');
    setReviewStatus(cur.auto);
    drawReview();
    renderCandidates();
    // sempre procura/refina na foto: o contorno do vídeo (320 px) só serve de ponto de partida
    findQuad(cur, presetQuad);
  }

  /** Procura a folha no worker; ignora o resultado se a revisão mudou (outra foto ou rotação) no meio do caminho. */
  async function findQuad(cur, presetQuad) {
    const imgRef = cur.img;
    try {
      let list;
      // com contorno prévio (câmera ao vivo): só refina na resolução real; sem ele: detecta e refina
      const fn = presetQuad ? 'refineQuads' : 'detectRefined';
      const extra = presetQuad ? [[presetQuad]] : [720];
      if (imgRef.cacheId) {
        await imgRef.ready;
        list = await Heavy.cacheRun(fn, imgRef.cacheId, extra);
      } else {
        list = await Heavy.run(fn, [imgRef.data, imgRef.w, imgRef.h, ...extra]);
      }
      if (state.current !== cur || cur.img !== imgRef) return;
      cur.candidates = list;
      cur.auto = list.length > 0;
      // não sobrescreve os cantos que o usuário já arrastou enquanto a detecção rodava
      if (list.length && !cur.touched) cur.quad = list[0].map((p) => p.slice());
      setReviewStatus(cur.auto);
      drawReview();
      renderCandidates();
    } catch (e) {
      if (state.current === cur) setReviewStatus(false);
    }
  }

  function setReviewStatus(auto) {
    $('#reviewStatus').textContent = auto ? '' : I18N.t('review.notDetected');
  }

  /** Mostra os outros contornos encontrados; o principal (maior pontuação) vem marcado. */
  function renderCandidates() {
    const cur = state.current;
    const bar = $('#candBar');
    bar.textContent = '';
    const list = cur && cur.candidates ? cur.candidates : [];
    if (list.length < 2) { bar.hidden = true; return; }
    bar.hidden = false;
    list.forEach((q, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.textContent = I18N.t('review.candidate', { n: i + 1 });
      b.setAttribute('aria-pressed', String(JSON.stringify(q) === JSON.stringify(cur.quad)));
      b.addEventListener('click', () => {
        cur.quad = q.map((p) => p.slice());
        $('#previewWrap').hidden = true;
        renderCandidates();
        drawReview();
      });
      bar.appendChild(b);
    });
  }

  function drawReview() {
    const cur = state.current;
    if (!cur) return;
    const canvas = $('#reviewCanvas');
    const cssW = canvas.parentElement.clientWidth || 320;
    const scale = cssW / cur.img.w;
    canvas.width = Math.round(cssW);
    canvas.height = Math.round(cur.img.h * scale);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(cur.bitmap, 0, 0, canvas.width, canvas.height);

    const pts = cur.quad.map((p) => [p[0] * scale, p[1] * scale]);
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#1f9bd7';
    ctx.fillStyle = 'rgba(31,155,215,0.18)';
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    pts.forEach((p) => {
      ctx.beginPath();
      ctx.arc(p[0], p[1], 9, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.strokeStyle = '#0b4f8a';
      ctx.stroke();
    });
  }

  function canvasToImage(e) {
    const canvas = $('#reviewCanvas');
    const r = canvas.getBoundingClientRect();
    const cur = state.current;
    return [
      Math.min(cur.img.w, Math.max(0, (e.clientX - r.left) / r.width * cur.img.w)),
      Math.min(cur.img.h, Math.max(0, (e.clientY - r.top) / r.height * cur.img.h))
    ];
  }

  function setupReviewPointer() {
    const canvas = $('#reviewCanvas');
    canvas.addEventListener('pointerdown', (e) => {
      const cur = state.current;
      if (!cur) return;
      const p = canvasToImage(e);
      const r = 28 * (cur.img.w / canvas.getBoundingClientRect().width);
      let best = -1, bd = Infinity;
      cur.quad.forEach((q, i) => {
        const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (d < bd) { bd = d; best = i; }
      });
      if (bd <= r) {
        cur.drag = best;
        cur.touched = true;
        canvas.setPointerCapture(e.pointerId);
        e.preventDefault();
        drawMagnifier(p[0], p[1], e.clientX, e.clientY);
      }
    });
    canvas.addEventListener('pointermove', (e) => {
      const cur = state.current;
      if (!cur || cur.drag < 0) return;
      cur.quad[cur.drag] = canvasToImage(e);
      drawReview();
      const pm = cur.quad[cur.drag];
      drawMagnifier(pm[0], pm[1], e.clientX, e.clientY);
    });
    const end = () => { if (state.current) state.current.drag = -1; $('#magnifier').hidden = true; };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
  }

  async function previewReview() {
    const cur = state.current;
    if (!cur) return;
    const btn = $('#btnPreview');
    btn.disabled = true;
    try {
      await new Promise((r) => setTimeout(r, 30));
      let small = await warpForCurrent(cur, 900);
      // a prévia aplica a remoção de dedos também, como a página confirmada (senão a prévia engana)
      if (removeSkinOn()) small = Core.removeSkin(small.data, small.w, small.h);
      const out = processPixels(small, cur.filter, cur.shadows, cur.restore, cur.tone);
      const c = $('#previewCanvas');
      c.width = out.w;
      c.height = out.h;
      c.getContext('2d').putImageData(new ImageData(out.data, out.w, out.h), 0, 0);
      $('#previewWrap').hidden = false;
    } catch (e) {
      toast('Não foi possível gerar a pré-visualização.');
    } finally {
      btn.disabled = false;
    }
  }

  /** Divide a página dupla em [esquerda, direita] (lombada detectada automaticamente). */
  function splitSpreadParts(warped) {
    const s = Core.splitSpread(warped.data, warped.w, warped.h);
    return [s.left, s.right];
  }

  async function confirmPage() {
    const cur = state.current;
    if (!cur) return;
    const btn = $('#btnConfirmCrop');
    btn.disabled = true;
    cur.confirming = true; // impede a troca pela foto em resolução total no meio do recorte
    try {
      await new Promise((r) => setTimeout(r, 30));
      if (cur.img.ready) await cur.img.ready;
      const warpedRaw = await warpForCurrent(cur, 3500);
      let warped = autoRotateOn() ? await Heavy.run('deskew', [warpedRaw.data, warpedRaw.w, warpedRaw.h]) : warpedRaw;
      warped = await Heavy.run('trimMargins', [warped.data, warped.w, warped.h]);
      if (qualityAlertOn() && !cur.restore && !cur.qualityAsked) {
        const q = await Heavy.run('qualityCheck', [warped.data, warped.w, warped.h]);
        if (q.issues.length) {
          const key = q.issues.length > 1 ? 'quality.both' : 'quality.' + q.issues[0];
          if (confirm(I18N.t(key))) {
            cur.confirming = false;
            cancelReview();
            if (!cur.fromImport) startCamera();
            return;
          }
          cur.qualityAsked = true; // o usuário optou por manter: não pergunta de novo nesta foto
        }
      }
      if (removeSkinOn()) warped = await Heavy.run('removeSkin', [warped.data, warped.w, warped.h]);
      const parts = cur.book ? splitSpreadParts(warped) : [warped];
      for (const part of parts) {
        const jpeg = await encodeJpeg(canvasFromRGBA(part), 0.92);
        const thumbCanvas = document.createElement('canvas');
        const tw = 160, th = Math.max(2, Math.round(part.h * tw / part.w));
        thumbCanvas.width = tw;
        thumbCanvas.height = th;
        thumbCanvas.getContext('2d').drawImage(canvasFromRGBA(part), 0, 0, tw, th);
        const thumbBytes = await encodeJpeg(thumbCanvas, 0.8);
        const thumbUrl = URL.createObjectURL(blobFromBytes(thumbBytes, 'image/jpeg'));
        state.session.push({
          orig: { jpeg, w: part.w, h: part.h },
          thumbUrl,
          filter: cur.filter,
          shadows: cur.shadows,
          restore: !!cur.restore,
          tone: cur.tone,
          rendered: null
        });
        persistDraft();
      }
      state.defaults = { filter: cur.filter, shadows: cur.shadows, restore: !!cur.restore, book: !!cur.book };
      state.current = null;
      toast(parts.length > 1 ? 'Livro: 2 páginas adicionadas.' : 'Página ' + state.session.length + ' adicionada.');

      if (cur.fromImport && state.importQueue.length) { processImportQueue(); return; }
      if (!cur.fromImport && $('#batchToggle').checked) { startCamera(); return; }
      showTrayOrHome();
    } catch (e) {
      cur.confirming = false;
      toast('Falha ao processar a página.');
    } finally {
      btn.disabled = false;
    }
  }

  function cancelReview() {
    const cur = state.current;
    state.current = null;
    if (cur && cur.fromImport && state.importQueue.length) { processImportQueue(); return; }
    showTrayOrHome();
  }

  /* ---------- Anotação à mão livre (Etapa 4, subetapa 4.1) ---------- */
  let annot = null; // {page, strokes, current, bmp}
  const ANNOT_WIDTH = 0.006; // espessura relativa à largura da página

  /** Desenha os traços (coordenadas relativas à página) sobre um canvas. Usado no preview e no PDF. */
  function drawStrokes(canvas, strokes) {
    const ctx = canvas.getContext('2d');
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const s of strokes) {
      if (Core.isStamp(s)) { drawStamp(ctx, canvas, s); continue; }
      if (s.sigItem) { drawStrokes(canvas, Core.placeSignature(s, s.x, s.y, s.w)); continue; }
      if (!s.points.length) continue;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = Math.max(1, s.width * canvas.width);
      ctx.beginPath();
      s.points.forEach((q, k) => {
        const x = q[0] * canvas.width, y = q[1] * canvas.height;
        if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      if (s.points.length === 1) ctx.lineTo(s.points[0][0] * canvas.width + 0.01, s.points[0][1] * canvas.height);
      ctx.stroke();
    }
  }

  /** Carimbo: texto em negrito dentro de um retângulo da mesma cor. */
  function drawStamp(ctx, canvas, s) {
    const fontPx = Math.max(10, s.size * canvas.width);
    const x = s.x * canvas.width, y = s.y * canvas.height;
    ctx.font = 'bold ' + fontPx + 'px sans-serif';
    ctx.textBaseline = 'top';
    const tw = ctx.measureText(s.text).width;
    const pad = fontPx * 0.25;
    ctx.lineWidth = Math.max(2, fontPx * 0.09);
    ctx.strokeStyle = s.color;
    ctx.fillStyle = s.color;
    ctx.strokeRect(x - pad, y - pad, tw + pad * 2, fontPx + pad * 2);
    ctx.fillText(s.text, x, y);
  }

  function drawAnnot() {
    if (!annot || !annot.bmp) return;
    const cv = $('#annotCanvas');
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.drawImage(annot.bmp, 0, 0, cv.width, cv.height);
    drawStrokes(cv, annot.strokes);
  }

  function openAnnotate(page) {
    annot = {
      page,
      strokes: (page.strokes || []).map((s) => ({ color: s.color, width: s.width, points: s.points.map((q) => q.slice()) })),
      current: null,
      bmp: null
    };
    $('#annotDialog').hidden = false;
    createImageBitmap(blobFromBytes(page.orig.jpeg, 'image/jpeg')).then((bmp) => {
      if (!annot) return;
      annot.bmp = bmp;
      const cv = $('#annotCanvas');
      const maxW = Math.min(560, window.innerWidth - 64);
      cv.width = Math.round(maxW);
      cv.height = Math.round(bmp.height * maxW / bmp.width);
      drawAnnot();
    });
  }

  function closeAnnotate(save) {
    if (annot && save) {
      annot.page.strokes = annot.strokes;
      annot.page.rendered = null; // a página será refeita com as anotações
      persistDraft();
      renderTray();
    }
    if (annot && annot.bmp && annot.bmp.close) annot.bmp.close();
    annot = null;
    $('#annotDialog').hidden = true;
  }

  /** Assinatura guardada no aparelho (só traços; nenhum dado pessoal além do próprio desenho). */
  function getSignature() {
    try {
      const raw = localStorage.getItem('azure-scanner.signature');
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function annotPoint(e) {
    const r = $('#annotCanvas').getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
  }

  /* ---------- Retomada da digitalização (Etapa 4, subetapa 4) ---------- */
  /* As páginas da sessão são gravadas a cada mudança (config 'draftSession'). Se o navegador fechar no meio,
     o app oferece recuperá-las na próxima abertura. Gravações são enfileiradas para não se atropelarem. */
  let draftChain = Promise.resolve();

  function storeDraft(records) {
    return openDB().then((db) => new Promise((res, rej) => {
      const t = db.transaction('config', 'readwrite');
      const st = t.objectStore('config');
      if (records.length) st.put(records, 'draftSession');
      else st.delete('draftSession');
      t.oncomplete = () => { db.close(); res(); };
      t.onerror = () => { db.close(); rej(t.error); };
    }));
  }

  /** Grava um retrato da sessão agora; a escrita acontece em seguida, na fila. */
  function persistDraft() {
    state.draftTouched = true;
    const snapshot = Core.draftRecords(state.session);
    draftChain = draftChain.then(() => storeDraft(snapshot)).catch(() => {});
  }

  function clearDraft() {
    draftChain = draftChain.then(() => storeDraft([])).catch(() => {});
  }

  function readDraft() {
    return openDB().then((db) => new Promise((res, rej) => {
      const t = db.transaction('config', 'readonly');
      const req = t.objectStore('config').get('draftSession');
      req.onsuccess = () => { db.close(); res(req.result || []); };
      req.onerror = () => { db.close(); rej(req.error); };
    }));
  }

  /** Oferece recuperar a digitalização interrompida, depois que termo e tour estiverem fechados. */
  async function offerDraftRestore(tries = 0) {
    if (state.session.length) return;
    if (!termsAccepted() || !$('#tourDialog').hidden) {
      if (tries < 5) setTimeout(() => offerDraftRestore(tries + 1).catch(() => {}), 3000);
      return;
    }
    const recs = await readDraft();
    if (!recs.length) return;
    if (!confirm('Há ' + recs.length + ' página(s) de uma digitalização que não foi concluída. Recuperar?')) {
      clearDraft();
      return;
    }
    for (const r of recs) {
      const bmp = await createImageBitmap(blobFromBytes(r.jpeg, 'image/jpeg'));
      const thumbCanvas = document.createElement('canvas');
      const tw = 160, th = Math.max(2, Math.round(r.h * tw / r.w));
      thumbCanvas.width = tw;
      thumbCanvas.height = th;
      thumbCanvas.getContext('2d').drawImage(bmp, 0, 0, tw, th);
      bmp.close && bmp.close();
      const thumbUrl = URL.createObjectURL(blobFromBytes(await encodeJpeg(thumbCanvas, 0.8), 'image/jpeg'));
      state.session.push({
        orig: { jpeg: r.jpeg, w: r.w, h: r.h },
        thumbUrl,
        filter: r.filter,
        shadows: r.shadows,
        restore: r.restore,
        tone: r.tone,
        strokes: r.strokes || [],
        rendered: null
      });
    }
    show('tray');
    renderTray();
    toast('Digitalização recuperada.');
  }

  /* ---------- Sessão de páginas ---------- */
  function clearThumbs() {
    state.session.forEach((p) => { if (p.thumbUrl) URL.revokeObjectURL(p.thumbUrl); });
  }

  function renderTray() {
    // a bandeja vazia na abertura não apaga um rascunho que ainda não foi respondido
    if (state.session.length || state.draftTouched) persistDraft();
    const list = $('#pageList');
    list.textContent = '';
    state.session.forEach((p, i) => {
      const li = document.createElement('li');
      const img = document.createElement('img');
      img.src = p.thumbUrl;
      img.alt = 'Miniatura da página ' + (i + 1);
      const body = document.createElement('div');
      const title = document.createElement('div');
      title.className = 'page-title';
      title.textContent = I18N.t('page.title', { n: i + 1 });
      const controls = document.createElement('div');
      controls.className = 'page-controls';

      const sel = document.createElement('select');
      sel.setAttribute('aria-label', 'Filtro da página ' + (i + 1));
      Object.keys(FILTER_LABELS).forEach((k) => sel.appendChild(new Option(I18N.t('filter.' + k), k)));
      sel.value = p.filter;
      sel.addEventListener('change', () => { p.filter = sel.value; p.rendered = null; });

      const sh = document.createElement('button');
      sh.type = 'button';
      sh.className = 'secondary small';
      sh.textContent = p.shadows ? I18N.t('page.noBorder') : I18N.t('page.border');
      sh.setAttribute('aria-pressed', String(!!p.shadows));
      sh.addEventListener('click', () => { p.shadows = !p.shadows; p.rendered = null; renderTray(); });

      const handle = document.createElement('span');
      handle.className = 'drag-handle';
      handle.innerHTML = '<svg viewBox="0 0 12 20" width="12" height="20" aria-hidden="true" fill="currentColor"><circle cx="3" cy="4" r="1.8"/><circle cx="9" cy="4" r="1.8"/><circle cx="3" cy="10" r="1.8"/><circle cx="9" cy="10" r="1.8"/><circle cx="3" cy="16" r="1.8"/><circle cx="9" cy="16" r="1.8"/></svg>';
      handle.setAttribute('role', 'button');
      handle.setAttribute('tabindex', '0');
      handle.setAttribute('aria-label', I18N.t('page.drag'));
      enableTrayDrag(handle, li, i);

      const up = document.createElement('button');
      up.type = 'button';
      up.className = 'secondary small';
      up.textContent = I18N.t('page.up');
      up.disabled = i === 0;
      up.addEventListener('click', () => movePage(i, -1));

      const down = document.createElement('button');
      down.type = 'button';
      down.className = 'secondary small';
      down.textContent = I18N.t('page.down');
      down.disabled = i === state.session.length - 1;
      down.addEventListener('click', () => movePage(i, 1));

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'secondary small danger';
      del.textContent = I18N.t('btn.remove');
      del.addEventListener('click', () => removePage(i));

      const rs = document.createElement('button');
      rs.type = 'button';
      rs.className = 'secondary small';
      rs.textContent = p.restore ? I18N.t('page.noRestore') : I18N.t('page.restore');
      rs.setAttribute('aria-pressed', String(!!p.restore));
      rs.addEventListener('click', () => { p.restore = !p.restore; p.rendered = null; renderTray(); });

      const annBtn = document.createElement('button');
      annBtn.type = 'button';
      annBtn.className = 'secondary small';
      annBtn.textContent = I18N.t('page.annotate');
      annBtn.addEventListener('click', () => openAnnotate(p));
      // cabeçalho do item (título + filtro) ao lado da miniatura; ações numa linha própria, na largura toda
      body.className = 'page-head';
      body.append(title, sel);
      controls.append(annBtn, sh, rs, up, down);
      if (i < state.session.length - 1) {
        const mergeBtn = document.createElement('button');
        mergeBtn.type = 'button';
        mergeBtn.className = 'secondary small';
        mergeBtn.textContent = I18N.t('page.merge');
        mergeBtn.addEventListener('click', () => mergeWithNext(i));
        controls.appendChild(mergeBtn);
      }
      controls.appendChild(del);
      img.className = 'page-thumb';
      li.append(handle, img, body, controls);
      list.appendChild(li);
    });
    const n = state.session.length;
    $('#trayInfo').textContent = n === 0 ? I18N.t('tray.empty') :
      I18N.t(n === 1 ? 'tray.pages1' : 'tray.pagesN', { n });
    $('#btnGenerate').disabled = n === 0;
  }

  /** Reordenação por arrasto (Etapa 4): segure a alça e arraste a página para cima ou para baixo. */
  function enableTrayDrag(handle, li, i) {
    handle.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      handle.setPointerCapture(ev.pointerId);
      const items = [...$('#pageList').children];
      const centers = items.map((el) => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; });
      const startY = ev.clientY;
      let target = i;
      li.classList.add('dragging');
      const onMove = (e) => {
        const dy = e.clientY - startY;
        li.style.transform = `translateY(${dy}px)`;
        target = Core.dragTarget(centers, centers[i] + dy);
      };
      const onEnd = () => {
        handle.removeEventListener('pointermove', onMove);
        handle.removeEventListener('pointerup', onEnd);
        handle.removeEventListener('pointercancel', onEnd);
        li.classList.remove('dragging');
        li.style.transform = '';
        if (target !== i) {
          state.session = Core.moveItem(state.session, i, target);
          renderTray();
        }
      };
      handle.addEventListener('pointermove', onMove);
      handle.addEventListener('pointerup', onEnd);
      handle.addEventListener('pointercancel', onEnd);
    });
  }

  /** Frente e verso: junta a página i com a seguinte, uma em cima da outra, numa única folha. */
  /**
   * Leva anotações de uma página para o espaço da imagem empilhada (W x H), onde a página
   * ocupa pw x ph a partir de (ox, oy). Coordenadas são frações da página, então cada eixo
   * é remapeado separadamente. Assinaturas viram traços (já posicionadas em coordenadas de
   * página). Tamanho de texto e espessura de traço seguem a escala de x, que é a base do
   * desenho em drawStrokes/drawStamp.
   */
  function mapAnnotsToStack(items, pw, ph, ox, oy, W, H) {
    const tx = (u) => (ox + u * pw) / W;
    const ty = (v) => (oy + v * ph) / H;
    const sx = pw / W;
    const out = [];
    for (const it of items || []) {
      if (Core.isStamp(it)) {
        out.push(Object.assign({}, it, { x: tx(it.x), y: ty(it.y), size: it.size * sx }));
        continue;
      }
      const parts = it.sigItem ? Core.placeSignature(it, it.x, it.y, it.w) : [it];
      for (const s of parts) {
        if (!Array.isArray(s.points)) continue;
        out.push({ color: s.color, width: s.width * sx, points: s.points.map((q) => [tx(q[0]), ty(q[1])]) });
      }
    }
    return out;
  }

  async function mergeWithNext(i) {
    const first = state.session[i], second = state.session[i + 1];
    if (!first || !second) return;
    try {
      const rgbaOf = async (p) => {
        const bmp = await createImageBitmap(blobFromBytes(p.orig.jpeg, 'image/jpeg'));
        const cv = document.createElement('canvas');
        cv.width = bmp.width;
        cv.height = bmp.height;
        cv.getContext('2d').drawImage(bmp, 0, 0);
        if (bmp.close) bmp.close();
        return { data: cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data, w: cv.width, h: cv.height };
      };
      const stacked = Core.stackImages(await rgbaOf(first), await rgbaOf(second), Math.round(Math.max(first.orig.w, second.orig.w) * 0.02));
      // limita o lado maior para não ficar pesado demais na memória
      let canvas = canvasFromRGBA(stacked);
      const big = Math.max(stacked.w, stacked.h);
      if (big > 4000) {
        const k = 4000 / big;
        const small = document.createElement('canvas');
        small.width = Math.round(stacked.w * k);
        small.height = Math.round(stacked.h * k);
        small.getContext('2d').drawImage(canvas, 0, 0, small.width, small.height);
        canvas = small;
      }
      const jpeg = await encodeJpeg(canvas, 0.92);
      const thumbCanvas = document.createElement('canvas');
      const tw = 160, th = Math.max(2, Math.round(canvas.height * tw / canvas.width));
      thumbCanvas.width = tw;
      thumbCanvas.height = th;
      thumbCanvas.getContext('2d').drawImage(canvas, 0, 0, tw, th);
      const thumbUrl = URL.createObjectURL(blobFromBytes(await encodeJpeg(thumbCanvas, 0.8), 'image/jpeg'));
      [first, second].forEach((p) => { if (p.thumbUrl) URL.revokeObjectURL(p.thumbUrl); });
      state.session.splice(i, 2, {
        orig: { jpeg, w: canvas.width, h: canvas.height },
        thumbUrl,
        filter: first.filter,
        shadows: first.shadows,
        restore: first.restore,
        tone: first.tone,
        strokes: [
          ...mapAnnotsToStack(first.strokes, first.orig.w, first.orig.h, Math.round((stacked.w - first.orig.w) / 2), 0, stacked.w, stacked.h),
          ...mapAnnotsToStack(second.strokes, second.orig.w, second.orig.h, Math.round((stacked.w - second.orig.w) / 2), stacked.h - second.orig.h, stacked.w, stacked.h)
        ],
        rendered: null
      });
      persistDraft();
      renderTray();
      toast(I18N.t('page.merged'));
    } catch (e) {
      toast('Não foi possível juntar as páginas.');
    }
  }

  function movePage(i, delta) {
    const j = i + delta;
    if (j < 0 || j >= state.session.length) return;
    [state.session[i], state.session[j]] = [state.session[j], state.session[i]];
    renderTray();
  }

  function removePage(i) {
    const [p] = state.session.splice(i, 1);
    if (p && p.thumbUrl) URL.revokeObjectURL(p.thumbUrl);
    renderTray();
  }

  function showTrayOrHome() {
    if (state.session.length) {
      show('tray');
      renderTray();
    } else {
      show('home');
      renderLibrary();
    }
  }

  /* ---------- Geração de PDF ---------- */
  /** Aplica borracha e filtro da página e codifica em JPEG (cache em page.rendered). */
  async function renderPage(page, profile) {
    const prof = profile || Core.PDF_PROFILES.padrao;
    // a chave inclui a nitidez: mudar o ajuste global precisa invalidar a versão renderizada
    const renderKey = prof.maxSide + ':' + JSON.stringify(sharpenAmount());
    if (page.rendered && page.renderedKey === renderKey) return page.rendered;
    const bmp = await createImageBitmap(blobFromBytes(page.orig.jpeg, 'image/jpeg'));
    const c = document.createElement('canvas');
    c.width = bmp.width;
    c.height = bmp.height;
    c.getContext('2d').drawImage(bmp, 0, 0);
    if (bmp.close) bmp.close();
    const pixels = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const out = await Heavy.run('processPage', [pixels, c.width, c.height, { filter: page.filter, shadows: page.shadows, restore: page.restore, tone: page.tone, sharpen: sharpenAmount() }]);
    let canvas = canvasFromRGBA(out);
    if (page.strokes && page.strokes.length) drawStrokes(canvas, page.strokes);
    const big = Math.max(out.w, out.h);
    if (big > prof.maxSide) {
      const k = prof.maxSide / big;
      const c2 = document.createElement('canvas');
      c2.width = Math.round(out.w * k);
      c2.height = Math.round(out.h * k);
      c2.getContext('2d').drawImage(canvas, 0, 0, c2.width, c2.height);
      canvas = c2;
    }
    const jpeg = await encodeJpeg(canvas, prof.quality);
    page.rendered = { jpeg, w: canvas.width, h: canvas.height };
    page.renderedKey = renderKey;
    return page.rendered;
  }

  /** Miniatura pequena da primeira página, guardada com o documento. */
  async function makeThumb(page) {
    const bmp = await createImageBitmap(blobFromBytes(page.jpeg, 'image/jpeg'));
    const tw = 160, th = Math.max(2, Math.round(bmp.height * tw / bmp.width));
    const c = document.createElement('canvas');
    c.width = tw;
    c.height = th;
    c.getContext('2d').drawImage(bmp, 0, 0, tw, th);
    if (bmp.close) bmp.close();
    return blobFromBytes(await encodeJpeg(c, 0.8), 'image/jpeg');
  }

  /* ---------- Perfis de digitalização ---------- */
  const PROFILES_KEY = 'azure-scanner.profiles';
  function loadProfiles() {
    try {
      const list = JSON.parse(localStorage.getItem(PROFILES_KEY) || '[]');
      return (Array.isArray(list) ? list : []).map(Core.sanitizeProfile).filter(Boolean).slice(0, 20);
    } catch (e) { return []; }
  }
  function storeProfiles(list) { localStorage.setItem(PROFILES_KEY, JSON.stringify(list.slice(0, 20))); }
  function profileById(id) { return loadProfiles().find((p) => p.id === id) || null; }
  let editingProfile = null;

  function renderProfileList() {
    const ul = $('#profileList');
    ul.textContent = '';
    for (const p of loadProfiles()) {
      const li = document.createElement('li');
      li.className = 'doc';
      const t = document.createElement('div');
      t.textContent = p.name + ' — ' + p.template + (p.folder ? ' · ' + p.folder : '');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'secondary';
      b.textContent = I18N.t('btn.rename');
      b.addEventListener('click', () => openProfileDialog(p));
      li.append(t, b);
      ul.appendChild(li);
    }
  }

  function openProfileDialog(p) {
    editingProfile = p || null;
    $('#pfName').value = p ? p.name : '';
    $('#pfTemplate').value = p ? p.template : 'Documento_{data}_{seq}';
    $('#pfFolder').value = p ? p.folder : '';
    $('#pfPdf').value = p ? p.pdfProfile : 'padrao';
    $('#pfMode').value = p ? p.mode : 'multi';
    $('#pfSeq').value = p ? p.seq + 1 : 1;
    $('#pfDelete').hidden = !p;
    updateProfilePreview();
    $('#profileDialog').hidden = false;
    $('#pfName').focus();
  }
  function updateProfilePreview() {
    const n = parseInt($('#pfSeq').value, 10);
    const name = Core.expandName($('#pfTemplate').value, new Date(), Number.isFinite(n) && n > 0 ? n : 1);
    $('#pfPreview').textContent = I18N.t('profiles.preview') + ' ' + (name || '—');
  }
  function saveProfileForm() {
    const n = parseInt($('#pfSeq').value, 10);
    const p = Core.sanitizeProfile({ id: editingProfile ? editingProfile.id : '', name: $('#pfName').value, template: $('#pfTemplate').value,
      folder: $('#pfFolder').value, pdfProfile: $('#pfPdf').value, mode: $('#pfMode').value, seq: Number.isFinite(n) && n > 0 ? n - 1 : 0 });
    if (!p || !Core.expandName(p.template, new Date(), 1)) { toast(I18N.t('profiles.invalid')); return; }
    const list = loadProfiles();
    const i = list.findIndex((x) => x.id === p.id);
    if (i >= 0) list[i] = p; else if (list.length >= 20) { toast(I18N.t('profiles.limit')); return; } else list.push(p);
    storeProfiles(list);
    $('#profileDialog').hidden = true;
    renderProfileList();
  }
  function deleteProfileForm() {
    if (!editingProfile || !confirm(I18N.t('profiles.confirmDelete'))) return;
    storeProfiles(loadProfiles().filter((p) => p.id !== editingProfile.id));
    if (localStorage.getItem('azure-scanner.lastProfile') === editingProfile.id) localStorage.removeItem('azure-scanner.lastProfile');
    $('#profileDialog').hidden = true;
    renderProfileList();
  }

  /** Preenche o diálogo de salvar com o perfil escolhido; guarda o nome sugerido para só contar o número se ele não for alterado. */
  let appliedProfile = null; // {id, name}
  function applyScanProfile(id) {
    const p = id ? profileById(id) : null;
    appliedProfile = null;
    if (!p) return;
    const name = Core.expandName(p.template, new Date(), p.seq + 1);
    $('#docName').value = name || stamp(new Date());
    $('#docFolder').value = p.folder;
    $('#pdfProfile').value = p.pdfProfile;
    document.querySelector('input[name="mode"][value="' + p.mode + '"]').checked = true;
    appliedProfile = { id: p.id, name: $('#docName').value };
  }
  function fillProfileSelect() {
    const sel = $('#scanProfile');
    sel.textContent = '';
    const none = document.createElement('option');
    none.value = '';
    none.textContent = I18N.t('profiles.none');
    sel.appendChild(none);
    for (const p of loadProfiles()) {
      const o = document.createElement('option');
      o.value = p.id;
      o.textContent = p.name;
      sel.appendChild(o);
    }
    const last = localStorage.getItem('azure-scanner.lastProfile') || '';
    sel.value = loadProfiles().some((p) => p.id === last) ? last : '';
  }
  function bumpProfileSeq(savedBase) {
    if (!appliedProfile || savedBase !== appliedProfile.name) return; // nome editado à mão: não consome o número
    const list = loadProfiles();
    const p = list.find((x) => x.id === appliedProfile.id);
    if (p) { p.seq += 1; storeProfiles(list); }
  }

  function openSaveDialog() {
    if (!state.session.length) return;
    $('#docName').value = stamp(new Date());
    $('#docFolder').value = '';
    $('#protectToggle').checked = false;
    $('#pdfPassword').value = '';
    $('#pdfPassword').disabled = true;
    $('#printToggle').checked = false;
    document.querySelector('input[name="mode"][value="multi"]').checked = true;
    fillProfileSelect();
    applyScanProfile($('#scanProfile').value);
    $('#saveDialog').hidden = false;
    $('#docName').focus();
    refreshOcrControls();
  }

  function closeSaveDialog() { $('#saveDialog').hidden = true; }

  /** Imprime as páginas tratadas por uma página oculta de impressão (imagens, sem o texto reconhecido). */
  function printPages(rendered) {
    const urls = rendered.map((r) => URL.createObjectURL(blobFromBytes(r.jpeg, 'image/jpeg')));
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
    let done = false;
    const cleanup = () => {
      if (done) return;
      done = true;
      urls.forEach((u) => URL.revokeObjectURL(u));
      frame.remove();
    };
    frame.onload = async () => {
      try {
        const imgs = [...frame.contentDocument.images];
        await Promise.all(imgs.map((im) => im.complete ? null : new Promise((res) => { im.onload = im.onerror = res; })));
        frame.contentWindow.onafterprint = cleanup;
        frame.contentWindow.focus();
        frame.contentWindow.print();
        setTimeout(cleanup, 120000);
      } catch (e) {
        cleanup();
        toast('Não foi possível imprimir neste aparelho.');
      }
    };
    frame.srcdoc = Core.printHtml(urls);
    document.body.appendChild(frame);
    return Promise.resolve();
  }

  /** PDF comum ou protegido por senha (AES-256), conforme a escolha no diálogo de salvamento. */
  function makePdf(pages, password) {
    if (!password) return Promise.resolve(Core.buildPdf(pages));
    return window.PdfCrypt.encryptPdf(Core.pdfLayout(pages), password);
  }

  async function savePdf() {
    if (!state.session.length) { toast('Nenhuma página para salvar.'); return; }
    const protect = $('#protectToggle').checked;
    const password = protect ? $('#pdfPassword').value : '';
    if (protect && password.length < 4) { toast('A senha precisa ter pelo menos 4 caracteres.'); return; }
    const btn = $('#btnSaveConfirm');
    btn.disabled = true;
    try {
      const mode = document.querySelector('input[name="mode"]:checked').value;
      const base = cleanText($('#docName').value, 80) || stamp(new Date());
      const folder = cleanText($('#docFolder').value, 40);
      const now = Date.now();
      const rendered = [];
      const profile = Core.PDF_PROFILES[$('#pdfProfile').value] || Core.PDF_PROFILES.padrao;
      for (const p of state.session) rendered.push(await renderPage(p, profile));
      const thumbs = [];
      for (const r of rendered) thumbs.push(await makeThumb(r));

      const ocr = await runOcr(rendered); // null quando o OCR está desligado ou indisponível
      let scans = null; // leitura de códigos de barras/QR e chave da NF-e
      if (readCodesOn()) {
        toast(I18N.t('codes.reading'));
        scans = mode === 'multi'
          ? [await Codes.scanPages(rendered.map((r) => r.jpeg), ocr ? joinPageTexts(ocr.pages.map((p) => p.text)) : '')]
          : await Promise.all(rendered.map((r, i) => Codes.scanPages([r.jpeg], ocr ? ocr.pages[i].text : '')));
      }
      const withCodes = (d, scan) => {
        if (scan && scan.nfe) d.nfe = scan.nfe;
        if (scan && scan.codes.length) d.codes = scan.codes;
        return d;
      };
      const docs = [];
      if (mode === 'multi') {
        const wm = getWatermark();
        const pages = rendered.map((r, i) => ({ jpeg: r.jpeg, w: r.w, h: r.h, words: ocr ? ocr.pages[i].words : undefined, watermark: wm || undefined }));
        docs.push(withCodes({ id: uid(), name: base, createdAt: now, pageCount: rendered.length, folder, tags: [], thumb: thumbs[0], images: rendered.map((r) => r.jpeg),
          ocrText: ocr ? joinPageTexts(ocr.pages.map((p) => p.text)) : '',
          ocrLang: ocr ? ocr.lang : '',
          pdf: blobFromBytes(await makePdf(pages, password), 'application/pdf') }, scans && scans[0]));
      } else {
        for (let i = 0; i < rendered.length; i++) {
          const r = rendered[i];
          const name = rendered.length > 1 ? base + ' - ' + (i + 1) : base;
          const page = { jpeg: r.jpeg, w: r.w, h: r.h, words: ocr ? ocr.pages[i].words : undefined, watermark: getWatermark() || undefined };
          docs.push(withCodes({ id: uid(), name, createdAt: now + i, pageCount: 1, folder, tags: [], thumb: thumbs[i], images: [r.jpeg],
            ocrText: ocr ? ocr.pages[i].text : '', ocrLang: ocr ? ocr.lang : '',
            pdf: blobFromBytes(await makePdf([page], password), 'application/pdf') }, scans && scans[i]));
        }
      }
      const verdict = await checkSpaceFor(docs);
      if (verdict.level === 'block') { alert(I18N.t('space.block', { need: Core.formatBytes(verdict.needed), free: Core.formatBytes(verdict.free || 0) })); return; }
      if (verdict.level === 'warn' && !confirm(I18N.t('space.warn', { need: Core.formatBytes(verdict.needed), free: Core.formatBytes(verdict.free || 0) }))) return;
      const savedIds = [];
      try {
        for (const d of docs) { await saveDoc(d); savedIds.push(d.id); }
      } catch (err) {
        // desfaz o que já entrou neste lote: nunca deixa gravação pela metade
        for (const id of savedIds) { try { await deleteDoc(id); } catch (e2) { /* melhor esforço */ } }
        throw err;
      }
      bumpProfileSeq(base);
      if (appliedProfile) localStorage.setItem('azure-scanner.lastProfile', appliedProfile.id); else localStorage.removeItem('azure-scanner.lastProfile');
      clearThumbs();
      state.session = [];
      clearDraft();
      if ($('#printToggle').checked) printPages(rendered).catch(() => toast('Não foi possível imprimir neste aparelho.'));
      closeSaveDialog();
      let msg = docs.length === 1 ? 'PDF salvo na biblioteca.' : docs.length + ' PDFs salvos na biblioteca.';
      if (ocr && ocr.failed) {
        msg = ocr.failed === rendered.length
          ? 'PDF salvo sem texto: o reconhecimento falhou.'
          : ocr.failed + ' página(s) sem reconhecimento de texto.';
      }
      toast(msg);
      show('home');
      renderLibrary();
      maybeWarnNotPersistent();
      if (autoFolderOn() && folderSupported()) copyDocsToFolder(docs, { interactive: false }).catch(() => {});
    } catch (e) {
      if (Core.isQuotaError(e)) alert(I18N.t('space.quota'));
      else toast('Não foi possível salvar. Verifique o armazenamento do aparelho.');
    } finally {
      btn.disabled = false;
    }
  }

  /* ---------- OCR ---------- */
  function joinPageTexts(texts) {
    if (texts.length === 1) return texts[0];
    return texts.map((t, i) => '— página ' + (i + 1) + ' —\n' + t).join('\n\n');
  }

  /** Executa o OCR nas páginas renderizadas. Retorna {lang, pages:[{text,words}], failed} ou null. */
  async function runOcr(rendered) {
    if (!$('#ocrToggle').checked) return null;
    const lang = $('#ocrLang').value;
    const cache = await getCache();
    if (!(await Models.isInstalled(cache, lang))) {
      toast('Idioma não instalado. O PDF será salvo sem texto.');
      return null;
    }
    let session;
    try {
      session = await Ocr.openSession(lang);
    } catch (e) {
      toast('Motor de OCR indisponível. O PDF será salvo sem texto.');
      return null;
    }
    const pages = [];
    let failed = 0;
    try {
      for (let i = 0; i < rendered.length; i++) {
        toast('Reconhecendo texto: página ' + (i + 1) + ' de ' + rendered.length);
        const r = rendered[i];
        try {
          pages.push(await session.recognize(blobFromBytes(r.jpeg, 'image/jpeg'), r.w, r.h));
        } catch (e) {
          failed++;
          pages.push({ text: '', words: [] });
        }
      }
    } finally {
      await session.close();
    }
    return { lang, pages, failed };
  }

  async function getCache() { return caches.open(Models.CACHE_NAME); }

  function fmtBytes(n) {
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(0) + ' KB';
    return (n / 1048576).toFixed(1) + ' MB';
  }

  async function copyText(d) {
    try {
      await navigator.clipboard.writeText(d.ocrText);
      toast('Texto copiado.');
    } catch (e) {
      toast('Não foi possível copiar. Selecione o texto em "Texto reconhecido".');
    }
  }

  async function renderOcrPanel() {
    const box = $('#ocrList');
    box.textContent = '';
    if (!('caches' in window)) {
      box.textContent = 'Este navegador não oferece armazenamento para idiomas de OCR.';
      return;
    }
    try {
      const cache = await getCache();
      for (const lang of Object.keys(Models.LANGS)) {
        const installed = await Models.isInstalled(cache, lang);
        const size = installed ? await Models.size(cache, lang) : 0;
        const row = document.createElement('div');
        row.className = 'ocr-row';
        const info = document.createElement('div');
        const title = document.createElement('strong');
        title.textContent = Models.LANGS[lang].label;
        const status = document.createElement('div');
        status.className = 'doc-meta';
        status.textContent = installed ? I18N.t('status.installed') + ' · ' + fmtBytes(size) : I18N.t('status.notInstalled');
        info.append(title, status);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = installed ? 'secondary small danger' : 'primary small';
        btn.textContent = installed ? I18N.t('btn.remove') : I18N.t('btn.install');
        btn.addEventListener('click', () => (installed ? removeLang(lang) : installLang(lang, btn, status)));
        row.append(info, btn);
        box.appendChild(row);
      }
      for (const pair of Object.keys(Translator.PAIRS)) {
        const installed = await Translator.isInstalled(cache, pair);
        const size = installed ? await Translator.size(cache, pair) : 0;
        const row = document.createElement('div');
        row.className = 'ocr-row';
        const info = document.createElement('div');
        const title = document.createElement('strong');
        title.textContent = I18N.t('ocr.translation') + ': ' + Translator.PAIRS[pair].label;
        const status = document.createElement('div');
        status.className = 'doc-meta';
        status.textContent = installed ? I18N.t('status.installed') + ' · ' + fmtBytes(size) : I18N.t('status.notInstalled');
        info.append(title, status);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = installed ? 'secondary small danger' : 'primary small';
        btn.textContent = installed ? I18N.t('btn.remove') : I18N.t('btn.install');
        btn.addEventListener('click', () => (installed ? removePair(pair) : installPair(pair, btn, status)));
        row.append(info, btn);
        box.appendChild(row);
      }
      {
        const installed = await Latex.isInstalled(cache);
        const size = installed ? await Latex.size(cache) : 0;
        const row = document.createElement('div');
        row.className = 'ocr-row';
        const info = document.createElement('div');
        const title = document.createElement('strong');
        title.textContent = I18N.t('ocr.formulas');
        const status = document.createElement('div');
        status.className = 'doc-meta';
        // sem fonte configurada, o download não tem para onde ir: o botão não promete o que não entrega
        const unavailable = !installed && !(Latex.SOURCES && Latex.SOURCES.length);
        const dlSize = Object.values(Latex.MANIFEST.sizes || {}).reduce((a, b) => a + b, 0);
        status.textContent = installed ? I18N.t('status.installed') + ' · ' + fmtBytes(size)
          : (unavailable ? I18N.t('status.unavailable') : I18N.t('status.notInstalled') + ' · ' + fmtBytes(dlSize));
        info.append(title, status);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = installed ? 'secondary small danger' : 'primary small';
        btn.textContent = installed ? I18N.t('btn.remove') : I18N.t('btn.install');
        btn.disabled = unavailable;
        btn.addEventListener('click', () => (installed ? removeFormula() : installFormula(btn, status)));
        row.append(info, btn);
        box.appendChild(row);
      }
    } catch (e) {
      box.textContent = 'Não foi possível consultar os idiomas instalados.';
    }
  }

  async function installLang(lang, btn, status) {
    if (!navigator.onLine) { toast('Conecte-se à internet para baixar o idioma.'); return; }
    btn.disabled = true;
    try {
      const cache = await getCache();
      await Models.install(cache, lang, (u) => fetch(u), (rec, total) => {
        status.textContent = I18N.t('status.downloading') + ' ' + fmtBytes(rec) + (total ? ' de ' + fmtBytes(total) : '');
      });
      toast(Models.LANGS[lang].label + ' instalado para uso offline.');
    } catch (e) {
      toast('Falha no download: ' + e.message);
    } finally {
      renderOcrPanel();
      refreshOcrControls();
    }
  }

  async function installPair(pair, btn, status) {
    if (!navigator.onLine) { toast('Conecte-se à internet para baixar a tradução.'); return; }
    btn.disabled = true;
    try {
      const cache = await getCache();
      await Translator.install(cache, pair, (u) => fetch(u), (rec) => {
        status.textContent = I18N.t('status.downloading') + ' ' + fmtBytes(rec);
      });
      toast('Tradução instalada para uso offline.');
    } catch (e) {
      toast('Falha no download da tradução: ' + e.message);
    } finally {
      renderOcrPanel();
    }
  }

  async function installFormula(btn, status) {
    if (!navigator.onLine) { toast('Conecte-se à internet para baixar o modelo.'); return; }
    const dlSize = Object.values(Latex.MANIFEST.sizes || {}).reduce((a, b) => a + b, 0);
    if (!confirm('O modelo de fórmulas tem cerca de ' + fmtBytes(dlSize) + '. Baixar agora? (recomendado em Wi-Fi)')) return;
    btn.disabled = true;
    try {
      await Latex.install(await getCache(), (u) => fetch(u), (rec) => {
        status.textContent = I18N.t('status.downloading') + ' ' + fmtBytes(rec);
      });
      toast('Modelo de fórmulas instalado.');
    } catch (e) {
      toast(e.message);
    } finally {
      renderOcrPanel();
    }
  }

  async function removeFormula() {
    if (!confirm('Remover o modelo de fórmulas do aparelho?')) return;
    try {
      await Latex.remove(await getCache());
      toast('Modelo de fórmulas removido.');
    } catch (e) {
      toast('Não foi possível remover o modelo.');
    }
    renderOcrPanel();
  }

  /** Reconhece a fórmula da área recortada (quadrilátero atual) e mostra o LaTeX. */
  async function extractFormula() {
    const cur = state.current;
    if (!cur) return;
    const btn = $('#btnFormula');
    const out = $('#formulaOut');
    $('#formulaWrap').hidden = false;
    btn.disabled = true;
    out.textContent = 'Reconhecendo fórmula…';
    try {
      const cache = await getCache();
      if (!(await Latex.isInstalled(cache))) {
        out.textContent = 'Modelo de fórmulas não instalado. Baixe em "Reconhecimento de texto (OCR)" na tela inicial.';
        return;
      }
      const crop = await warpForCurrent(cur, 1200);
      await Latex.loadEngine();
      const loaded = await Latex.load(cache);
      const runtime = await Latex.createOrtRuntime(window.ort, loaded.manifest);
      out.textContent = (await Latex.recognize(crop, loaded, runtime)) || '(nenhuma fórmula reconhecida)';
    } catch (e) {
      out.textContent = 'Não foi possível reconhecer a fórmula: ' + e.message;
    } finally {
      btn.disabled = false;
    }
  }

  async function removePair(pair) {
    if (!confirm('Remover a tradução ' + Translator.PAIRS[pair].label + ' do aparelho?')) return;
    try {
      await Translator.remove(await getCache(), pair);
      toast('Tradução removida.');
    } catch (e) {
      toast('Não foi possível remover a tradução.');
    }
    renderOcrPanel();
  }

  /** Bloco de tradução do documento: só aparece quando há texto reconhecido. */
  function translationBox(d) {
    const det = document.createElement('details');
    det.className = 'ocr-text';
    const sum = document.createElement('summary');
    sum.textContent = I18N.t('translate.title');
    const row = document.createElement('div');
    row.className = 'page-controls';
    const sel = document.createElement('select');
    sel.setAttribute('aria-label', 'Direção da tradução');
    Object.keys(Translator.PAIRS).forEach((p) => sel.appendChild(new Option(Translator.PAIRS[p].label, p)));
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'secondary small';
    btn.textContent = I18N.t('btn.translate');
    const out = document.createElement('pre');
    out.textContent = '';
    btn.addEventListener('click', () => runTranslation(d, sel.value, out, btn));
    row.append(sel, btn);
    det.append(sum, row, out);
    return det;
  }

  async function runTranslation(d, pair, out, btn) {
    btn.disabled = true;
    out.textContent = 'Traduzindo…';
    try {
      const cache = await getCache();
      if (!(await Translator.isInstalled(cache, pair))) {
        out.textContent = 'Este par ainda não está instalado. Baixe-o em "Reconhecimento de texto (OCR)" na tela inicial.';
        return;
      }
      await Translator.loadEngine();
      const pipe = await Translator.pipeline(pair);
      out.textContent = await Translator.translate(d.ocrText, pair, pipe);
    } catch (e) {
      out.textContent = 'Não foi possível traduzir: ' + e.message;
    } finally {
      btn.disabled = false;
    }
  }

  async function removeLang(lang) {
    if (!confirm('Remover o idioma ' + Models.LANGS[lang].label + ' do aparelho?')) return;
    try {
      const cache = await getCache();
      await Models.remove(cache, lang);
      toast('Idioma removido.');
    } catch (e) {
      toast('Não foi possível remover o idioma.');
    }
    renderOcrPanel();
    refreshOcrControls();
  }

  /** Ajusta o diálogo de salvamento conforme os idiomas instalados. */
  async function refreshOcrControls() {
    const toggle = $('#ocrToggle'), sel = $('#ocrLang'), hint = $('#ocrHint');
    sel.textContent = '';
    try {
      const cache = await getCache();
      for (const lang of Object.keys(Models.LANGS)) {
        if (await Models.isInstalled(cache, lang)) sel.appendChild(new Option(Models.LANGS[lang].label, lang));
      }
    } catch (e) { /* sem Cache Storage: nenhum idioma disponível */ }
    const any = sel.options.length > 0;
    toggle.disabled = !any;
    // respeita a escolha do usuário (desmarcar o OCR continua valendo ao reabrir o diálogo)
    toggle.checked = any && (ocrUserChoice === null ? true : ocrUserChoice);
    sel.disabled = !any;
    hint.textContent = any ? '' : I18N.t('save.ocrHint');
  }

  function discardSession() {
    if (!state.session.length) return;
    if (!confirm('Descartar as ' + state.session.length + ' página(s) desta digitalização?')) return;
    clearThumbs();
    state.session = [];
    clearDraft();
    toast('Digitalização descartada.');
    show('home');
    renderLibrary();
  }

  /* ---------- Ligações de eventos ---------- */
  function wire() {
    $('#btnNew').addEventListener('click', () => startCamera());
    $('#btnCapture').addEventListener('click', captureFrame);
    $('#cameraSelect').addEventListener('change', (e) => { stopCamera(); startCamera(e.target.value); });
    document.querySelectorAll('#camFilters .chip').forEach((b) => {
      b.addEventListener('click', () => {
        state.defaults.filter = b.dataset.filter;
        showCamFilter();
      });
    });
    $('#zoomRange').addEventListener('input', (e) => applyCamera({ zoom: +e.target.value }));
    setupTapFocus();
    $('#btnCancelCamera').addEventListener('click', () => {
      stopCamera();
      showTrayOrHome();
    });

    document.querySelectorAll('#filterGroup .chip').forEach((b) => {
      b.addEventListener('click', () => {
        if (!state.current) return;
        state.current.filter = b.dataset.filter;
        setFilterUI(state.current.filter, state.current.shadows);
        $('#previewWrap').hidden = true;
      });
    });
    $('#shadowToggle').addEventListener('change', (e) => {
      if (!state.current) return;
      state.current.shadows = e.target.checked;
      $('#previewWrap').hidden = true;
    });
    $('#restoreToggle').addEventListener('change', (e) => {
      if (!state.current) return;
      state.current.restore = e.target.checked;
      $('#previewWrap').hidden = true;
    });
    $('#bookToggle').addEventListener('change', (e) => {
      if (!state.current) return;
      state.current.book = e.target.checked;
      $('#previewWrap').hidden = true;
    });
    $('#btnPreview').addEventListener('click', previewReview);
    $('#btnFormula').addEventListener('click', extractFormula);
    $('#btnFormulaCopy').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText($('#formulaOut').textContent); toast('LaTeX copiado.'); }
      catch (e) { toast('Não foi possível copiar. Selecione o texto.'); }
    });
    $('#btnConfirmCrop').addEventListener('click', confirmPage);
    $('#btnSelectMode').addEventListener('click', () => setSelectMode(!state.selectMode));
    $('#btnBulkCancel').addEventListener('click', () => setSelectMode(false));
    $('#btnBulkOrganize').addEventListener('click', bulkOrganize);
    $('#btnBulkTrash').addEventListener('click', bulkTrash);
    $('#btnBulkMerge').addEventListener('click', bulkMerge);
    $('#btnBulkProsp').addEventListener('click', bulkProsperity);
    $('#btnBulkCsv').addEventListener('click', async () => exportCsv(await Promise.all([...state.selected].map(getDoc))));
    $('#btnExportCsv').addEventListener('click', async () => exportCsv(await listDocs()));
    $('#btnRedetect').addEventListener('click', () => {
      if (state.current) { state.current.touched = false; findQuad(state.current); }
    });
    $('#btnCancelReview').addEventListener('click', cancelReview);

    $('#btnAddPage').addEventListener('click', () => startCamera());
    $('#btnGenerate').addEventListener('click', openSaveDialog);
    $('#btnDiscard').addEventListener('click', discardSession);
    $('#annotCancel').addEventListener('click', () => closeAnnotate(false));
    $('#annotDone').addEventListener('click', () => closeAnnotate(true));
    $('#annotUndo').addEventListener('click', () => { if (annot) { annot.strokes.pop(); drawAnnot(); } });
    $('#annotClear').addEventListener('click', () => { if (annot) { annot.strokes = []; drawAnnot(); } });
    $('#annotSaveSig').addEventListener('click', () => {
      if (!annot) return;
      const sig = Core.signatureFromStrokes(annot.strokes);
      if (!sig) { toast(I18N.t('annot.sigEmpty')); return; }
      localStorage.setItem('azure-scanner.signature', JSON.stringify(sig));
      annot.strokes = [];
      drawAnnot();
      toast(I18N.t('annot.sigSaved'));
    });
    $('#annotStamp').addEventListener('click', () => {
      if (!annot) return;
      const stamp = Core.makeStamp($('#annotStampText').value, $('#annotColor').value, 0.5, 0.5);
      if (!stamp) { toast(I18N.t('annot.stampEmpty')); return; }
      annot.strokes.push(stamp);
      $('#annotStampText').value = '';
      drawAnnot();
    });
    $('#annotInsertSig').addEventListener('click', () => {
      if (!annot) return;
      const sig = getSignature();
      if (!sig) { toast(I18N.t('annot.noSig')); return; }
      // canto inferior direito: 30% da largura da página, com margem
      const targetW = 0.3;
      const x0 = 0.95 - targetW, y0 = 0.9 - sig.bh * (targetW / sig.bw);
      annot.strokes.push(Core.makeSignatureItem(sig, Math.max(0.02, x0), Math.max(0.02, y0), targetW));
      drawAnnot();
    });
    const cvA = $('#annotCanvas');
    cvA.addEventListener('pointerdown', (e) => {
      if (!annot) return;
      e.preventDefault();
      cvA.setPointerCapture(e.pointerId);
      const p = annotPoint(e);
      // toque sobre carimbo ou assinatura: arrasta o item; senão, começa um traço
      const hit = Core.hitItem(annot.strokes, p[0], p[1]);
      if (hit >= 0) {
        annot.drag = { idx: hit, last: p };
        return;
      }
      annot.current = { color: $('#annotColor').value, width: ANNOT_WIDTH, points: [p] };
      annot.strokes.push(annot.current);
      drawAnnot();
    });
    cvA.addEventListener('pointermove', (e) => {
      if (!annot) return;
      if (annot.drag) {
        const p = annotPoint(e);
        const d = annot.drag;
        annot.strokes[d.idx] = Core.translateItem(annot.strokes[d.idx], p[0] - d.last[0], p[1] - d.last[1]);
        d.last = p;
        drawAnnot();
        return;
      }
      if (!annot.current) return;
      annot.current.points.push(annotPoint(e));
      drawAnnot();
    });
    const endA = () => { if (annot) { annot.current = null; annot.drag = null; } };
    cvA.addEventListener('pointerup', endA);
    cvA.addEventListener('pointercancel', endA);
    $('#protectToggle').addEventListener('change', (e) => {
      $('#pdfPassword').disabled = !e.target.checked;
      if (e.target.checked) $('#pdfPassword').focus();
    });
    $('#btnSaveConfirm').addEventListener('click', savePdf);
    $('#btnSaveCancel').addEventListener('click', closeSaveDialog);
    $('#scanProfile').addEventListener('change', (e) => { localStorage.setItem('azure-scanner.lastProfile', e.target.value); applyScanProfile(e.target.value); });
    $('#btnNewProfile').addEventListener('click', () => openProfileDialog(null));
    $('#pfSave').addEventListener('click', saveProfileForm);
    $('#pfDelete').addEventListener('click', deleteProfileForm);
    $('#pfCancel').addEventListener('click', () => { $('#profileDialog').hidden = true; });
    $('#pfTemplate').addEventListener('input', updateProfilePreview);
    $('#pfSeq').addEventListener('input', updateProfilePreview);

    $('#importInput').addEventListener('change', (e) => {
      const files = Array.from(e.target.files || []).filter((f) => f.type.startsWith('image/'));
      e.target.value = '';
      if (!files.length) { toast('Selecione uma imagem.'); return; }
      state.importQueue.push(...files);
      processImportQueue();
    });

    $('#ocrToggle').addEventListener('change', (e) => { ocrUserChoice = e.target.checked; $('#ocrLang').disabled = !e.target.checked; });
    $('#btnSettings').addEventListener('click', openSettings);
    $('#btnSettingsBack').addEventListener('click', () => { show('home'); renderLibrary(); });
    $('#btnPlates').addEventListener('click', openPlates);
    $('#btnPlatesBack').addEventListener('click', closePlates);
    $('#plateCamInput').addEventListener('change', (e) => readPlateFile(e.target.files && e.target.files[0]));
    $('#plateGalInput').addEventListener('change', (e) => readPlateFile(e.target.files && e.target.files[0]));
    $('#plateForm').addEventListener('submit', savePlateForm);
    $('#vpPlate').addEventListener('input', updatePlateHint);
    $('#vpPlate').addEventListener('blur', () => { const c = Plate.clean($('#vpPlate').value); if (Plate.kind(c)) $('#vpPlate').value = Plate.format(c); });
    $('#btnPlateCopy').addEventListener('click', () => copyPlate(false));
    $('#btnPlateSinesp').addEventListener('click', openSinesp);
    $('#btnPlateClear').addEventListener('click', () => clearPlateForm());
    $('#btnPlateDelete').addEventListener('click', deletePlate);
    $('#plateSearch').addEventListener('input', renderPlateList);
    $('#btnPlatesCsv').addEventListener('click', exportPlatesCsv);
    $('#btnPlateLive').addEventListener('click', startPlateLive);
    $('#btnPlateLiveBack').addEventListener('click', () => stopPlateLive(true));
    $('#btnPlateLiveUse').addEventListener('click', usePlateLive);
    $('#btnPlateLiveMore').addEventListener('click', morePlateLive);
    $('#btnPlateTorch').addEventListener('click', togglePlateTorch);
    $('#btnPlateBeep').addEventListener('click', () => {
      const on = !plateBeepOn();
      localStorage.setItem(PLATE_BEEP_KEY, on ? 'on' : 'off');
      $('#btnPlateBeep').setAttribute('aria-pressed', String(on));
    });
    $('#plateLiveStage').addEventListener('click', (e) => { if (!e.target.closest('button')) resumePlateLive(); });
    document.addEventListener('visibilitychange', () => {
      // app em segundo plano: desliga a câmera (bateria e privacidade); um toque ao voltar religa
      if (document.hidden && plv.on) { pausePlateLive('plates.livePausedHidden'); stopPlateStream(); }
    });
    $('#plateSinespToggle').addEventListener('change', (e) => {
      localStorage.setItem(PLATE_SINESP_KEY, e.target.checked ? 'on' : 'off');
      $('#btnPlateSinesp').hidden = !e.target.checked;
    });
    $('#langSelect').addEventListener('change', (e) => applyLanguage(e.target.value));
    $('#btnRemoveAll').addEventListener('click', removeAllModels);
    $('#btnInstall').addEventListener('click', installApp);
    $('#btnInstallHome').addEventListener('click', installApp);
    $('#btnInstallClose').addEventListener('click', () => {
      // "agora não": volta a oferecer em 14 dias
      try { localStorage.setItem(INSTALL_SNOOZE, String(Date.now() + 14 * 864e5)); } catch (e) {}
      refreshInstallCard();
    });
    $('#autoCaptureToggle').addEventListener('change', (e) => localStorage.setItem('azure-scanner.autoCapture', e.target.checked ? 'on' : 'off'));
    $('#btnPickFolder').addEventListener('click', () => { pickSyncFolder(); });
    $('#btnForgetFolder').addEventListener('click', () => { forgetSyncFolder(); });
    $('#autoFolderToggle').addEventListener('change', async (e) => {
      if (e.target.checked && !syncFolder && !(await pickSyncFolder())) { e.target.checked = false; return; }
      if (e.target.checked) localStorage.setItem('azure-scanner.autoFolder', 'on'); else localStorage.removeItem('azure-scanner.autoFolder');
    });
    $('#readCodesToggle').addEventListener('change', (e) => localStorage.setItem('azure-scanner.readCodes', e.target.checked ? 'on' : 'off'));
    $('#qualityAlertToggle').addEventListener('change', (e) => localStorage.setItem('azure-scanner.qualityAlert', e.target.checked ? 'on' : 'off'));
    $('#autoRotateToggle').addEventListener('change', (e) => localStorage.setItem('azure-scanner.autoRotate', e.target.checked ? 'on' : 'off'));
    $('#sharpenSelect').addEventListener('change', (e) => localStorage.setItem('azure-scanner.sharpen', e.target.value));
    $('#shutterToggle').addEventListener('change', (e) => localStorage.setItem('azure-scanner.shutterSound', e.target.checked ? 'on' : 'off'));
    $('#btnViewerClose').addEventListener('click', closeViewer);
    $('#btnViewerShare').addEventListener('click', () => { if (viewerDoc) shareDocument(viewerDoc); });
    $('#btnViewerOpenExt').addEventListener('click', () => { if (viewerDoc) downloadDocument(viewerDoc); });
    $('#btnTourNext').addEventListener('click', tourNext);
    $('#btnTourPrev').addEventListener('click', tourPrev);
    $('#btnUndo').addEventListener('click', undoPage);
    $('#btnRotateL').addEventListener('click', () => rotateCurrent(-1));
    $('#btnRotateR').addEventListener('click', () => rotateCurrent(1));
    $('#skinToggle').addEventListener('change', (e) => localStorage.setItem('azure-scanner.removeSkin', e.target.checked ? 'on' : 'off'));
    $('#watermarkInput').addEventListener('change', (e) => localStorage.setItem('azure-scanner.watermark', cleanText(e.target.value, 40)));
    $('#livePreviewToggle').addEventListener('change', (e) => localStorage.setItem('azure-scanner.livePreview', e.target.checked ? 'on' : 'off'));
    $('#brightRange').addEventListener('input', (e) => { if (state.current) { state.current.tone.b = +e.target.value; $('#previewWrap').hidden = true; } });
    $('#contrastRange').addEventListener('input', (e) => { if (state.current) { state.current.tone.c = +e.target.value; $('#previewWrap').hidden = true; } });
    $('#btnExport').addEventListener('click', exportData);
    $('#btnRestore').addEventListener('click', () => $('#fileRestore').click());
    $('#fileRestore').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; restoreBackup(f); });
    $('#btnWipe').addEventListener('click', wipeAll);
    $('#termsCheck').addEventListener('change', (e) => { $('#btnTermsOk').disabled = !e.target.checked; });
    $('#btnTermsOk').addEventListener('click', acceptTerms);
    setupBackGesture();
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { stopCamera(); }
    });
    $('#searchInput').addEventListener('input', () => renderLibrary());
    $('#folderSelect').addEventListener('change', () => renderLibrary());

    window.addEventListener('resize', () => { if (state.current) drawReview(); });
    setupReviewPointer();
  }

  function registerSW() {
    // Na versão HTML única (arquivo local) não há service worker.
    if ('serviceWorker' in navigator && !window.AZURE_BUNDLE) {
      navigator.serviceWorker.register('sw.js').catch(() => toast('Modo offline indisponível neste navegador.'));
    }
  }

  /** 'granted' | 'denied' | 'unsupported' | 'unknown' */
  let persistState = 'unknown';
  async function requestPersistence() {
    try {
      if (!(navigator.storage && navigator.storage.persist)) { persistState = 'unsupported'; return; }
      let ok = navigator.storage.persisted ? await navigator.storage.persisted() : false;
      if (!ok) ok = await navigator.storage.persist();
      persistState = ok ? 'granted' : 'denied';
    } catch (e) { persistState = 'unknown'; }
  }

  /** Espaço livre estimado e veredito para gravar `docs`. */
  async function checkSpaceFor(docs) {
    let est = null;
    try { if (navigator.storage && navigator.storage.estimate) est = await navigator.storage.estimate(); } catch (e) { /* sem estimativa */ }
    return Core.storageCheck(Core.estimateDocBytes(docs), est);
  }

  /** Avisa uma única vez que o navegador pode apagar os dados se faltar espaço no aparelho. */
  function maybeWarnNotPersistent() {
    if (persistState !== 'denied' || localStorage.getItem('azure-scanner.persistWarned') === '1') return;
    localStorage.setItem('azure-scanner.persistWarned', '1');
    setTimeout(() => alert(I18N.t('space.notPersistent')), 600);
  }

  /* ---------- Preferências de qualidade ---------- */
  function autoCaptureOn() { return localStorage.getItem('azure-scanner.autoCapture') !== 'off'; }
  function readCodesOn() { return localStorage.getItem('azure-scanner.readCodes') !== 'off'; }
  function qualityAlertOn() { return localStorage.getItem('azure-scanner.qualityAlert') !== 'off'; }
  function autoRotateOn() { return localStorage.getItem('azure-scanner.autoRotate') !== 'off'; }
  function sharpenAmount() {
    const level = localStorage.getItem('azure-scanner.sharpen') || 'media';
    return { leve: 0.35, media: 0.6, forte: 1.0 }[level] || 0.6;
  }

  function loadQualitySettings() {
    $('#autoCaptureToggle').checked = autoCaptureOn();
    $('#readCodesToggle').checked = readCodesOn();
    $('#qualityAlertToggle').checked = qualityAlertOn();
    $('#autoRotateToggle').checked = autoRotateOn();
    $('#sharpenSelect').value = localStorage.getItem('azure-scanner.sharpen') || 'media';
    $('#shutterToggle').checked = localStorage.getItem('azure-scanner.shutterSound') === 'on';
    $('#livePreviewToggle').checked = livePreviewOn();
    $('#watermarkInput').value = getWatermark();
    $('#skinToggle').checked = removeSkinOn();
  }

  /* ---------- Versão, atualização, instalação e diagnóstico ---------- */
  function renderChangelog() {
    const box = $('#changelog');
    box.textContent = '';
    APP_INFO.changelog.slice(0, 5).forEach((entry) => {
      const h = document.createElement('h4');
      h.textContent = entry.version;
      const ul = document.createElement('ul');
      entry.items.forEach((t) => { const li = document.createElement('li'); li.textContent = t; ul.appendChild(li); });
      box.append(h, ul);
    });
  }

  function renderCapabilities() {
    const list = $('#capsList');
    list.textContent = '';
    const yes = (b) => I18N.t(b ? 'common.yes' : 'common.no');
    const rows = [
      [I18N.t('caps.camera'), !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)],
      [I18N.t('caps.imageCapture'), typeof ImageCapture !== 'undefined'],
      [I18N.t('caps.offline'), 'caches' in window],
      [I18N.t('caps.biometric'), !!(window.PublicKeyCredential && navigator.credentials)],
      [I18N.t('caps.install'), 'serviceWorker' in navigator]
    ];
    rows.forEach(([name, ok]) => {
      const li = document.createElement('li');
      li.textContent = name + ': ' + yes(ok);
      list.appendChild(li);
    });
  }

  let deferredInstall = null;
  const INSTALL_SNOOZE = 'azure-scanner.installSnoozeUntil';
  const isStandalone = () =>
    (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  // iPhone/iPad (inclui iPad que se apresenta como Mac): não há aviso automático, só o menu Compartilhar
  const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const installSnoozed = () => { try { return Date.now() < Number(localStorage.getItem(INSTALL_SNOOZE) || 0); } catch (e) { return false; } };

  /** Cartão de instalação na tela inicial: só quando dá para instalar e o app ainda não está instalado. */
  function refreshInstallCard() {
    const card = $('#installCard');
    if (!card) return;
    const canPrompt = !!deferredInstall;
    const show = !isStandalone() && !installSnoozed() && (canPrompt || isIos());
    card.hidden = !show;
    $('#btnInstallHome').textContent = I18N.t(canPrompt ? 'install.btn' : 'install.how');
    if (!show) $('#installIos').hidden = true;
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstall = e;
    $('#btnInstall').hidden = false;
    refreshInstallCard();
  });
  window.addEventListener('appinstalled', () => {
    deferredInstall = null;
    $('#btnInstall').hidden = true;
    refreshInstallCard();
    toast(I18N.t('settings.installDone'));
  });

  async function installApp() {
    if (!deferredInstall) {
      if (isIos()) $('#installIos').hidden = !$('#installIos').hidden;
      return;
    }
    const ev = deferredInstall;
    deferredInstall = null; // o aviso do navegador só pode ser usado uma vez
    ev.prompt();
    const choice = await ev.userChoice.catch(() => null);
    if (choice && choice.outcome === 'accepted') toast(I18N.t('settings.installDone'));
    $('#btnInstall').hidden = true;
    refreshInstallCard();
  }

  function showUpdate(version) {
    $('#updateText').textContent = I18N.t('update.available', { v: version });
    $('#updateBanner').hidden = false;
  }

  function setupUpdates() {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data && e.data.type === 'version' && e.data.version !== APP_INFO.version) showUpdate(e.data.version);
    });
    $('#btnReload').addEventListener('click', () => location.reload());
  }

  /* ---------- Lupa, desfazer, gesto de voltar ---------- */
  function drawMagnifier(ix, iy, clientX, clientY) {
    const cur = state.current;
    if (!cur) return;
    const mc = $('#magCanvas'), ctx = mc.getContext('2d');
    const S = 60;
    ctx.clearRect(0, 0, mc.width, mc.height);
    ctx.drawImage(cur.bitmap, ix - S / 2, iy - S / 2, S, S, 0, 0, mc.width, mc.height);
    ctx.strokeStyle = '#3d8bff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(mc.width / 2 - 14, mc.height / 2); ctx.lineTo(mc.width / 2 + 14, mc.height / 2);
    ctx.moveTo(mc.width / 2, mc.height / 2 - 14); ctx.lineTo(mc.width / 2, mc.height / 2 + 14);
    ctx.stroke();
    const m = $('#magnifier');
    m.style.left = (clientX - 60) + 'px';
    m.style.top = (clientY - 170) + 'px';
    m.hidden = false;
  }

  /** Gira a foto em revisão 90 graus; os cantos da folha acompanham a imagem. */
  async function rotateCurrent(dir) {
    const cur = state.current;
    if (!cur) return;
    // contornos e candidatos são calculados, mas só gravados depois que a imagem girou com sucesso
    const w0 = cur.img.w, h0 = cur.img.h;
    const newQuad = Core.rotateQuad(cur.quad, w0, h0, dir);
    const newCandidates = cur.candidates && cur.candidates.length
      ? cur.candidates.map((q) => Core.rotateQuad(q, w0, h0, dir))
      : cur.candidates;
    const commitQuad = () => { cur.quad = newQuad; cur.candidates = newCandidates; };
    if (cur.img.cacheId) {
      let d;
      try {
        await cur.img.ready;
        d = await Heavy.cacheRun('rotate90', cur.img.cacheId, [dir], { replace: true });
      } catch (e) {
        toast('Não foi possível girar a página.');
        return;
      }
      commitQuad();
      const oldC = cur.img.canvas;
      const rc = document.createElement('canvas');
      rc.width = d.w;
      rc.height = d.h;
      const rx = rc.getContext('2d');
      if (dir > 0) { rx.translate(d.w, 0); rx.rotate(Math.PI / 2); }
      else { rx.translate(0, d.h); rx.rotate(-Math.PI / 2); }
      rx.drawImage(oldC, 0, 0);
      const ni = lazyImage(rc, d.w, d.h);
      ni.cacheId = cur.img.cacheId;
      ni.ready = Promise.resolve();
      cur.img = ni;
      cur.bitmap = rc;
    } else {
      const r = Core.rotate90(cur.img.data, cur.img.w, cur.img.h, dir);
      commitQuad();
      cur.img = { data: r.data, w: r.w, h: r.h };
      cur.bitmap = canvasFromRGBA(cur.img);
    }
    $('#previewWrap').hidden = true;
    drawReview();
  }

  function undoPage() {
    if (!state.session.length) return;
    const [p] = state.session.splice(state.session.length - 1, 1);
    if (p && p.thumbUrl) URL.revokeObjectURL(p.thumbUrl);
    renderTray();
    toast('Última página removida.');
  }

  function goBack() {
    if (!$('#review').hidden) { cancelReview(); return; }
    if (!$('#camera').hidden) { stopCamera(); showTrayOrHome(); return; }
    if (!$('#settings').hidden) { show('home'); renderLibrary(); }
  }

  let edgeStart = null;
  function setupBackGesture() {
    document.addEventListener('pointerdown', (e) => {
      edgeStart = e.clientX < 24 ? { x: e.clientX, y: e.clientY, id: e.pointerId } : null;
    });
    document.addEventListener('pointerup', (e) => {
      if (!edgeStart || e.pointerId !== edgeStart.id) return;
      const dx = e.clientX - edgeStart.x, dy = Math.abs(e.clientY - edgeStart.y);
      edgeStart = null;
      if (dx > 90 && dy < 60) goBack();
    });
  }

  /* ---------- Miniaturas, lixeira, termo, exportar e apagar ---------- */
  function removeSkinOn() { return localStorage.getItem('azure-scanner.removeSkin') === 'on'; }

  async function renderTrash() {
    const list = $('#trashList');
    list.textContent = '';
    const docs = (await listDocs()).filter((d) => d.deletedAt).sort((a, b) => b.deletedAt - a.deletedAt);
    if (!docs.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = I18N.t('trash.empty');
      list.appendChild(li);
      return;
    }
    docs.forEach((d) => {
      const li = document.createElement('li');
      const nm = document.createElement('div');
      nm.className = 'doc-name';
      nm.textContent = d.name || 'Documento';
      const meta = document.createElement('div');
      meta.className = 'doc-meta';
      const left = Math.max(0, 30 - Math.floor((Date.now() - d.deletedAt) / 86400000));
      meta.textContent = 'Restam ' + left + (left === 1 ? ' dia' : ' dias');
      const acts = document.createElement('div');
      acts.className = 'doc-actions';
      acts.appendChild(actionButton(I18N.t('btn.restore'), 'secondary', async () => {
        const cur = await getDoc(d.id);
        if (cur) { delete cur.deletedAt; await saveDoc(cur); }
        toast(I18N.t('settings.restored'));
        renderTrash();
      }));
      acts.appendChild(actionButton(I18N.t('btn.purge'), 'secondary danger', async () => {
        if (!confirm('Excluir este documento definitivamente?')) return;
        await deleteDoc(d.id);
        toast(I18N.t('settings.purged'));
        renderTrash();
      }));
      li.append(nm, meta, acts);
      list.appendChild(li);
    });
  }

  /** Remove, ao abrir o app, qualquer documento de identidade e a configuração do cofre gravados em versões anteriores. */
  async function purgeSensitiveRecords() {
    const docs = await listDocs();
    for (const d of docs) if (d.kind === 'identity') await deleteDoc(d.id);
    const db = await openDB();
    await new Promise((res, rej) => {
      const t = db.transaction('config', 'readwrite');
      t.objectStore('config').delete('identity');
      t.oncomplete = () => { db.close(); res(); };
      t.onerror = () => { db.close(); rej(t.error); };
    });
  }

  async function purgeExpiredTrash() {
    const docs = await listDocs();
    for (const id of Core.expiredTrashIds(docs, Date.now(), 30)) await deleteDoc(id);
  }

  function termsAccepted() {
    try {
      const t = JSON.parse(localStorage.getItem('azure-scanner.terms') || 'null');
      return !!(t && t.version === '1');
    } catch (e) { return false; }
  }
  function openTerms() {
    $('#termsCheck').checked = false;
    $('#btnTermsOk').disabled = true;
    $('#termsDialog').hidden = false;
  }
  function acceptTerms() {
    localStorage.setItem('azure-scanner.terms', JSON.stringify({ version: '1', at: new Date().toISOString() }));
    $('#termsDialog').hidden = true;
    if (localStorage.getItem('azure-scanner.tourSeen') !== '1') setTimeout(openTour, 300);
  }

  /** Pede a senha do backup. mode 'export': retorna string (senha), '' (sem senha) ou null (cancelou). mode 'restore': string ou null. */
  function askBackupPassword(mode, errorText) {
    return new Promise((resolve) => {
      const dlg = $('#backupDialog');
      const exp = mode === 'export';
      $('#bkHint').textContent = I18N.t(exp ? 'backup.hintExport' : 'backup.hintRestore');
      $('#bkPass').value = '';
      $('#bkPass2').value = '';
      $('#bkPass2Wrap').hidden = !exp;
      $('#bkNoPass').hidden = !exp;
      $('#bkError').textContent = errorText || '';
      dlg.hidden = false;
      $('#bkPass').focus();
      const done = (v) => { dlg.hidden = true; $('#bkPass').value = ''; $('#bkPass2').value = ''; off(); resolve(v); };
      const onOk = () => {
        const p = $('#bkPass').value;
        if (p.length < Backup.MIN_PASSWORD && exp) { $('#bkError').textContent = I18N.t('backup.pwShort'); return; }
        if (!p) { $('#bkError').textContent = I18N.t('backup.pwShort'); return; }
        if (exp && p !== $('#bkPass2').value) { $('#bkError').textContent = I18N.t('backup.pwMismatch'); return; }
        done(p);
      };
      const onNo = () => done('');
      const onCancel = () => done(null);
      const off = () => { $('#bkOk').removeEventListener('click', onOk); $('#bkNoPass').removeEventListener('click', onNo); $('#bkCancel').removeEventListener('click', onCancel); };
      $('#bkOk').addEventListener('click', onOk);
      $('#bkNoPass').addEventListener('click', onNo);
      $('#bkCancel').addEventListener('click', onCancel);
    });
  }

  async function exportData() {
    const docs = (await listDocs()).filter((d) => !d.deletedAt);
    const plates = await loadPlates();
    if (!docs.length && !plates.length) { toast(I18N.t('settings.noData')); return; }
    const password = await askBackupPassword('export');
    if (password === null) return;
    toast(I18N.t('backup.working'));
    try {
      const built = await Backup.build(docs, { appVersion: (self.AZURE_SCANNER_VERSION || {}).version || '', encrypted: !!password, plates });
      let bytes = Core.buildZip(built.files), name = 'azure-scanner-dados.zip', type = 'application/zip';
      if (password) {
        toast(I18N.t('backup.encrypting'));
        bytes = await Backup.encrypt(bytes, password);
        name = 'azure-scanner-backup.azb';
        type = 'application/octet-stream';
      } else if (docs.some((d) => d.pdf && d.pdf.size)) {
        // avisa quando há documentos com senha: nesse backup só o PDF cifrado sai
        const prot = await Promise.all(docs.map(async (d) => d.pdf && Backup.isEncryptedPdf(new Uint8Array(await d.pdf.arrayBuffer()))));
        if (prot.some(Boolean)) alert(I18N.t('backup.protectedNotice', { n: prot.filter(Boolean).length }));
      }
      const url = URL.createObjectURL(new Blob([bytes], { type }));
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      await setConfig('lastBackupAt', new Date().toISOString());
      toast(I18N.t('settings.exported'));
    } catch (e) { alert(I18N.t('backup.fail', { msg: e.message || String(e) })); }
  }

  async function getConfig(key) {
    try {
      const db = await openDB();
      const v = await new Promise((res, rej) => { const r = db.transaction('config').objectStore('config').get(key); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      db.close();
      return v ? v.value : null;
    } catch (e) { return null; }
  }
  async function setConfig(key, value) {
    try {
      const db = await openDB();
      await new Promise((res, rej) => { const t = db.transaction('config', 'readwrite'); t.objectStore('config').put({ key, value }); t.oncomplete = res; t.onerror = () => rej(t.error); });
      db.close();
    } catch (e) { /* lembrete é opcional */ }
  }

  async function restoreBackup(file) {
    if (!file) return;
    try {
      toast(I18N.t('backup.verifying'));
      const bytes = new Uint8Array(await file.arrayBuffer());
      const existing = (await listDocs()).map((d) => d.id);
      let plan;
      let pw = '', errText = '';
      for (;;) {
        try { plan = await Backup.plan(bytes, existing, pw); break; } catch (e) {
          if (!e.needsPassword && !/Senha incorreta/.test(e.message)) throw e;
          pw = await askBackupPassword('restore', e.needsPassword ? '' : e.message);
          if (pw === null) return;
          toast(I18N.t('backup.verifying'));
        }
      }
      // placas de veículos do backup: entram só as que ainda não estão no aparelho (mesmo id nunca é sobrescrito)
      const platesNow = await loadPlates();
      const platesMerge = Plate.mergeRecords(platesNow, plan.plates || []);
      if (!plan.docs.length) {
        if (platesMerge.added && confirm(I18N.t('plates.restoreConfirm', { n: platesMerge.added }))) {
          await storePlates(platesMerge.records);
          toast(I18N.t('plates.restored', { n: platesMerge.added }));
          return;
        }
        alert(I18N.t('backup.nothing', { existing: plan.existing, skipped: plan.skipped.length }));
        return;
      }
      let msg = I18N.t('backup.confirm', { n: plan.docs.length, existing: plan.existing, skipped: plan.skipped.length });
      if (platesMerge.added) msg += '\n\n' + I18N.t('plates.restoreAlso', { n: platesMerge.added });
      if (plan.legacy) msg += '\n\n' + I18N.t('backup.legacy');
      if (plan.skipped.length) msg += '\n\n' + plan.skipped.slice(0, 5).map((x) => '• ' + x.name + ': ' + x.reason).join('\n');
      if (!confirm(msg)) return;
      const db = await openDB();
      await new Promise((res, rej) => {
        const t = db.transaction('docs', 'readwrite');
        const st = t.objectStore('docs');
        for (const d of plan.docs) st.add(d); // add (não put): nunca sobrescreve
        t.oncomplete = res;
        t.onerror = () => rej(t.error);
        t.onabort = () => rej(t.error);
      });
      db.close();
      if (platesMerge.added) await storePlates(platesMerge.records);
      toast(I18N.t('backup.done', { n: plan.docs.length }));
      if (typeof renderLibrary === 'function') renderLibrary();
    } catch (e) {
      alert(I18N.t('backup.fail', { msg: e.message || String(e) }));
    }
  }

  async function maybeRemindBackup() {
    const docs = (await listDocs()).filter((d) => !d.deletedAt);
    const now = Date.now();
    if (!Backup.shouldRemind({ docCount: docs.length, now, lastBackupAt: await getConfig('lastBackupAt'),
      lastRemindAt: await getConfig('lastRemindAt'), oldestDocAt: docs.reduce((m, d) => Math.min(m, d.createdAt), now) })) return;
    await setConfig('lastRemindAt', new Date(now).toISOString());
    toast(I18N.t('backup.remind'));
  }

  async function wipeAll() {
    if (!confirm(I18N.t('settings.wipeConfirm'))) return;
    const db = await openDB();
    await new Promise((res, rej) => {
      const t = db.transaction(['docs', 'config'], 'readwrite');
      t.objectStore('docs').clear();
      t.objectStore('config').clear();
      t.oncomplete = () => { db.close(); res(); };
      t.onerror = () => { db.close(); rej(t.error); };
    });
    Object.keys(localStorage).filter((k) => k.startsWith('azure-scanner.')).forEach((k) => localStorage.removeItem(k));
    state.session = [];
    clearThumbs();
    toast(I18N.t('settings.wiped'));
    show('home');
    renderLibrary();
  }

  /* ---------- Placas de veículos (leitura no aparelho) ---------- */
  const PLATES_CFG = 'plates';
  const PLATE_SINESP_KEY = 'azure-scanner.plateSinesp';
  const PLATE_MAX_SIDE = 2400; // foto reduzida para a leitura; a placa é recortada desta versão
  let plateRt = null, plateRtLoading = null, plateEditingId = null, plateLast = null, plateBusy = false;

  async function loadPlates() {
    const v = await getConfig(PLATES_CFG);
    return Array.isArray(v) ? v : [];
  }
  /** Grava a lista de placas. Diferente de setConfig, avisa se o navegador recusar (são dados digitados pela pessoa). */
  async function storePlates(list) {
    const db = await openDB();
    try {
      await new Promise((res, rej) => {
        const t = db.transaction('config', 'readwrite');
        t.objectStore('config').put({ key: PLATES_CFG, value: list });
        t.oncomplete = res; t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('Transação abortada'));
      });
    } finally { db.close(); }
  }
  const plateSinespOn = () => localStorage.getItem(PLATE_SINESP_KEY) === 'on';

  async function openPlates() {
    show('plates');
    $('#plateSinespToggle').checked = plateSinespOn();
    $('#btnPlateSinesp').hidden = !plateSinespOn();
    updatePlateHint();
    renderPlateList();
  }

  async function closePlates() {
    stopPlateLive(false);
    show('home');
    renderLibrary();
    // libera a memória dos modelos (cerca de 60 MB no navegador); a próxima leitura carrega de novo
    if (plateRt) { const rt = plateRt; plateRt = null; await rt.release(); }
  }

  async function getPlateRuntime() {
    if (plateRt) return plateRt;
    if (!plateRtLoading) {
      plateRtLoading = (async () => {
        const ort = await Latex.loadEngine(); // mesmo ONNX Runtime já publicado com o app
        const load = async (f) => {
          const r = await fetch(f);
          if (!r.ok) throw new Error(I18N.t('plates.noModel'));
          return r.arrayBuffer();
        };
        return Plate.createRuntime(ort, load);
      })();
    }
    try { plateRt = await plateRtLoading; return plateRt; } finally { plateRtLoading = null; }
  }

  /** Abre a foto respeitando a orientação do celular e reduz para no máximo PLATE_MAX_SIDE. */
  async function plateImageFrom(file) {
    let bmp;
    try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch (e) { bmp = await createImageBitmap(file); }
    const sc = Math.min(1, PLATE_MAX_SIDE / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * sc)), h = Math.max(1, Math.round(bmp.height * sc));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.imageSmoothingQuality = 'high';
    g.drawImage(bmp, 0, 0, w, h);
    if (bmp.close) bmp.close();
    const id = g.getImageData(0, 0, w, h);
    return { canvas: c, img: { data: id.data, width: w, height: h } };
  }

  async function readPlateFile(file) {
    if (!file || plateBusy) return;
    if (!/^image\//.test(file.type || 'image/')) { toast(I18N.t('plates.notImage')); return; }
    plateBusy = true;
    const status = $('#plateStatus');
    try {
      status.textContent = I18N.t('plates.loading');
      const rt = await getPlateRuntime();
      status.textContent = I18N.t('plates.reading');
      const { canvas, img } = await plateImageFrom(file);
      await new Promise((r) => setTimeout(r, 30)); // deixa a tela mostrar o aviso antes do cálculo
      const found = await Ocr.withTimeout(Plate.read(rt, img), 90000, I18N.t('plates.timeout'));
      if (!found.length) {
        status.textContent = I18N.t('plates.none');
        $('#plateResult').hidden = true;
        plateLast = null;
        return;
      }
      status.textContent = '';
      showPlateResult(canvas, found);
    } catch (e) {
      status.textContent = I18N.t('plates.fail', { msg: (e && e.message) || String(e) });
    } finally {
      plateBusy = false;
      $('#plateCamInput').value = '';
      $('#plateGalInput').value = '';
    }
  }

  function plateThumbFrom(canvas, box) {
    const bw = box.x1 - box.x0, bh = box.y1 - box.y0;
    const t = document.createElement('canvas');
    t.width = 192; t.height = Math.max(24, Math.min(96, Math.round(192 * bh / Math.max(1, bw))));
    t.getContext('2d').drawImage(canvas, box.x0, box.y0, bw, bh, 0, 0, t.width, t.height);
    return t.toDataURL('image/jpeg', 0.7);
  }

  function showPlateResult(canvas, found) {
    const top = found[0], rd = top.read, best = rd.best;
    plateLast = { thumb: plateThumbFrom(canvas, top.box), plate: best.plate };
    const cv = $('#plateCrop');
    const bw = top.box.x1 - top.box.x0, bh = top.box.y1 - top.box.y0;
    cv.width = 320; cv.height = Math.max(40, Math.min(160, Math.round(320 * bh / Math.max(1, bw))));
    cv.getContext('2d').drawImage(canvas, top.box.x0, top.box.y0, bw, bh, 0, 0, cv.width, cv.height);
    const low = best.conf < 0.6;
    const big = $('#plateBig');
    big.textContent = Plate.format(best.plate);
    big.classList.toggle('low', low);
    const pct = Math.round(best.conf * 100);
    const parts = [I18N.t(best.kind === 'antiga' ? 'plates.kindOld' : 'plates.kindMerc'), I18N.t('plates.conf', { n: pct })];
    if (rd.byBand) parts.push(I18N.t('plates.byBand'));
    const eq = Plate.equivalent(best.plate);
    if (eq) parts.push(I18N.t('plates.equiv', { p: Plate.format(eq) }));
    $('#plateMeta').textContent = parts.join(' · ') + (low ? '\n' + I18N.t('plates.lowConf') : '');
    // outras leituras: o outro formato, se plausível, e outras placas da mesma foto
    const alts = $('#plateAlts');
    alts.textContent = '';
    const seen = new Set([best.plate]);
    const addAlt = (p) => {
      if (!p || seen.has(p) || !Plate.kind(p)) return;
      seen.add(p);
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'secondary';
      b.textContent = Plate.format(p);
      b.addEventListener('click', () => { if (plateLast) plateLast.plate = p; setPlateField(p, true); toast(I18N.t('plates.altChosen')); });
      alts.appendChild(b);
    };
    rd.options.forEach((o) => { if (o.conf >= 0.01) addAlt(o.plate); });
    found.slice(1).forEach((f) => addAlt(f.read.best.plate));
    $('#plateResult').hidden = false;
    setPlateField(best.plate, true);
  }

  /** Coloca a placa no formulário e, se ela (ou a equivalente) já está salva, carrega os dados dela. */
  async function setPlateField(p, fromRead) {
    const list = await loadPlates();
    const eq = Plate.equivalent(p);
    const saved = list.find((r) => r.plate === p) || (eq && list.find((r) => r.plate === eq));
    if (saved) { fillPlateForm(saved); toast(I18N.t('plates.already')); }
    else {
      if (fromRead || !plateEditingId) clearPlateForm(true);
      $('#vpPlate').value = Plate.format(p);
    }
    updatePlateHint();
  }

  function fillPlateForm(r) {
    plateEditingId = r.id;
    $('#vpPlate').value = Plate.format(r.plate);
    $('#vpMarca').value = r.marca || ''; $('#vpModelo').value = r.modelo || ''; $('#vpAno').value = r.ano || '';
    $('#vpCor').value = r.cor || ''; $('#vpNota').value = r.nota || '';
    $('#btnPlateDelete').hidden = false;
    updatePlateHint();
  }

  function clearPlateForm(keepResult) {
    plateEditingId = null;
    ['#vpPlate', '#vpMarca', '#vpModelo', '#vpAno', '#vpCor', '#vpNota'].forEach((s) => { $(s).value = ''; });
    $('#btnPlateDelete').hidden = true;
    if (!keepResult) { $('#plateResult').hidden = true; plateLast = null; $('#plateStatus').textContent = ''; }
    updatePlateHint();
  }

  function updatePlateHint() {
    const v = $('#vpPlate').value, hint = $('#vpPlateHint');
    const c = Plate.clean(v), k = Plate.kind(c);
    if (!c) { hint.textContent = I18N.t('plates.typeHint'); return; }
    if (k) {
      const eq = Plate.equivalent(c);
      hint.textContent = I18N.t(k === 'antiga' ? 'plates.kindOld' : 'plates.kindMerc') + (eq ? ' · ' + I18N.t('plates.equiv', { p: Plate.format(eq) }) : '');
      return;
    }
    const sug = Plate.fromText(c, 2)[0];
    hint.textContent = sug ? I18N.t('plates.suggest', { p: Plate.format(sug.plate) }) : I18N.t('plates.invalid');
  }

  async function copyPlate(silent) {
    const c = Plate.clean($('#vpPlate').value);
    if (!Plate.kind(c)) { toast(I18N.t('plates.invalid')); return false; }
    try { await navigator.clipboard.writeText(c); if (!silent) toast(I18N.t('plates.copied')); return true; }
    catch (e) { toast(I18N.t('plates.copyFail')); return false; }
  }

  async function openSinesp() {
    const ok = await copyPlate(true);
    if (!ok) return;
    // abre antes de qualquer aviso, para o navegador não bloquear a janela (precisa do toque da pessoa)
    window.open(Plate.SINESP_PLAY, '_blank', 'noopener');
    toast(I18N.t('plates.sinespSteps', { p: Plate.clean($('#vpPlate').value) }));
  }

  async function savePlateForm(ev) {
    if (ev) ev.preventDefault();
    const c = Plate.clean($('#vpPlate').value);
    if (!Plate.kind(c)) { toast(I18N.t('plates.invalid')); $('#vpPlate').focus(); return; }
    try {
      const list = await loadPlates();
      const now = Date.now();
      let idx = plateEditingId ? list.findIndex((r) => r.id === plateEditingId) : -1;
      if (idx < 0) idx = list.findIndex((r) => r.plate === c);
      const prev = idx >= 0 ? list[idx] : null;
      const rec = Plate.sanitizeRecord({
        id: prev ? prev.id : '', plate: c, marca: $('#vpMarca').value, modelo: $('#vpModelo').value, ano: $('#vpAno').value,
        cor: $('#vpCor').value, nota: $('#vpNota').value, createdAt: prev ? prev.createdAt : now, updatedAt: now,
        thumb: plateLast && plateLast.plate === c ? plateLast.thumb : (prev && prev.thumb)
      }, now);
      if (!rec) { toast(I18N.t('plates.invalid')); return; }
      if (idx < 0 && list.length >= 5000) { alert(I18N.t('plates.full')); return; }
      if (idx >= 0) list[idx] = rec; else list.push(rec);
      await storePlates(list);
      plateEditingId = rec.id;
      $('#btnPlateDelete').hidden = false;
      toast(I18N.t('plates.saved1'));
      renderPlateList();
    } catch (e) { alert(I18N.t('plates.saveFail', { msg: (e && e.message) || String(e) })); }
  }

  async function deletePlate() {
    if (!plateEditingId) return;
    const list = await loadPlates();
    const r = list.find((x) => x.id === plateEditingId);
    if (!r || !confirm(I18N.t('plates.deleteConfirm', { p: Plate.format(r.plate) }))) return;
    try {
      await storePlates(list.filter((x) => x.id !== plateEditingId));
      clearPlateForm();
      toast(I18N.t('plates.deleted'));
      renderPlateList();
    } catch (e) { alert(I18N.t('plates.saveFail', { msg: (e && e.message) || String(e) })); }
  }

  async function renderPlateList() {
    const ul = $('#plateList');
    const all = (await loadPlates()).sort((a, b) => b.updatedAt - a.updatedAt);
    const list = Plate.search(all, $('#plateSearch').value);
    ul.textContent = '';
    if (!list.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = I18N.t(all.length ? 'plates.noMatch' : 'plates.empty');
      ul.appendChild(li);
      return;
    }
    for (const r of list.slice(0, 300)) {
      const li = document.createElement('li');
      li.className = 'doc';
      if (r.thumb) { const im = document.createElement('img'); im.className = 'plate-thumb'; im.alt = ''; im.src = r.thumb; li.appendChild(im); }
      const n = document.createElement('div');
      n.className = 'doc-name';
      n.textContent = Plate.format(r.plate);
      const m = document.createElement('div');
      m.className = 'doc-meta';
      m.textContent = [r.marca, r.modelo, r.ano, r.cor].filter(Boolean).join(' · ') || I18N.t('plates.noData');
      const acts = document.createElement('div');
      acts.className = 'doc-actions';
      const e = document.createElement('button');
      e.type = 'button'; e.className = 'secondary'; e.textContent = I18N.t('plates.edit');
      e.addEventListener('click', () => { fillPlateForm(r); plateLast = null; $('#plateResult').hidden = true; $('#vpPlate').scrollIntoView({ behavior: 'smooth', block: 'center' }); });
      acts.appendChild(e);
      li.append(n, m, acts);
      ul.appendChild(li);
    }
  }

  async function exportPlatesCsv() {
    const list = (await loadPlates()).sort((a, b) => a.createdAt - b.createdAt);
    if (!list.length) { toast(I18N.t('plates.empty')); return; }
    const url = URL.createObjectURL(new Blob([Plate.toCsv(list)], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = 'azure-scanner-placas.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    toast(I18N.t('plates.csvDone', { n: list.length }));
  }

  /* ---------- Placas: leitura ao vivo pela câmera ---------- */
  const PLATE_BEEP_KEY = 'azure-scanner.plateBeep';
  const plv = { on: false, paused: false, stream: null, track: null, timer: 0, tracker: null, frame: null, lastSeen: 0, confirmed: null, busy: false };
  const plateBeepOn = () => localStorage.getItem(PLATE_BEEP_KEY) !== 'off';

  function plateLiveHint(key, vars) { $('#plateLiveHint').textContent = I18N.t(key, vars); }

  async function startPlateLive() {
    if (plv.on) return;
    if (!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)) { toast(I18N.t('plates.liveNoCam')); return; }
    show('plateLive');
    $('#plateLiveFound').hidden = true;
    $('#btnPlateBeep').setAttribute('aria-pressed', String(plateBeepOn()));
    plateLiveHint('plates.loading');
    plv.on = true; plv.paused = false; plv.confirmed = null;
    plv.tracker = Plate.createTracker();
    try {
      const rtP = getPlateRuntime();
      plv.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
      if (!plv.on) { stopPlateStream(); return; } // fechou enquanto a câmera abria
      plv.track = plv.stream.getVideoTracks()[0];
      const caps = plv.track && plv.track.getCapabilities ? plv.track.getCapabilities() : {};
      $('#btnPlateTorch').hidden = !caps.torch;
      $('#btnPlateTorch').setAttribute('aria-pressed', 'false');
      if (caps.focusMode && caps.focusMode.includes && caps.focusMode.includes('continuous')) plv.track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
      const v = $('#plateVideo');
      v.srcObject = plv.stream;
      await v.play().catch(() => {});
      await rtP;
      if (!plv.on) return;
      plateLiveHint('plates.liveHint');
      plv.lastSeen = Date.now();
      schedulePlateTick(0);
    } catch (e) {
      const denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
      plateLiveHint(denied ? 'plates.liveDenied' : 'plates.fail', { msg: (e && e.message) || String(e) });
      stopPlateStream();
    }
  }

  function stopPlateStream() {
    clearTimeout(plv.timer); plv.timer = 0;
    if (plv.stream) plv.stream.getTracks().forEach((t) => t.stop());
    plv.stream = null; plv.track = null;
    const v = $('#plateVideo');
    if (v) v.srcObject = null;
  }

  function stopPlateLive(back) {
    plv.on = false; plv.paused = false;
    stopPlateStream();
    clearPlateOverlay();
    if (back) show('plates');
  }

  function schedulePlateTick(ms) {
    clearTimeout(plv.timer);
    plv.timer = setTimeout(plateTick, ms);
  }

  /** Quadro atual da câmera em RGBA, com o lado maior limitado a Plate.LIVE.FRAME_MAX. */
  function grabPlateFrame() {
    const v = $('#plateVideo');
    const vw = v.videoWidth, vh = v.videoHeight;
    if (!vw || !vh) return null;
    const sc = Math.min(1, Plate.LIVE.FRAME_MAX / Math.max(vw, vh));
    const w = Math.round(vw * sc), h = Math.round(vh * sc);
    if (!plv.frame) plv.frame = document.createElement('canvas');
    const c = plv.frame;
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(v, 0, 0, w, h);
    const id = g.getImageData(0, 0, w, h);
    return { canvas: c, img: { data: id.data, width: w, height: h } };
  }

  async function plateTick() {
    if (!plv.on || plv.paused || plv.busy) return;
    if (document.hidden) { pausePlateLive('plates.livePausedHidden'); return; }
    const t0 = performance.now();
    plv.busy = true;
    let res = null, fr = null;
    try {
      fr = grabPlateFrame();
      if (fr) {
        const found = await Plate.read(plateRt, fr.img, { live: true });
        if (!plv.on || plv.paused) return;
        res = plv.tracker.push(found, Date.now());
        drawPlateOverlay(res, fr.img.width, fr.img.height);
        if (res.state !== 'searching') plv.lastSeen = Date.now();
        if (res.state === 'candidate') plateLiveHint('plates.liveCand', { p: Plate.format(res.plate), n: res.hits, m: plv.tracker.opts.hits });
        else if (res.state === 'searching') plateLiveHint('plates.liveHint');
        if (res.state === 'confirmed') { onPlateConfirmed(res, fr.canvas); return; }
      }
    } catch (e) {
      plateLiveHint('plates.fail', { msg: (e && e.message) || String(e) });
      pausePlateLive(null);
      return;
    } finally { plv.busy = false; }
    if (Date.now() - plv.lastSeen > Plate.LIVE.IDLE_MS) { pausePlateLive('plates.livePausedIdle'); return; }
    schedulePlateTick(Plate.liveDelay(performance.now() - t0));
  }

  /** Pausa a análise (poupa bateria). Um toque na tela continua. */
  function pausePlateLive(key) {
    plv.paused = true;
    clearTimeout(plv.timer);
    clearPlateOverlay();
    if (key) plateLiveHint(key);
  }
  function resumePlateLive() {
    if (!plv.on || !plv.paused || plv.confirmed) return;
    if (!plv.stream) { plv.on = false; startPlateLive(); return; }
    plv.paused = false;
    plv.lastSeen = Date.now();
    plateLiveHint('plates.liveHint');
    schedulePlateTick(0);
  }

  function clearPlateOverlay() {
    const cv = $('#plateOverlay');
    if (cv) cv.getContext('2d').clearRect(0, 0, cv.width, cv.height);
  }

  function drawPlateOverlay(res, fw, fh) {
    const cv = $('#plateOverlay');
    const dpr = window.devicePixelRatio || 1;
    const cw = cv.clientWidth || window.innerWidth, ch = cv.clientHeight || window.innerHeight;
    if (cv.width !== Math.round(cw * dpr) || cv.height !== Math.round(ch * dpr)) { cv.width = Math.round(cw * dpr); cv.height = Math.round(ch * dpr); }
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, cw, ch);
    if (!res || !res.box) return;
    const r = Plate.coverRect(res.box, fw, fh, cw, ch);
    const color = res.state === 'confirmed' || res.state === 'seen' ? '#3ee07a' : '#ffd36b';
    g.lineWidth = res.state === 'confirmed' ? 5 : 3;
    g.strokeStyle = color;
    g.strokeRect(r.x - 4, r.y - 4, r.w + 8, r.h + 8);
    if (res.plate) {
      const label = Plate.format(res.plate);
      g.font = '700 20px system-ui, sans-serif';
      const tw = g.measureText(label).width;
      const ly = Math.max(4, r.y - 34);
      g.fillStyle = 'rgba(0,0,0,.7)';
      g.fillRect(r.x - 4, ly, tw + 16, 28);
      g.fillStyle = color;
      g.fillText(label, r.x + 4, ly + 21);
    }
  }

  function plateConfirmFeedback() {
    if (navigator.vibrate) navigator.vibrate([70, 50, 70]);
    if (!plateBeepOn()) return;
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const o = ctx.createOscillator(), gn = ctx.createGain();
      o.type = 'sine'; o.frequency.value = 1320;
      gn.gain.setValueAtTime(0.0001, ctx.currentTime);
      gn.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + 0.02);
      gn.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.18);
      o.connect(gn); gn.connect(ctx.destination);
      o.start(); o.stop(ctx.currentTime + 0.2);
      o.onended = () => ctx.close();
    } catch (e) { /* sem áudio: a vibração basta */ }
  }

  function onPlateConfirmed(res, frameCanvas) {
    plv.paused = true;
    clearTimeout(plv.timer);
    // guarda uma cópia do quadro: o canvas de captura é reaproveitado no próximo quadro
    const snap = document.createElement('canvas');
    snap.width = frameCanvas.width; snap.height = frameCanvas.height;
    snap.getContext('2d').drawImage(frameCanvas, 0, 0);
    plv.confirmed = { res, snap };
    plateConfirmFeedback();
    $('#plateLiveText').textContent = Plate.format(res.plate);
    const best = res.top.read.best;
    const parts = [I18N.t(best.kind === 'antiga' ? 'plates.kindOld' : 'plates.kindMerc'), I18N.t('plates.liveSeen', { n: res.hits }), I18N.t('plates.conf', { n: Math.round(res.conf * 100) })];
    $('#plateLiveMeta').textContent = parts.join(' · ');
    $('#plateLiveFound').hidden = false;
    plateLiveHint('plates.liveConfirmed');
  }

  function usePlateLive() {
    const c = plv.confirmed;
    stopPlateLive(true);
    if (!c) return;
    // a leitura confirmada vai para o resultado e o formulário; salvar continua sendo decisão sua
    const top = Object.assign({}, c.res.top);
    top.read = Object.assign({}, top.read, { best: top.read.options.find((o) => o.plate === c.res.plate) || top.read.best });
    showPlateResult(c.snap, [top]);
    plv.confirmed = null;
    $('#plateStatus').textContent = '';
    $('#vpPlate').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function morePlateLive() {
    plv.confirmed = null;
    $('#plateLiveFound').hidden = true;
    plv.tracker.reset(true); // a mesma placa não é confirmada de novo logo em seguida
    plv.paused = false;
    plv.lastSeen = Date.now();
    plateLiveHint('plates.liveHint');
    schedulePlateTick(0);
  }

  async function togglePlateTorch() {
    if (!plv.track) return;
    const b = $('#btnPlateTorch'), on = b.getAttribute('aria-pressed') !== 'true';
    try { await plv.track.applyConstraints({ advanced: [{ torch: on }] }); b.setAttribute('aria-pressed', String(on)); }
    catch (e) { toast(I18N.t('camera.unsupported')); }
  }

  /* ---------- Configurações e idioma ---------- */
  function fillLangSelect() {
    const sel = $('#langSelect');
    sel.textContent = '';
    Object.keys(I18N.LANGS).forEach((code) => sel.appendChild(new Option(I18N.LANGS[code], code)));
    sel.value = I18N.getLang();
  }

  function applyLanguage(lang) {
    I18N.setLang(lang, localStorage);
    I18N.apply();
    fillLangSelect();
    renderOcrPanel();
    if (!$('#home').hidden) renderLibrary();
    if (!$('#tray').hidden) renderTray();
    refreshInstallCard();
  }

  async function updateModelsTotal() {
    try {
      const cache = await getCache();
      let total = 0;
      for (const lang of Object.keys(Models.LANGS)) total += await Models.size(cache, lang);
      for (const pair of Object.keys(Translator.PAIRS)) total += await Translator.size(cache, pair);
      total += await Latex.size(cache);
      $('#modelsTotal').textContent = fmtBytes(total);
    } catch (e) {
      $('#modelsTotal').textContent = '—';
    }
  }

  /** Mostra quanto os documentos ocupam e o total usado pelo app no armazenamento do aparelho. */
  async function renderStorageInfo() {
    const docs = await listDocs();
    let text = I18N.t('storage.docs', { n: docs.length, size: Core.formatBytes(Core.sumDocumentBytes(docs)) });
    if (navigator.storage && navigator.storage.estimate) {
      const est = await navigator.storage.estimate();
      text += ' · ' + I18N.t('storage.total', { used: Core.formatBytes(est.usage || 0), quota: Core.formatBytes(est.quota || 0) });
    }
    text += ' · ' + I18N.t('space.persist.' + (persistState === 'granted' ? 'granted' : persistState === 'denied' ? 'denied' : 'unknown'));
    $('#storageInfo').textContent = text;
  }

  async function openSettings() {
    renderProfileList();
    show('settings');
    $('#appVersion').textContent = APP_INFO.version;
    $('#appBuild').textContent = APP_INFO.build;
    renderChangelog();
    renderStorageInfo().catch(() => { $('#storageInfo').textContent = ''; });
    renderCapabilities();
    fillLangSelect();
    updateModelsTotal();
    loadQualitySettings();
    renderTrash();
    renderFolderSection().catch(() => {});
  }

  async function removeAllModels() {
    if (!confirm(I18N.t('settings.removeAllConfirm'))) return;
    try {
      const cache = await getCache();
      for (const lang of Object.keys(Models.LANGS)) await Models.remove(cache, lang);
      for (const pair of Object.keys(Translator.PAIRS)) await Translator.remove(cache, pair);
      await Latex.remove(cache);
      toast(I18N.t('settings.removedAll'));
    } catch (e) {
      toast('Não foi possível remover os modelos.');
    }
    updateModelsTotal();
    renderOcrPanel();
  }

  document.addEventListener('DOMContentLoaded', () => {
    I18N.loadLang(window.localStorage, navigator);
    I18N.apply();
    wire();
    registerSW();
    setupUpdates();
    showSplash();
    purgeSensitiveRecords().catch(() => {});
    purgeExpiredTrash().catch(() => {});
    if (!termsAccepted()) setTimeout(openTerms, 1300);
    else if (localStorage.getItem('azure-scanner.tourSeen') !== '1') setTimeout(openTour, 1300);
    requestPersistence();
    setTimeout(() => { maybeRemindBackup(); }, 4000);
    show('home'); // antes das ações de entrada, para elas poderem abrir a câmera ou a revisão
    takeSharedFiles();
    takeLaunchAction();
    setTimeout(() => offerDraftRestore().catch(() => {}), 2000);
    renderLibrary().catch(() => toast('Não foi possível abrir a biblioteca.'));
    renderOcrPanel();
    refreshInstallCard();
  });
})();
