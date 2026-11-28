/* Azure Scanner - idiomas da interface (Etapa 6): português (Brasil) e inglês.
 * Chaves únicas nos dois dicionários. Textos ausentes caem para português. */
(function (root) {
  'use strict';

  const I18N = {};
  const STORAGE_KEY = 'azure-scanner.lang';

  I18N.DICT = {
    'pt-BR': {
      'app.brand': 'Azure Scanner',
      'doc.recognized': 'Texto reconhecido',
      'btn.new': 'Nova digitalização',
      'btn.import': 'Importar imagem',
      'btn.vault': 'Documentos de identidade 🔒',
      'btn.settings': 'Configurações',
      'btn.capture': 'Capturar',
      'btn.cancel': 'Cancelar',
      'btn.preview': 'Pré-visualizar',
      'btn.formula': 'Extrair fórmula (LaTeX)',
      'btn.copyLatex': 'Copiar LaTeX',
      'btn.confirmPage': 'Confirmar página',
      'btn.redetect': 'Refazer detecção',
      'btn.addPage': 'Adicionar página',
      'btn.generate': 'Gerar PDF',
      'btn.discard': 'Descartar',
      'btn.save': 'Salvar',
      'btn.back': 'Voltar',
      'btn.lock': 'Bloquear cofre',
      'btn.newIdentity': 'Novo documento de identidade',
      'btn.open': 'Abrir',
      'btn.download': 'Baixar',
      'btn.copyText': 'Copiar texto',
      'btn.share': 'Compartilhar',
      'btn.rename': 'Renomear',
      'btn.organize': 'Pasta e etiquetas',
      'btn.delete': 'Excluir',
      'btn.install': 'Baixar',
      'btn.remove': 'Remover',
      'btn.translate': 'Traduzir',
      'btn.removeAll': 'Remover todos os modelos',
      'status.installed': 'Instalado',
      'status.notInstalled': 'Não instalado',
      'status.downloading': 'Baixando…',
      'home.library': 'Meus documentos',
      'home.empty': 'Nenhum documento ainda. Toque em "Nova digitalização".',
      'home.emptyFilter': 'Nenhum documento corresponde à busca ou pasta.',
      'home.search': 'Buscar por nome, pasta ou etiqueta',
      'home.allFolders': 'Todas as pastas',
      'ocr.title': 'Reconhecimento de texto (OCR)',
      'ocr.desc': 'Os idiomas são baixados uma vez e funcionam offline. Permitem pesquisar e copiar o texto dos PDFs.',
      'ocr.translation': 'Tradução',
      'ocr.formulas': 'Fórmulas em LaTeX',
      'camera.hint': 'Enquadre a folha inteira dentro da tela.',
      'camera.hintIdentity': 'Digitalize a {side} do documento, com as bordas visíveis.',
      'camera.front': 'frente',
      'camera.back': 'verso',
      'camera.batch': 'Modo lote (volta à câmera após cada página)',
      'review.drag': 'Arraste os quatro pontos para ajustar as bordas.',
      'review.detected': 'Folha detectada automaticamente. Ajuste os cantos se necessário.',
      'review.notDetected': 'Não detectei a folha com segurança. Ajuste os cantos manualmente.',
      'review.filter': 'Filtro',
      'filter.original': 'Cor original',
      'filter.gray': 'Cinza',
      'filter.bw': 'Preto e branco',
      'filter.contrast': 'Contraste',
      'review.shadow': 'Borracha inteligente (remover sombras e manchas)',
      'review.restore': 'Restaurar foto (poeira, cor e nitidez)',
      'review.book': 'Livro aberto (dividir página dupla em duas páginas)',
      'review.latexTitle': 'Fórmula em LaTeX',
      'tray.title': 'Digitalização atual',
      'tray.empty': 'Nenhuma página ainda.',
      'tray.pages1': '{n} página nesta digitalização.',
      'tray.pagesN': '{n} páginas nesta digitalização.',
      'page.title': 'Página {n}',
      'page.restore': 'Restaurar',
      'page.noRestore': 'Sem restauração',
      'page.border': 'Borracha',
      'page.noBorder': 'Sem borracha',
      'page.up': 'Subir',
      'page.down': 'Descer',
      'page.remove': 'Remover',
      'save.title': 'Salvar PDF',
      'save.name': 'Nome do documento',
      'save.folder': 'Pasta (opcional)',
      'save.ocrLegend': 'Reconhecer texto (OCR)',
      'save.ocrToggle': 'Tornar o PDF pesquisável',
      'save.ocrLang': 'Idioma do texto',
      'save.format': 'Formato',
      'save.multi': 'Várias páginas em um único PDF',
      'save.single': 'Uma página por PDF',
      'vault.desc': 'Documentos cifrados. Só aparecem após desbloqueio (biometria ou senha) e são bloqueados ao sair do app.',
      'vault.empty': 'Nenhum documento de identidade guardado.',
      'vault.unreadable': 'Registro não pode ser aberto',
      'vault.meta': 'frente e verso em uma página',
      'translate.title': 'Traduzir texto (offline)',
      'settings.title': 'Configurações',
      'settings.language': 'Idioma',
      'settings.models': 'Modelos offline',
      'settings.modelsUsed': 'Espaço usado pelos modelos',
      'settings.modelsHint': 'Gerencie os modelos em "Reconhecimento de texto (OCR)" na tela inicial.',
      'settings.about': 'Sobre',
      'settings.version': 'Versão',
      'settings.privacy': 'Seus documentos ficam somente neste aparelho. Nenhum dado é enviado a servidores.',
      'settings.license': 'Modelos: Tesseract.js (Apache-2.0), Opus-MT (CC-BY-4.0), pix2tex (MIT).',
      'settings.back': 'Voltar',
      'settings.removeAllConfirm': 'Remover todos os modelos do aparelho? Os idiomas poderão ser baixados de novo.',
      'settings.removedAll': 'Modelos removidos.',
      'save.ocrHint': 'Nenhum idioma instalado. Baixe em "Reconhecimento de texto (OCR)" na tela inicial.',
      'btn.continue': 'Continuar',
      'btn.confirm': 'Confirmar',
      'btn.changeProtection': 'Alterar proteção',
      'vault.methodTitle': 'Proteger documentos de identidade',
      'vault.methodDesc': 'A proteção é opcional. Escolha como liberar o cofre; você pode alterá-la depois em Configurações.',
      'vault.method.biometric': 'Biometria do aparelho',
      'vault.method.password': 'Senha',
      'vault.passwordSetupTitle': 'Criar senha do cofre',
      'vault.passwordUnlockTitle': 'Digite a senha do cofre',
      'vault.password': 'Senha',
      'vault.passwordConfirm': 'Confirmar senha',
      'vault.passwordHint': 'Mínimo de 8 caracteres. A senha não é guardada no aparelho. Sem ela, os documentos não podem ser abertos, nem pelo app nem por suporte.',
      'vault.passwordShort': 'A senha precisa ter pelo menos 8 caracteres.',
      'vault.passwordMismatch': 'As senhas não coincidem.',
      'vault.passwordRequired': 'Digite a senha.',
      'vault.passwordWrong': 'Senha incorreta.',
      'vault.verifying': 'Verificando a senha…',
      'vault.noBiometric': 'Este aparelho não oferece biometria. Escolha senha.',
      'vault.protectionChanged': 'Proteção dos documentos atualizada.',
      'vault.protectionFailed': 'Não foi possível alterar a proteção. Nada foi alterado.',
      'settings.protection': 'Proteção dos documentos de identidade',
      'settings.current': 'Atual',
      'protection.biometric': 'Biometria',
      'protection.password': 'Senha',
      'protection.none': 'Não configurada',
      'filter.auto': 'Automático (recomendado)',
      'camera.searching': 'Procurando a folha…',
      'camera.detected': 'Folha encontrada. Toque em Capturar.',
      'camera.select': 'Câmera',
      'camera.zoom': 'Zoom',
      'camera.macro': 'macro',
      'camera.unsupported': 'Recurso não disponível neste aparelho.',
      'camera.focusUnavailable': 'Foco por toque não disponível neste aparelho.'
    },
    'en': {
      'app.brand': 'Azure Scanner',
      'doc.recognized': 'Recognised text',
      'btn.new': 'New scan',
      'btn.import': 'Import image',
      'btn.vault': 'ID documents 🔒',
      'btn.settings': 'Settings',
      'btn.capture': 'Capture',
      'btn.cancel': 'Cancel',
      'btn.preview': 'Preview',
      'btn.formula': 'Extract formula (LaTeX)',
      'btn.copyLatex': 'Copy LaTeX',
      'btn.confirmPage': 'Confirm page',
      'btn.redetect': 'Detect again',
      'btn.addPage': 'Add page',
      'btn.generate': 'Generate PDF',
      'btn.discard': 'Discard',
      'btn.save': 'Save',
      'btn.back': 'Back',
      'btn.lock': 'Lock vault',
      'btn.newIdentity': 'New ID document',
      'btn.open': 'Open',
      'btn.download': 'Download',
      'btn.copyText': 'Copy text',
      'btn.share': 'Share',
      'btn.rename': 'Rename',
      'btn.organize': 'Folder and tags',
      'btn.delete': 'Delete',
      'btn.install': 'Download',
      'btn.remove': 'Remove',
      'btn.translate': 'Translate',
      'btn.removeAll': 'Remove all models',
      'status.installed': 'Installed',
      'status.notInstalled': 'Not installed',
      'status.downloading': 'Downloading…',
      'home.library': 'My documents',
      'home.empty': 'No documents yet. Tap "New scan".',
      'home.emptyFilter': 'No documents match the search or folder.',
      'home.search': 'Search by name, folder or tag',
      'home.allFolders': 'All folders',
      'ocr.title': 'Text recognition (OCR)',
      'ocr.desc': 'Languages are downloaded once and work offline. They make PDF text searchable and copyable.',
      'ocr.translation': 'Translation',
      'ocr.formulas': 'LaTeX formulas',
      'camera.hint': 'Frame the whole sheet inside the screen.',
      'camera.hintIdentity': 'Scan the {side} of the document, with the edges visible.',
      'camera.front': 'front',
      'camera.back': 'back',
      'camera.batch': 'Batch mode (returns to camera after each page)',
      'review.drag': 'Drag the four points to adjust the edges.',
      'review.detected': 'Sheet detected automatically. Adjust the corners if needed.',
      'review.notDetected': 'Could not detect the sheet reliably. Adjust the corners manually.',
      'review.filter': 'Filter',
      'filter.original': 'Original colour',
      'filter.gray': 'Grayscale',
      'filter.bw': 'Black and white',
      'filter.contrast': 'Contrast',
      'review.shadow': 'Smart eraser (remove shadows and stains)',
      'review.restore': 'Restore photo (dust, colour and sharpness)',
      'review.book': 'Open book (split two-page spread into two pages)',
      'review.latexTitle': 'LaTeX formula',
      'tray.title': 'Current scan',
      'tray.empty': 'No pages yet.',
      'tray.pages1': '{n} page in this scan.',
      'tray.pagesN': '{n} pages in this scan.',
      'page.title': 'Page {n}',
      'page.restore': 'Restore',
      'page.noRestore': 'No restoration',
      'page.border': 'Eraser',
      'page.noBorder': 'No eraser',
      'page.up': 'Up',
      'page.down': 'Down',
      'page.remove': 'Remove',
      'save.title': 'Save PDF',
      'save.name': 'Document name',
      'save.folder': 'Folder (optional)',
      'save.ocrLegend': 'Recognise text (OCR)',
      'save.ocrToggle': 'Make the PDF searchable',
      'save.ocrLang': 'Text language',
      'save.format': 'Format',
      'save.multi': 'Several pages in one PDF',
      'save.single': 'One page per PDF',
      'vault.desc': 'Encrypted documents. Shown only after unlocking (biometrics or password) and locked when you leave the app.',
      'vault.empty': 'No ID documents stored.',
      'vault.unreadable': 'Record cannot be opened',
      'vault.meta': 'front and back on one page',
      'translate.title': 'Translate text (offline)',
      'settings.title': 'Settings',
      'settings.language': 'Language',
      'settings.models': 'Offline models',
      'settings.modelsUsed': 'Space used by models',
      'settings.modelsHint': 'Manage models in "Text recognition (OCR)" on the home screen.',
      'settings.about': 'About',
      'settings.version': 'Version',
      'settings.privacy': 'Your documents stay only on this device. No data is sent to servers.',
      'settings.license': 'Models: Tesseract.js (Apache-2.0), Opus-MT (CC-BY-4.0), pix2tex (MIT).',
      'settings.back': 'Back',
      'settings.removeAllConfirm': 'Remove all models from this device? Languages can be downloaded again.',
      'settings.removedAll': 'Models removed.',
      'save.ocrHint': 'No language installed. Download one in "Text recognition (OCR)" on the home screen.',
      'btn.continue': 'Continue',
      'btn.confirm': 'Confirm',
      'btn.changeProtection': 'Change protection',
      'vault.methodTitle': 'Protect ID documents',
      'vault.methodDesc': 'Protection is optional. Choose how to unlock the vault; you can change it later in Settings.',
      'vault.method.biometric': 'Device biometrics',
      'vault.method.password': 'Password',
      'vault.passwordSetupTitle': 'Create vault password',
      'vault.passwordUnlockTitle': 'Enter vault password',
      'vault.password': 'Password',
      'vault.passwordConfirm': 'Confirm password',
      'vault.passwordHint': 'Minimum 8 characters. The password is not stored on the device. Without it, documents cannot be opened, by the app or by support.',
      'vault.passwordShort': 'The password must have at least 8 characters.',
      'vault.passwordMismatch': 'Passwords do not match.',
      'vault.passwordRequired': 'Enter the password.',
      'vault.passwordWrong': 'Incorrect password.',
      'vault.verifying': 'Checking password…',
      'vault.noBiometric': 'This device has no biometrics. Choose password.',
      'vault.protectionChanged': 'ID document protection updated.',
      'vault.protectionFailed': 'Could not change protection. Nothing was changed.',
      'settings.protection': 'ID document protection',
      'settings.current': 'Current',
      'protection.biometric': 'Biometrics',
      'protection.password': 'Password',
      'protection.none': 'Not set',
      'filter.auto': 'Automatic (recommended)',
      'camera.searching': 'Looking for the sheet…',
      'camera.detected': 'Sheet found. Tap Capture.',
      'camera.select': 'Camera',
      'camera.zoom': 'Zoom',
      'camera.macro': 'macro',
      'camera.unsupported': 'Feature not available on this device.',
      'camera.focusUnavailable': 'Tap-to-focus is not available on this device.'
    }
  };

  I18N.LANGS = { 'pt-BR': 'Português (Brasil)', 'en': 'English' };

  let current = 'pt-BR';

  I18N.detect = (nav) => {
    const n = nav || (typeof navigator !== 'undefined' ? navigator : {});
    const l = String(n.language || 'pt-BR');
    return /^en/i.test(l) ? 'en' : 'pt-BR';
  };

  I18N.getLang = () => current;

  I18N.setLang = (lang, storage) => {
    if (!I18N.DICT[lang]) lang = 'pt-BR';
    current = lang;
    try { if (storage) storage.setItem(STORAGE_KEY, lang); } catch (e) { /* armazenamento indisponível */ }
    return current;
  };

  I18N.loadLang = (storage, nav) => {
    let saved = null;
    try { saved = storage ? storage.getItem(STORAGE_KEY) : null; } catch (e) { saved = null; }
    return I18N.setLang(saved && I18N.DICT[saved] ? saved : I18N.detect(nav), null);
  };

  /** Texto na língua atual, com fallback em português e substituição de {variáveis}. */
  I18N.t = (key, vars) => {
    const dict = I18N.DICT[current] || {};
    let s = dict[key];
    if (s === undefined) s = I18N.DICT['pt-BR'][key];
    if (s === undefined) return key;
    if (vars) s = s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] !== undefined ? vars[k] : '{' + k + '}'));
    return s;
  };

  /** Aplica traduções aos elementos com data-i18n (texto), data-i18n-attr (placeholder, aria-label...). */
  I18N.apply = (doc) => {
    doc = doc || (typeof document !== 'undefined' ? document : null);
    if (!doc) return;
    doc.documentElement.lang = current;
    doc.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = I18N.t(el.getAttribute('data-i18n')); });
    doc.querySelectorAll('[data-i18n-attr]').forEach((el) => {
      const [attr, key] = el.getAttribute('data-i18n-attr').split(':');
      el.setAttribute(attr, I18N.t(key));
    });
  };

  root.I18N = I18N;
  if (typeof module !== 'undefined' && module.exports) module.exports = I18N;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this));
