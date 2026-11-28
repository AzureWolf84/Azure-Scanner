# Azure Scanner (Etapa 5)

Web app (PWA) offline para digitalizar documentos com a câmera traseira do Android e salvar em PDF.

## Como executar
- Sirva a pasta por HTTPS (ou em http://localhost). A câmera exige contexto seguro.
- Exemplo local: `python3 -m http.server 8080` e abra http://localhost:8080 no Chrome.
- No Chrome do Android, use "Instalar app" para usar offline.

## Recursos
- Captura pela câmera traseira, detecção automática das bordas e ajuste manual dos cantos.
- Filtros: cor original, cinza, preto e branco e contraste. Pré-visualização antes de confirmar.
- Borracha inteligente: remove sombras e manchas de fundo (ativável por página).
- Modo lote: volta à câmera automaticamente após cada página.
- Sessão editável: reordenar, remover e alterar filtro e borracha por página.
- Biblioteca: busca, pastas, etiquetas, renomear, compartilhar e excluir (com confirmação).
- PDF de várias páginas ou uma página por arquivo, escolhido a cada vez.
- OCR offline: PDF pesquisável (camada de texto invisível), texto reconhecido na biblioteca, cópia e busca.
- Idiomas (português e inglês) baixados uma vez, guardados no cache do aparelho e removíveis.
- Restauração de foto (clássica, offline): equilíbrio de branco, remoção de poeira, níveis e nitidez. Ativável na revisão e por página.
- Livro aberto: divide a página dupla pela lombada detectada em duas páginas.
- Fórmulas em LaTeX: na revisão de uma página, "Extrair fórmula (LaTeX)" reconhece a área recortada e mostra o código LaTeX, copiável. Modelo: pix2tex (LaTeX-OCR, licença MIT), executado com onnxruntime-web.
- Tradução offline Português ↔ Inglês (Opus-MT com Transformers.js). Os pares são instalados na tela inicial, em "Reconhecimento de texto (OCR)", e a tradução é feita no documento com texto reconhecido.
- Cofre de documentos de identidade: frente e verso em uma página, cifrados (AES-GCM), liberados por biometria do aparelho (WebAuthn com PRF) ou por senha, opcional. Bloqueio automático ao sair do app. Sem OCR e sem guardar as capturas originais.

## Instalação do OCR e da tradução (uma vez, com internet)
1. Rode `./fetch-vendor.sh` na pasta do projeto. Ele baixa os motores Tesseract.js, Transformers.js e onnxruntime-web para a mesma pasta. Todos os arquivos ficam juntos, sem subpastas.
2. Sirva o app por HTTPS ou localhost.
3. Na tela inicial, abra "Reconhecimento de texto (OCR)" e baixe os idiomas desejados.

## Documentos de identidade: proteção e LGPD
- A proteção é opcional. Na primeira abertura do cofre, o usuário escolhe biometria do aparelho ou senha.
- A senha tem no mínimo 8 caracteres. Ela não é guardada: a chave é derivada com PBKDF2-SHA256 (600 mil iterações) e conferida por um verificador cifrado.
- Sem a senha, os documentos não podem ser recuperados, nem pelo app nem por suporte. A tela informa isso.
- Em Configurações, é possível trocar o método. Os documentos são recifrados com a nova chave. Se algo falhar, os registros originais são restaurados.
- Consentimento: por decisão do cliente, o app não coleta consentimento específico para documentos de identidade. O usuário decide se guarda e como protege.

## Documentos de identidade: requisitos
- HTTPS (ou localhost), Chrome atualizado no Android, com tela de bloqueio configurada (biometria ou PIN).
- O aparelho precisa oferecer a extensão WebAuthn PRF. Sem ela, o app não guarda documentos de identidade e informa o motivo.
- Não há servidor: a proteção depende do sistema operacional e da chave PRF. Quem obtiver o aparelho desbloqueado e o app aberto ainda tem acesso ao cofre enquanto ele estiver aberto.

## Pendente (Etapa 5): publicação dos modelos
- Fórmulas: o modelo pix2tex precisa ser convertido para ONNX e publicado com um `manifest.json` (tamanho de entrada, média e desvio, tokens especiais, limite de tamanho, arquivos e vocabulário). Enquanto `Latex.BASE` (em latex.js) estiver vazio, o app recusa a instalação e informa o motivo. Não há modelo funcional até essa publicação.
- Fórmulas: os nomes de entrada e saída do modelo ONNX (`inputNames`/`outputNames`) e o formato dos logits precisam ser validados com o modelo real.
- Tradução: caminhos dos modelos (Hugging Face) e versão do Transformers.js confirmados pelo cliente. A execução no aparelho ainda precisa ser testada.
- Os motores reais (Transformers.js e onnxruntime-web) não foram executados no ambiente de desenvolvimento. Os testes usam dependências simuladas.

## Testes
- `node core.test.js`: núcleo (limiar, cantos, homografia, retificação, PDF/xref).
- `node pipeline.test.js`: fluxo ponta a ponta com foto simulada inclinada.
- `node stage2.test.js`: filtros (P&B, cinza, cor, contraste) e borracha de sombras.
- `node stage3.test.js`: camada de texto do PDF, normalização do OCR, gerenciador de idiomas e sessão do motor (com dependências simuladas).
- `node stage5.test.js`: restauração (cor, poeira, níveis, nitidez) e divisão de página dupla.
- `node latex.test.js`: manifesto, pré-processamento, decodificação gulosa, montagem do LaTeX, reconhecimento simulado e instalação atômica.
- `node stage5b.test.js`: tradução (divisão em trechos, instalação atômica, remoção, ordem e pipeline simulado).
- `node stage4.test.js`: cifragem AES-GCM, empacotamento, fluxo WebAuthn simulado (opções exigidas, erro sem PRF, cancelamentos) e composição frente e verso.

## Limitações conhecidas
- O OCR real (motor Tesseract e download dos idiomas) depende de internet na instalação e não foi executado no ambiente de desenvolvimento. Os testes cobrem a integração com dependências simuladas.
- A precisão do OCR varia com a qualidade da imagem. Documentos com pouco contraste podem sair com erros.
- Os PDFs com OCR usam fonte Helvetica; caracteres fora do alfabeto latino são substituídos por "?" na camada de texto (a imagem continua íntegra).
- Detecção automática funciona melhor com folha clara sobre fundo escuro. Nos demais casos, o ajuste manual dos cantos é usado.
- A borracha é automática (sombras e manchas). Não há pincel de apagamento manual.
- Pastas e etiquetas são editadas por diálogos simples do navegador.
- A restauração e a divisão de livro são algoritmos clássicos. Não substituem restauração por IA em fotos muito danificadas.
- A divisão de livro não corrige a curvatura da lombada (dewarping). Para isso, é preciso um algoritmo mais complexo.
- O fluxo biométrico real (WebAuthn/PRF) não pôde ser executado no ambiente de desenvolvimento. Os testes simulam o autenticador.
- Documentos de identidade ficam cifrados, mas data e número de registros continuam visíveis no armazenamento local.
- Ao sair do app (troca de aba, aplicativo em segundo plano), o cofre é bloqueado e a chave é descartada.
- Interface apenas em português (idiomas são a Etapa 6).
