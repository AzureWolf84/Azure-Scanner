/* Azure Scanner - interface (Etapas 1 e 2). Depende de core.js. */
(function () {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const FILTER_LABELS = { auto: 'Automático', original: 'Cor original', gray: 'Cinza', bw: 'Preto e branco', contrast: 'Contraste' };

  const APP_INFO = window.AZURE_SCANNER_VERSION;

  const state = {
    session: [],      // páginas: {orig:{jpeg,w,h}, thumbUrl, filter, shadows, rendered}
    current: null,    // página em revisão
    stream: null,
    importQueue: [],
    defaults: { filter: 'auto', shadows: false }, // última escolha, reaproveitada no lote
    lastDocs: [],
    vaultKey: null,   // CryptoKey do cofre; existe só com o cofre desbloqueado
    identity: null    // captura em andamento de um documento de identidade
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
    ['home', 'camera', 'review', 'tray', 'vault', 'settings'].forEach((v) => { $('#' + v).hidden = v !== id; });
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
  function getConfig() {
    return openDB().then((db) => new Promise((res, rej) => {
      const t = db.transaction('config', 'readonly');
      const req = t.objectStore('config').get('identity');
      t.oncomplete = () => { db.close(); res(req.result || null); };
      t.onerror = () => { db.close(); rej(t.error); };
    }));
  }

  function putConfig(cfg) {
    return openDB().then((db) => new Promise((res, rej) => {
      const t = db.transaction('config', 'readwrite');
      t.objectStore('config').put(Object.assign({}, cfg, { key: 'identity' }));
      t.oncomplete = () => { db.close(); res(); };
      t.onerror = () => { db.close(); rej(t.error); };
    }));
  }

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

  async function renderLibrary() {
    const docs = (await listDocs()).filter((d) => d.kind !== 'identity' && !d.deletedAt).sort((a, b) => b.createdAt - a.createdAt);
    state.lastDocs = docs;
    refreshFolderControls(docs);

    const term = cleanText($('#searchInput').value, 80).toLowerCase();
    const folder = $('#folderSelect').value;
    const visible = docs.filter((d) => {
      if (folder && docFolder(d) !== folder) return false;
      if (!term) return true;
      return d.name.toLowerCase().includes(term) ||
        (d.ocrText || '').toLowerCase().includes(term) ||
        docFolder(d).toLowerCase().includes(term) ||
        docTags(d).some((t) => t.toLowerCase().includes(term));
    });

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

    if (d.thumb) {
      const img = document.createElement('img');
      img.className = 'doc-thumb';
      img.alt = '';
      img.src = URL.createObjectURL(d.thumb);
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
    if (d.ocrText) actions.appendChild(actionButton(I18N.t('btn.copyText'), 'secondary', () => copyText(d)));
    if (navigator.canShare) actions.appendChild(actionButton(I18N.t('btn.share'), 'secondary', () => shareDocument(d)));
    actions.appendChild(actionButton(I18N.t('btn.rename'), 'secondary', () => renameDocument(d)));
    actions.appendChild(actionButton(I18N.t('btn.organize'), 'secondary', () => organizeDocument(d)));
    actions.appendChild(actionButton(I18N.t('btn.delete'), 'secondary danger', () => removeDocument(d)));
    li.appendChild(actions);
    return li;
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

  function openDocument(d) {
    const url = URL.createObjectURL(d.pdf);
    window.open(url, '_blank');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  let viewerUrl = null;
  function openViewer(d) {
    if (viewerUrl) URL.revokeObjectURL(viewerUrl);
    viewerUrl = URL.createObjectURL(d.pdf);
    $('#viewerTitle').textContent = d.name;
    $('#viewerFrame').src = viewerUrl;
    $('#viewerDialog').hidden = false;
  }
  function closeViewer() {
    $('#viewerDialog').hidden = true;
    $('#viewerFrame').src = 'about:blank';
    if (viewerUrl) { URL.revokeObjectURL(viewerUrl); viewerUrl = null; }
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
    $('#camHint').textContent = state.identity
      ? I18N.t('camera.hintIdentity', { side: I18N.t(state.identity.step === 'front' ? 'camera.front' : 'camera.back') })
      : I18N.t('camera.hint');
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
      if (state.identity) {
        state.identity = null;
        renderVault().catch(() => show('home'));
        toast('Câmera indisponível.');
        return;
      }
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
  const live = { raf: 0, quad: null, stable: 0, last: 0, canvas: null, lastEnh: 0, enhCanvas: null };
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
    if (livePreviewOn() && live.enhCanvas) {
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
    if (livePreviewOn() && ts - live.lastEnh > 220) {
      live.lastEnh = ts;
      const enh = Core.applyFilter(px, ww, hh, 'auto', { sharpen: 0 });
      if (!live.enhCanvas) live.enhCanvas = document.createElement('canvas');
      live.enhCanvas.width = ww;
      live.enhCanvas.height = hh;
      live.enhCanvas.getContext('2d').putImageData(new ImageData(enh.data, ww, hh), 0, 0);
    }
    const corners = Core.detectQuad(px, ww, hh) || Core.detectCorners(Core.toGray(px, ww, hh), ww, hh);
    if (corners) {
      const f = v.videoWidth / ww;
      const q = corners.map((p) => [p[0] * f, p[1] * f]);
      // suavização entre quadros para evitar tremor no contorno
      live.quad = live.quad ? live.quad.map((p, i) => [(p[0] + q[i][0]) / 2, (p[1] + q[i][1]) / 2]) : q;
      live.stable = Math.min(live.stable + 1, 10);
    } else {
      live.quad = null;
      live.stable = 0;
    }
    if (!state.identity) $('#camHint').textContent = I18N.t(live.stable >= 3 ? 'camera.detected' : 'camera.searching');
    drawLive();
    if (autoCaptureOn() && live.stable >= 8 && !live.firing && !state.identity && state.stream) {
      live.firing = true;
      captureFrame();
    }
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
    let bmp = null;
    try {
      if (cam.track && typeof ImageCapture !== 'undefined') {
        const blob = await new ImageCapture(cam.track).takePhoto();
        bmp = await createImageBitmap(blob);
      }
    } catch (e) {
      bmp = null; // sem foto em resolução total: usa o quadro de vídeo
    }
    const W = bmp ? bmp.width : v.videoWidth;
    const H = bmp ? bmp.height : v.videoHeight;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    if (bmp) { ctx.drawImage(bmp, 0, 0); if (bmp.close) bmp.close(); }
    else ctx.drawImage(v, 0, 0);
    const preset = live.stable >= 3 && live.quad ? Core.scaleQuad(live.quad, W / v.videoWidth, H / v.videoHeight) : null;
    stopCamera();
    const data = ctx.getImageData(0, 0, W, H).data;
    openReview({ data, w: W, h: H, canvas: c }, false, preset);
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
    return { data: ctx.getImageData(0, 0, c.width, c.height).data, w: c.width, h: c.height };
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
  function detect(img) {
    const list = Core.detectQuads(img.data, img.w, img.h);
    if (list.length) return { quad: list[0], auto: true, candidates: list };
    const maxSide = 400;
    const k = Math.min(1, maxSide / Math.max(img.w, img.h));
    const sw = Math.max(2, Math.round(img.w * k));
    const sh = Math.max(2, Math.round(img.h * k));
    const small = document.createElement('canvas');
    small.width = sw;
    small.height = sh;
    const sctx = small.getContext('2d');
    sctx.drawImage(canvasFromRGBA(img), 0, 0, sw, sh);
    const px = sctx.getImageData(0, 0, sw, sh).data;
    const corners = Core.detectCorners(Core.toGray(px, sw, sh), sw, sh);
    if (corners) {
      const f = 1 / k;
      return { quad: corners.map((p) => [p[0] * f, p[1] * f]), auto: true };
    }
    return { quad: Core.defaultCorners(img.w, img.h), auto: false };
  }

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

  function openReview(img, fromImport, presetQuad) {
    const d = presetQuad ? { quad: presetQuad, auto: true, candidates: [presetQuad] } : detect(img);
    state.current = {
      img,
      bitmap: img.canvas || canvasFromRGBA(img),
      quad: d.quad,
      candidates: d.candidates || [d.quad],
      auto: d.auto,
      fromImport: !!fromImport,
      drag: -1,
      filter: state.defaults.filter,
      shadows: state.defaults.shadows,
      restore: !!state.defaults.restore,
      book: !!state.defaults.book,
      tone: { b: 0, c: 0 }
    };
    $('#brightRange').value = 0;
    $('#contrastRange').value = 0;
    setFilterUI(state.current.filter, state.current.shadows);
    $('#restoreToggle').checked = state.current.restore;
    $('#bookToggle').checked = state.current.book;
    $('#previewWrap').hidden = true;
    $('#formulaWrap').hidden = true;
    show('review');
    setReviewStatus(d.auto);
    drawReview();
    renderCandidates();
  }

  // Só avisa quando a folha NÃO foi detectada; quando foi, nenhuma mensagem é exibida.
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
      const small = Core.warp(cur.img.data, cur.img.w, cur.img.h, cur.quad, 900);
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
    try {
      await new Promise((r) => setTimeout(r, 30));
      const warpedRaw = Core.warp(cur.img.data, cur.img.w, cur.img.h, cur.quad, 3500);
      let warped = autoRotateOn() ? Core.deskew(warpedRaw.data, warpedRaw.w, warpedRaw.h) : warpedRaw;
      warped = Core.trimMargins(warped.data, warped.w, warped.h);
      if (removeSkinOn()) warped = Core.removeSkin(warped.data, warped.w, warped.h);
      if (state.identity) { await confirmIdentityFace(cur, warped); return; }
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
      }
      state.defaults = { filter: cur.filter, shadows: cur.shadows, restore: !!cur.restore, book: !!cur.book };
      state.current = null;
      toast(parts.length > 1 ? 'Livro: 2 páginas adicionadas.' : 'Página ' + state.session.length + ' adicionada.');

      if (cur.fromImport && state.importQueue.length) { processImportQueue(); return; }
      if (!cur.fromImport && $('#batchToggle').checked) { startCamera(); return; }
      showTrayOrHome();
    } catch (e) {
      toast('Falha ao processar a página.');
    } finally {
      btn.disabled = false;
    }
  }

  function cancelReview() {
    if (state.identity) { cancelIdentity(); return; }
    const cur = state.current;
    state.current = null;
    if (cur && cur.fromImport && state.importQueue.length) { processImportQueue(); return; }
    showTrayOrHome();
  }

  /* ---------- Sessão de páginas ---------- */
  function clearThumbs() {
    state.session.forEach((p) => { if (p.thumbUrl) URL.revokeObjectURL(p.thumbUrl); });
  }

  function renderTray() {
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

      controls.append(sel, sh, rs, up, down, del);
      body.append(title, controls);
      li.append(img, body);
      list.appendChild(li);
    });
    const n = state.session.length;
    $('#trayInfo').textContent = n === 0 ? I18N.t('tray.empty') :
      I18N.t(n === 1 ? 'tray.pages1' : 'tray.pagesN', { n });
    $('#btnGenerate').disabled = n === 0;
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
    if (page.rendered && page.renderedKey === prof.maxSide) return page.rendered;
    const bmp = await createImageBitmap(blobFromBytes(page.orig.jpeg, 'image/jpeg'));
    const c = document.createElement('canvas');
    c.width = bmp.width;
    c.height = bmp.height;
    c.getContext('2d').drawImage(bmp, 0, 0);
    if (bmp.close) bmp.close();
    const pixels = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const out = processPixels({ data: pixels, w: c.width, h: c.height }, page.filter, page.shadows, page.restore, page.tone);
    let canvas = canvasFromRGBA(out);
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
    page.renderedKey = prof.maxSide;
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

  function openSaveDialog() {
    if (!state.session.length) return;
    $('#docName').value = stamp(new Date());
    $('#docFolder').value = '';
    document.querySelector('input[name="mode"][value="multi"]').checked = true;
    $('#saveDialog').hidden = false;
    $('#docName').focus();
    refreshOcrControls();
  }

  function closeSaveDialog() { $('#saveDialog').hidden = true; }

  async function savePdf() {
    if (!state.session.length) { toast('Nenhuma página para salvar.'); return; }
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
      const docs = [];
      if (mode === 'multi') {
        const pages = rendered.map((r, i) => ({ jpeg: r.jpeg, w: r.w, h: r.h, words: ocr ? ocr.pages[i].words : undefined }));
        docs.push({ id: uid(), name: base, createdAt: now, pageCount: rendered.length, folder, tags: [], thumb: thumbs[0],
          ocrText: ocr ? joinPageTexts(ocr.pages.map((p) => p.text)) : '',
          ocrLang: ocr ? ocr.lang : '',
          pdf: blobFromBytes(Core.buildPdf(pages), 'application/pdf') });
      } else {
        rendered.forEach((r, i) => {
          const name = rendered.length > 1 ? base + ' - ' + (i + 1) : base;
          const page = { jpeg: r.jpeg, w: r.w, h: r.h, words: ocr ? ocr.pages[i].words : undefined };
          docs.push({ id: uid(), name, createdAt: now + i, pageCount: 1, folder, tags: [], thumb: thumbs[i],
            ocrText: ocr ? ocr.pages[i].text : '', ocrLang: ocr ? ocr.lang : '',
            pdf: blobFromBytes(Core.buildPdf([page]), 'application/pdf') });
        });
      }
      for (const d of docs) await saveDoc(d);
      clearThumbs();
      state.session = [];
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
    } catch (e) {
      toast('Não foi possível salvar. Verifique o armazenamento do aparelho.');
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
        status.textContent = installed ? I18N.t('status.installed') + ' · ' + fmtBytes(size) : I18N.t('status.notInstalled');
        info.append(title, status);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = installed ? 'secondary small danger' : 'primary small';
        btn.textContent = installed ? I18N.t('btn.remove') : I18N.t('btn.install');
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
      const crop = Core.warp(cur.img.data, cur.img.w, cur.img.h, cur.quad, 1200);
      await Latex.loadEngine();
      const loaded = await Latex.load(cache);
      const runtime = await Latex.createOrtRuntime(window.ort, loaded.manifest);
      out.textContent = Latex.recognize(crop, loaded, runtime) || '(nenhuma fórmula reconhecida)';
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
    toggle.checked = any;
    sel.disabled = !any;
    hint.textContent = any ? '' : I18N.t('save.ocrHint');
  }

  /* ---------- Documentos de identidade (cofre) ---------- */
  async function unlockVault(cfg) {
    const secret = await Identity.unlock(navigator.credentials, cfg);
    return Identity.deriveKey(crypto.subtle, secret);
  }

  function identityErrorMessage(e) {
    if (e && e.code === Identity.ERR_PRF) {
      return 'Seu aparelho ou navegador não oferece a proteção exigida. Nenhum documento de identidade foi guardado.';
    }
    if (e && /cancel/i.test(e.message || '')) return 'Autenticação cancelada.';
    return 'Não foi possível desbloquear os documentos de identidade.';
  }

  /* ----- Diálogos de proteção ----- */
  function askMethod(currentMethod) {
    return new Promise((resolve) => {
      const want = currentMethod === 'password' ? 'password' : 'biometric';
      document.querySelector('input[name="vmethod"][value="' + want + '"]').checked = true;
      const finish = (val) => {
        $('#btnMethodOk').onclick = null;
        $('#btnMethodCancel').onclick = null;
        $('#methodDialog').hidden = true;
        resolve(val);
      };
      $('#btnMethodOk').onclick = () => finish(document.querySelector('input[name="vmethod"]:checked').value);
      $('#btnMethodCancel').onclick = () => finish(null);
      $('#methodDialog').hidden = false;
    });
  }

  /** Pede a senha. Na criação, exige confirmação e tamanho mínimo. Retorna a senha ou null. */
  function askPassword(opts) {
    return new Promise((resolve) => {
      const input = $('#passInput'), conf = $('#passConfirm'), err = $('#passError');
      $('#passTitle').textContent = I18N.t(opts.setup ? 'vault.passwordSetupTitle' : 'vault.passwordUnlockTitle');
      $('#passConfirmWrap').hidden = !opts.setup;
      input.value = '';
      conf.value = '';
      err.textContent = opts.error ? I18N.t(opts.error) : '';
      const finish = (val) => {
        $('#btnPassOk').onclick = null;
        $('#btnPassCancel').onclick = null;
        input.value = '';
        conf.value = '';
        $('#passDialog').hidden = true;
        resolve(val);
      };
      $('#btnPassOk').onclick = () => {
        const pw = input.value;
        if (opts.setup) {
          if (Identity.validatePassword(pw)) { err.textContent = I18N.t('vault.passwordShort'); return; }
          if (pw !== conf.value) { err.textContent = I18N.t('vault.passwordMismatch'); return; }
        } else if (!pw) {
          err.textContent = I18N.t('vault.passwordRequired');
          return;
        }
        finish(pw);
      };
      $('#btnPassCancel').onclick = () => finish(null);
      $('#passDialog').hidden = false;
      input.focus();
    });
  }

  /** Gera a chave e a configuração do método escolhido, sem gravar nada ainda. */
  async function prepareProtection(method) {
    if (method === 'password') {
      const pw = await askPassword({ setup: true });
      if (pw === null) return null;
      const salt = Identity.newSalt(16);
      const iterations = Identity.PBKDF2_ITER;
      const key = await Identity.deriveFromPassword(crypto.subtle, pw, salt, iterations);
      const verifier = await Identity.makeVerifier(crypto.subtle, key);
      return {
        cfg: { method: 'password', pwSalt: Identity.b64(salt), pwIterations: iterations,
          verifier: Identity.b64(verifier), createdAt: Date.now() },
        key
      };
    }
    const reg = await Identity.register(navigator.credentials);
    const cfg = { method: 'biometric', credentialId: reg.credentialId, prfSalt: reg.prfSalt, createdAt: Date.now() };
    const key = await unlockVault(cfg); // valida o PRF antes de gravar
    return { cfg, key };
  }

  /** Desbloqueio por senha: repete o pedido até a senha conferir ou o usuário cancelar. */
  async function unlockWithPassword(cfg) {
    let error = null;
    for (;;) {
      const pw = await askPassword({ setup: false, error });
      if (pw === null) return null;
      toast(I18N.t('vault.verifying'));
      const key = await Identity.deriveFromPassword(crypto.subtle, pw, Identity.unb64(cfg.pwSalt), cfg.pwIterations);
      if (await Identity.checkVerifier(crypto.subtle, key, Identity.unb64(cfg.verifier))) return key;
      error = 'vault.passwordWrong';
    }
  }

  /** Abre o cofre. Na primeira vez, pergunta o método (biometria ou senha; a proteção é opcional). */
  async function openVault() {
    try {
      if (!state.vaultKey) {
        const cfg = await getConfig();
        if (!cfg) {
          const method = await askMethod(null);
          if (!method) return;
          if (method === 'biometric' && !Identity.isSupported(window)) { toast(I18N.t('vault.noBiometric')); return; }
          const prep = await prepareProtection(method);
          if (!prep) return;
          await putConfig(prep.cfg);
          state.vaultKey = prep.key;
        } else {
          const key = cfg.method === 'password' ? await unlockWithPassword(cfg) : await unlockVault(cfg);
          if (!key) return;
          state.vaultKey = key;
        }
      }
      await renderVault();
    } catch (e) {
      state.vaultKey = null;
      toast(identityErrorMessage(e));
    }
  }

  /**
   * Regrava todos os documentos de identidade com a nova chave. Se algo falhar,
   * restaura os registros originais e propaga o erro (nada muda para o usuário).
   */
  async function reencryptIdentityDocs(oldKey, newKey) {
    const docs = (await listDocs()).filter((d) => d.kind === 'identity');
    const plain = [];
    for (const d of docs) {
      plain.push({ id: d.id, createdAt: d.createdAt, payload: await Identity.decrypt(crypto.subtle, oldKey, d.encrypted) });
    }
    const originals = docs.map((d) => Object.assign({}, d));
    try {
      for (const item of plain) {
        const encrypted = await Identity.encrypt(crypto.subtle, newKey, item.payload);
        await saveDoc({ id: item.id, kind: 'identity', createdAt: item.createdAt, encrypted });
      }
    } catch (e) {
      for (const o of originals) await saveDoc(o);
      throw e;
    }
  }

  /** Troca o método de proteção (exige o cofre desbloqueado ou o método atual). */
  async function changeProtection() {
    try {
      const cfg = await getConfig();
      if (cfg && !state.vaultKey) {
        const key = cfg.method === 'password' ? await unlockWithPassword(cfg) : await unlockVault(cfg);
        if (!key) return;
        state.vaultKey = key;
      }
      const method = await askMethod(cfg ? cfg.method : null);
      if (!method) return;
      if (method === 'biometric' && !Identity.isSupported(window)) { toast(I18N.t('vault.noBiometric')); return; }
      const prep = await prepareProtection(method);
      if (!prep) return;
      await reencryptIdentityDocs(state.vaultKey, prep.key);
      await putConfig(prep.cfg);
      state.vaultKey = prep.key;
      toast(I18N.t('vault.protectionChanged'));
      updateProtectionLabel();
    } catch (e) {
      toast(I18N.t('vault.protectionFailed'));
    }
  }

  async function updateProtectionLabel() {
    try {
      const cfg = await getConfig();
      const label = !cfg ? 'protection.none' : cfg.method === 'password' ? 'protection.password' : 'protection.biometric';
      $('#protectionCurrent').textContent = I18N.t(label);
    } catch (e) {
      $('#protectionCurrent').textContent = '—';
    }
  }

  function lockVault() {
    state.vaultKey = null;
    state.identity = null;
    if (!$('#vault').hidden) {
      show('home');
      renderLibrary();
    }
  }

  async function openIdentityRecord(d) {
    const payload = await Identity.decrypt(crypto.subtle, state.vaultKey, d.encrypted);
    const { meta, pdf } = Identity.unpackPayload(payload);
    const safe = String(meta.name || 'documento').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80);
    return { name: meta.name, file: new File([pdf], safe + '.pdf', { type: 'application/pdf' }) };
  }

  async function renderVault() {
    show('vault');
    const list = $('#vaultList');
    list.textContent = '';
    const docs = (await listDocs()).filter((d) => d.kind === 'identity').sort((a, b) => b.createdAt - a.createdAt);
    if (!docs.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = I18N.t('vault.empty');
      list.appendChild(li);
      return;
    }
    for (const d of docs) list.appendChild(await identityItem(d));
  }

  async function identityItem(d) {
    const li = document.createElement('li');
    let rec = null;
    try { rec = await openIdentityRecord(d); } catch (e) { rec = null; }

    const name = document.createElement('div');
    name.className = 'doc-name';
    name.textContent = rec ? rec.name : I18N.t('vault.unreadable');
    const meta = document.createElement('div');
    meta.className = 'doc-meta';
    meta.textContent = new Date(d.createdAt).toLocaleString('pt-BR') + ' · ' + I18N.t('vault.meta');
    li.append(name, meta);

    const actions = document.createElement('div');
    actions.className = 'doc-actions';
    if (rec) {
      actions.appendChild(actionButton(I18N.t('btn.open'), 'secondary', () => {
        const url = URL.createObjectURL(rec.file);
        window.open(url, '_blank');
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      }));
      actions.appendChild(actionButton(I18N.t('btn.install'), 'secondary', () => {
        const url = URL.createObjectURL(rec.file);
        const a = document.createElement('a');
        a.href = url;
        a.download = rec.file.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      }));
      if (navigator.canShare && navigator.canShare({ files: [rec.file] })) {
        actions.appendChild(actionButton(I18N.t('btn.share'), 'secondary', async () => {
          try { await navigator.share({ files: [rec.file], title: rec.name }); }
          catch (e) { if (e.name !== 'AbortError') toast('Não foi possível compartilhar.'); }
        }));
      }
    }
    actions.appendChild(actionButton(I18N.t('btn.delete'), 'secondary danger', async () => {
      if (!confirm('Excluir este documento de identidade? Esta ação não pode ser desfeita.')) return;
      await deleteDoc(d.id);
      toast('Documento de identidade excluído.');
      renderVault();
    }));
    li.appendChild(actions);
    return li;
  }

  function startIdentityCapture() {
    if (!state.vaultKey) { toast('Desbloqueie o cofre antes.'); return; }
    state.identity = { step: 'front', front: null, back: null };
    startCamera();
  }

  function cancelIdentity() {
    const id = state.identity;
    if (id && id.front && !confirm('Descartar a captura do documento de identidade?')) return;
    state.identity = null;
    renderVault().catch(() => show('home'));
  }

  /** Confirma uma face (frente ou verso). Após o verso, monta a página e cifra. */
  async function confirmIdentityFace(cur, warped) {
    const id = state.identity;
    const jpeg = await encodeJpeg(canvasFromRGBA(warped), 0.92);
    const face = { jpeg, w: warped.w, h: warped.h, filter: cur.filter, shadows: cur.shadows };
    state.current = null;
    if (id.step === 'front') {
      id.front = face;
      id.step = 'back';
      toast('Frente capturada. Agora capture o verso.');
      startCamera();
      return;
    }
    id.back = face;
    await finishIdentity();
  }

  async function decodeFace(face) {
    const bmp = await createImageBitmap(blobFromBytes(face.jpeg, 'image/jpeg'));
    const c = document.createElement('canvas');
    c.width = bmp.width;
    c.height = bmp.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(bmp, 0, 0);
    if (bmp.close) bmp.close();
    return { data: ctx.getImageData(0, 0, c.width, c.height).data, w: c.width, h: c.height };
  }

  /** Monta frente e verso em uma página, gera o PDF, cifra e guarda. Sem OCR e sem originais. */
  async function finishIdentity() {
    const id = state.identity;
    try {
      const fa = processPixels(await decodeFace(id.front), id.front.filter, id.front.shadows);
      const fb = processPixels(await decodeFace(id.back), id.back.filter, id.back.shadows);
      const sheet = Core.composeIdentitySheet(fa, fb);
      const jpeg = await encodeJpeg(canvasFromRGBA(sheet), 0.9);
      const pdf = Core.buildPdf([{ jpeg, w: sheet.w, h: sheet.h }]);
      const now = Date.now();
      const name = 'Documento de identidade ' + new Date(now).toLocaleDateString('pt-BR');
      const payload = Identity.packPayload({ name, createdAt: now }, pdf);
      const encrypted = await Identity.encrypt(crypto.subtle, state.vaultKey, payload);
      await saveDoc({ id: uid(), kind: 'identity', createdAt: now, encrypted });
      state.identity = null;
      toast('Documento de identidade guardado com proteção.');
      await renderVault();
    } catch (e) {
      state.identity = null;
      toast('Não foi possível guardar o documento de identidade.');
      renderVault().catch(() => show('home'));
    }
  }

  function discardSession() {
    if (!state.session.length) return;
    if (!confirm('Descartar as ' + state.session.length + ' página(s) desta digitalização?')) return;
    clearThumbs();
    state.session = [];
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
      if (state.identity) cancelIdentity(); else showTrayOrHome();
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
    $('#btnRedetect').addEventListener('click', () => {
      if (!state.current) return;
      const d = detect(state.current.img);
      state.current.quad = d.quad;
      state.current.candidates = d.candidates || [d.quad];
      state.current.auto = d.auto;
      $('#previewWrap').hidden = true;
      setReviewStatus(d.auto);
      drawReview();
      renderCandidates();
    });
    $('#btnCancelReview').addEventListener('click', cancelReview);

    $('#btnAddPage').addEventListener('click', () => startCamera());
    $('#btnGenerate').addEventListener('click', openSaveDialog);
    $('#btnDiscard').addEventListener('click', discardSession);
    $('#btnSaveConfirm').addEventListener('click', savePdf);
    $('#btnSaveCancel').addEventListener('click', closeSaveDialog);

    $('#importInput').addEventListener('change', (e) => {
      const files = Array.from(e.target.files || []).filter((f) => f.type.startsWith('image/'));
      e.target.value = '';
      if (!files.length) { toast('Selecione uma imagem.'); return; }
      state.importQueue.push(...files);
      processImportQueue();
    });

    $('#ocrToggle').addEventListener('change', (e) => { $('#ocrLang').disabled = !e.target.checked; });
    $('#btnVault').addEventListener('click', openVault);
    $('#btnSettings').addEventListener('click', openSettings);
    $('#btnSettingsBack').addEventListener('click', () => { show('home'); renderLibrary(); });
    $('#langSelect').addEventListener('change', (e) => applyLanguage(e.target.value));
    $('#btnRemoveAll').addEventListener('click', removeAllModels);
    $('#btnInstall').addEventListener('click', installApp);
    $('#autoCaptureToggle').addEventListener('change', (e) => localStorage.setItem('azure-scanner.autoCapture', e.target.checked ? 'on' : 'off'));
    $('#autoRotateToggle').addEventListener('change', (e) => localStorage.setItem('azure-scanner.autoRotate', e.target.checked ? 'on' : 'off'));
    $('#sharpenSelect').addEventListener('change', (e) => localStorage.setItem('azure-scanner.sharpen', e.target.value));
    $('#shutterToggle').addEventListener('change', (e) => localStorage.setItem('azure-scanner.shutterSound', e.target.checked ? 'on' : 'off'));
    $('#btnViewerClose').addEventListener('click', closeViewer);
    $('#btnTourNext').addEventListener('click', tourNext);
    $('#btnTourPrev').addEventListener('click', tourPrev);
    $('#btnProtection').addEventListener('click', changeProtection);
    $('#btnUndo').addEventListener('click', undoPage);
    $('#btnRotateL').addEventListener('click', () => rotateCurrent(-1));
    $('#btnRotateR').addEventListener('click', () => rotateCurrent(1));
    $('#skinToggle').addEventListener('change', (e) => localStorage.setItem('azure-scanner.removeSkin', e.target.checked ? 'on' : 'off'));
    $('#livePreviewToggle').addEventListener('change', (e) => localStorage.setItem('azure-scanner.livePreview', e.target.checked ? 'on' : 'off'));
    $('#brightRange').addEventListener('input', (e) => { if (state.current) { state.current.tone.b = +e.target.value; $('#previewWrap').hidden = true; } });
    $('#contrastRange').addEventListener('input', (e) => { if (state.current) { state.current.tone.c = +e.target.value; $('#previewWrap').hidden = true; } });
    $('#btnExport').addEventListener('click', exportData);
    $('#btnWipe').addEventListener('click', wipeAll);
    $('#termsCheck').addEventListener('change', (e) => { $('#btnTermsOk').disabled = !e.target.checked; });
    $('#btnTermsOk').addEventListener('click', acceptTerms);
    setupBackGesture();
    $('#btnIdentityNew').addEventListener('click', startIdentityCapture);
    $('#btnVaultLock').addEventListener('click', () => { lockVault(); toast('Cofre bloqueado.'); });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { stopCamera(); lockVault(); }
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

  async function requestPersistence() {
    try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (e) { /* opcional */ }
  }

  /* ---------- Preferências de qualidade ---------- */
  function autoCaptureOn() { return localStorage.getItem('azure-scanner.autoCapture') !== 'off'; }
  function autoRotateOn() { return localStorage.getItem('azure-scanner.autoRotate') !== 'off'; }
  function sharpenAmount() {
    const level = localStorage.getItem('azure-scanner.sharpen') || 'media';
    return { leve: 0.35, media: 0.6, forte: 1.0 }[level] || 0.6;
  }

  function loadQualitySettings() {
    $('#autoCaptureToggle').checked = autoCaptureOn();
    $('#autoRotateToggle').checked = autoRotateOn();
    $('#sharpenSelect').value = localStorage.getItem('azure-scanner.sharpen') || 'media';
    $('#shutterToggle').checked = localStorage.getItem('azure-scanner.shutterSound') === 'on';
    $('#livePreviewToggle').checked = livePreviewOn();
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
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstall = e;
    $('#btnInstall').hidden = false;
  });

  async function installApp() {
    if (!deferredInstall) return;
    deferredInstall.prompt();
    const choice = await deferredInstall.userChoice;
    if (choice && choice.outcome === 'accepted') toast(I18N.t('settings.installDone'));
    deferredInstall = null;
    $('#btnInstall').hidden = true;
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
  function rotateCurrent(dir) {
    const cur = state.current;
    if (!cur) return;
    cur.quad = Core.rotateQuad(cur.quad, cur.img.w, cur.img.h, dir);
    const r = Core.rotate90(cur.img.data, cur.img.w, cur.img.h, dir);
    cur.img = { data: r.data, w: r.w, h: r.h };
    cur.bitmap = canvasFromRGBA(cur.img);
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
    if (!$('#settings').hidden || !$('#vault').hidden) { show('home'); renderLibrary(); }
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

  async function exportData() {
    const docs = (await listDocs()).filter((d) => !d.deletedAt);
    if (!docs.length) { toast(I18N.t('settings.noData')); return; }
    const enc = new TextEncoder();
    const files = [], meta = [];
    let n = 0;
    for (const d of docs) {
      n++;
      const prefix = String(n).padStart(3, '0');
      if (d.kind === 'identity') {
        const name = prefix + ' - identidade.bin';
        files.push({ name, data: new Uint8Array(d.encrypted) });
        meta.push({ tipo: 'identidade (cifrado)', arquivo: name, criado: new Date(d.createdAt).toISOString() });
        continue;
      }
      const safe = String(d.name || 'documento').replace(/[\\/:*?"<>|]+/g, '_');
      const name = prefix + ' - ' + safe + '.pdf';
      files.push({ name, data: new Uint8Array(await d.pdf.arrayBuffer()) });
      meta.push({ tipo: 'documento', arquivo: name, nome: d.name, criado: new Date(d.createdAt).toISOString(),
        paginas: d.pageCount, pasta: d.folder || '', etiquetas: d.tags || [] });
    }
    files.push({ name: 'dados.json', data: enc.encode(JSON.stringify(meta, null, 2)) });
    const zip = Core.buildZip(files);
    const url = URL.createObjectURL(new Blob([zip], { type: 'application/zip' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'azure-scanner-dados.zip';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    toast(I18N.t('settings.exported'));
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
    state.vaultKey = null;
    state.identity = null;
    clearThumbs();
    toast(I18N.t('settings.wiped'));
    show('home');
    renderLibrary();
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
    if (!$('#vault').hidden) renderVault();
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

  async function openSettings() {
    show('settings');
    $('#appVersion').textContent = APP_INFO.version;
    $('#appBuild').textContent = APP_INFO.build;
    renderChangelog();
    renderCapabilities();
    fillLangSelect();
    updateModelsTotal();
    updateProtectionLabel();
    loadQualitySettings();
    renderTrash();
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
    purgeExpiredTrash().catch(() => {});
    if (!termsAccepted()) setTimeout(openTerms, 1300);
    else if (localStorage.getItem('azure-scanner.tourSeen') !== '1') setTimeout(openTour, 1300);
    requestPersistence();
    show('home');
    renderLibrary().catch(() => toast('Não foi possível abrir a biblioteca.'));
    renderOcrPanel();
  });
})();
