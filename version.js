/* Azure Scanner - versão do aplicativo (fonte única para a interface).
 * Ao publicar uma versão: alterar version/build/changelog AQUI e a constante VERSION em sw.js.
 * O script build.py confere se as duas são iguais antes de gerar o artefato. */
(function (root) {
  'use strict';
  const APP = {
    version: '1.5.0',
    build: '2026-11-28',
    changelog: [
      { version: '1.5.0', items: [
        'Qualidade: equilíbrio de branco pelo papel, nitidez com limiar (padrão média) e menos ruído.',
        'Correção automática da inclinação do texto, com opção para desligar.',
        'Captura automática quando a folha estiver parada, com opção para desligar.'
      ] },
      { version: '1.4.0', items: [
        'Novo layout: tema escuro profissional, botão grande de digitalizar na tela inicial e confirmação fixa na revisão.',
        'Captura com painel inferior: filtros, câmera, zoom e disparo grande ao alcance do polegar.'
      ] },
      { version: '1.3.2', items: [
        'Nomes das câmeras pelo tipo real (ângulo amplo, principal, aproximação, macro), em português.',
        'Mensagem de folha detectada removida: o aviso aparece só quando a folha não é encontrada.',
        'Filtro automático: remoção de ruído do sensor antes do ajuste de iluminação.'
      ] },
      { version: '1.3.1', items: [
        'Versão em HTML único: um arquivo que abre direto no Chrome, sem instalar nem publicar.',
        'Sem registro de service worker quando o app roda como arquivo local.'
      ] },
      { version: '1.3.0', items: [
        'Atualizações: os arquivos do app passam a vir da rede primeiro; o cache é só reserva offline.',
        'Aviso quando há uma versão nova, com botão para recarregar.',
        'Versão e histórico de mudanças em Configurações.',
        'Instalação do app pelo botão do Chrome e diagnóstico dos recursos do navegador.'
      ] },
      { version: '1.2.0', items: [
        'Captura em resolução total do sensor (quando o Chrome permite).',
        'Seleção de câmera (inclui macro e ultra-grande-angular, quando informadas), zoom e foco por toque.',
        'Guia de enquadramento sempre visível na câmera.'
      ] },
      { version: '1.1.0', items: [
        'Filtro Automático como padrão: correção de iluminação, papel branco e tinta reforçada.',
        'P&B com binarização adaptativa.',
        'Detecção do enquadramento ao vivo.'
      ] },
      { version: '1.0.2', items: ['Estrutura plana (sem subpastas) para publicação no GitHub Pages.'] }
    ]
  };
  root.AZURE_SCANNER_VERSION = APP;
  if (typeof module !== 'undefined' && module.exports) module.exports = APP;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this));
