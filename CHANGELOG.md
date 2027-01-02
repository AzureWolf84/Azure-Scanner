# Histórico de versões

## 1.62.0
- Placas em tempo real: em "Placas de veículos", o botão "Ler em tempo real" abre a câmera e reconhece a placa direto na imagem, sem tirar foto. Tudo no aparelho, sem internet.
- A placa só é confirmada quando a mesma leitura se repete em 3 dos últimos 6 quadros analisados, cada uma com confiança mínima. Enquanto lê, a placa ganha uma moldura amarela com a leitura e a contagem; ao confirmar, a moldura fica verde, o celular vibra e toca um bipe curto (o som pode ser desligado no botão "Som").
- Nada é salvo sozinho: "Usar esta placa" leva a leitura e o recorte para o formulário, onde você confere e salva marca, modelo, ano e cor; "Continuar lendo" segue para a próxima placa, sem confirmar a mesma de novo por 5 segundos.
- Bateria e aquecimento: no máximo 3 quadros analisados por segundo (menos se o aparelho for mais lento), quadro reduzido para 1280 px, uma só busca por quadro, pausa automática depois de 1 minuto sem placa e câmera desligada quando o app vai para segundo plano. Um toque na tela continua. Botão de lanterna quando a câmera tem.
- Limites: testado em navegador simulado com a câmera trocada por fotos de teste (confirmou a placa certa em 3 quadros e pausou sem placa); ainda não testado no celular. A análise roda na tela principal, então toques podem responder com pequeno atraso enquanto a câmera está aberta.

## 1.61.0
- Leitura de placas de veículos: novo botão "Ler placa de veículo" na tela inicial. Fotografe ou escolha uma foto da galeria; o app acha a placa e lê os caracteres no próprio aparelho, sem internet (detector YOLOv9 do open-image-models e leitor fast-plate-ocr, ambos MIT, rodando no ONNX Runtime que já vai com o app).
- Placas antigas (ABC-1234) e Mercosul (ABC1D23): a leitura escolhe letra ou número conforme a posição de cada formato, usando a probabilidade do próprio modelo (corrige O/0, I/1, B/8, S/5, Z/2). A faixa azul "BRASIL" na foto confirma o formato Mercosul quando os caracteres são ambíguos. Mostra a confiança, leituras alternativas e o equivalente no outro formato (regra oficial: 2º número vira letra, 0=A ... 9=J).
- Registro de placas: salve marca, modelo, ano, cor e uma observação digitados por você, com a miniatura da placa. Busca por placa (em qualquer dos dois formatos), marca, modelo ou cor, e planilha CSV. As placas entram no backup (ZIP ou .azb) e na restauração, sem sobrescrever as que já estão no aparelho.
- Consulta oficial opcional (desligada por padrão): o botão "Consultar no Sinesp Cidadão" copia a placa e abre o app gratuito do governo, onde você vê marca, modelo, ano e cor. O Azure Scanner não envia nada; não há API paga nem consulta automática.
- Limites: testado com 80 fotos sintéticas em dois lotes (placas desenhadas em foto real de carro e em fundos, com inclinação, desfoque e compressão), 80 de 80 lidas certas; ainda sem fotos reais de placas brasileiras nem teste no celular. Os modelos somam cerca de 13 MB, baixados uma vez e guardados para uso offline. Não funciona no HTML único.

## 1.60.1
- OCR e leitura de códigos não travam mais o salvamento: se o motor de reconhecimento não inicia em 60 s, ou uma página passa do limite (40 s + 15 s por megapixel, no máximo 300 s), o app encerra o motor, salva o PDF sem texto e avisa. As páginas seguintes não esperam de novo.
- A leitura de códigos de barras/QR devolve o controle ao navegador entre as tentativas e desiste de uma página após 25 s, em vez de congelar a tela.

## 1.60.0
- Meus arquivos do Azure Den: ao escolher um arquivo, o app também oferece os guardados no Den; ao baixar, oferece guardar uma cópia lá. Tudo fica no aparelho.

## 1.59.0
- Os 3 últimos documentos (nome, hora e páginas) podem aparecer no Azure Den, só com a sua permissão dada lá. Documentos de identidade ficam de fora e nada sai do aparelho.

## 1.58.0
- Boleto lido pelo código: a linha digitável (47 dígitos, bancário; 48 dígitos, conta de luz/água/telefone/tributo), o código de barras (44) e o QR Pix são lidos e só valem se os dígitos verificadores (módulos 10 e 11) ou o CRC16 do Pix conferirem. Uma leitura de OCR com um dígito errado é descartada, nunca vira valor.
- Do boleto bancário saem valor e vencimento (fator de vencimento, incluindo o reinício do ciclo em 22/02/2025, com o fator 1000). Da conta de concessionária sai o valor (identificador 6 ou 8); o vencimento só entra quando o campo livre traz uma data AAAAMMDD plausível, porque o padrão não obriga a informá-la. Do Pix sai o valor.
- No botão "Conta no Prosperity", valor e vencimento vêm preenchidos com a indicação "confirmado pelo código"; você ainda confere e pode corrigir. Valor confirmado e mantido entra como exato; o resto continua "estimado".
- Parcelas: se o texto traz "Parcela 3/12" (ou "3 de 12", "Prestação 3/12"), o app pergunta se gera também as parcelas seguintes (mesmo valor e dia, marcadas como estimadas) como uma série de parcelas do Prosperity, com os mesmos identificadores que o Prosperity usaria: reexportar não duplica.
- Carnê em lote: no modo Selecionar, o botão "Prosperity" gera todas as contas dos documentos selecionados num arquivo só. Em lote entra apenas o que tem valor e vencimento confirmados pelo código; nada é deduzido do texto. Se todas forem parcelas do mesmo carnê, oferece agrupar como série.
- Limites: testado contra vetores públicos, contra um oráculo independente (mais de 100 boletos gerados) e restaurando no Prosperity local; ainda sem amostras reais de todos os bancos e concessionárias. Boleto com valor em aberto (valor 0) deixa o valor para você digitar. O reinício do fator em 2025 é resolvido escolhendo a data mais próxima de hoje; um boleto vencido há mais de 12 anos seria lido errado.

## 1.57.0
- Conta no Prosperity: em documentos com texto reconhecido, o botão "Conta no Prosperity" sugere valor (linha com "total") e vencimento, deixa você corrigir os dois e o nome, e gera um arquivo .json que o "Restaurar backup" do Prosperity já aceita. Elimina a redigitação de boletos e contas.
- O arquivo leva só nome, valor, vencimento e uma nota; nada de PDF nem de texto reconhecido. O valor entra como "estimado" (o Prosperity pede para confirmar ao pagar). Não usa rede, login nem servidor, e não exige mudança no Prosperity.
- Cuidado: o identificador da conta é fixo para o mesmo documento e vencimento. Restaurar o mesmo arquivo de novo depois de marcar a conta como paga no Prosperity desfaz o pagamento; por isso o app avisa quando você exporta a mesma conta outra vez. Documentos com senha são recusados.

## 1.56.0
- Vencimento para o calendário: em documentos com texto reconhecido, o botão "Vencimento (.ics)" procura datas após "Vencimento", "Pagar até", "Data limite" ou "Validade", mostra a lista para você conferir e gera um arquivo .ics com eventos de dia inteiro e dois lembretes (véspera às 9h e no dia às 9h). Abra o arquivo no Google Agenda, Outlook ou Apple Calendário.
- O arquivo só contém o nome do documento e o tipo de data; nada do texto reconhecido sai do aparelho. Não há login, token nem servidor. Documentos com senha são recusados.
- Limite: depende do OCR e de uma heurística de palavras-chave (data na mesma linha ou na primeira linha não vazia seguinte); por isso a confirmação antes de gerar. Datas inexistentes (31/02) são descartadas.

## 1.55.0
- Pasta de sincronização (Chrome ou Edge no computador): em Configurações, escolha uma pasta que o Google Drive, Dropbox ou OneDrive do computador já sincroniza. Cada documento ganha o botão "Salvar na pasta", e há a opção de gravar sozinho cada PDF novo.
- Não usa login, token nem servidor: o app só escreve o arquivo e o cliente de sincronização do computador faz o resto. Nunca sobrescreve (se já existir, grava "Nome (2).pdf") e limpa nomes inválidos no Windows.
- Limites: não existe no Android (o navegador não oferece pasta); depois de reiniciar o navegador ele pode pedir a permissão de novo; "Apagar meus dados" não apaga o que já foi gravado na pasta.

## 1.54.0
- Política de segurança de conteúdo (CSP): o app só executa scripts da própria origem (sem eval e sem script embutido) e só se conecta às origens que já usava (Hugging Face e jsDelivr para modelos, GitHub para o modelo de fórmulas). Limita o estrago de uma eventual injeção de código, o que importa porque o app guarda CPF, CNPJ e notas fiscais.
- No HTML único, cada script embutido é autorizado pelo hash SHA-256 na própria política, gerado pelo build.
- Nada muda no uso. Se alguma função falhar depois desta versão, o console do navegador mostra "Refused to ..." com a origem bloqueada.

## 1.53.0
- Planilha da biblioteca (CSV): em Configurações exporta todos os documentos; no modo Selecionar, só os marcados. Colunas: nome, pasta, etiquetas, datas, CNPJ, CPF, placa, valor total e chave da NF-e.
- CNPJ e CPF só entram se os dígitos verificadores conferem; datas só se existem no calendário. O valor total é uma estimativa: só aparece quando há uma linha com "total" e um valor em reais.
- Documentos com senha saem sem campos extraídos. O CSV usa ponto e vírgula e UTF-8 com BOM (abre direto no Excel em português) e neutraliza fórmulas em células de texto.

## 1.52.0
- Tarja de dados pessoais: em cada documento, "Tarjar dados" procura CPF e CNPJ (validados pelos dígitos verificadores) e placas (antiga e Mercosul), mostra a lista para conferência e cobre os escolhidos com tarja preta.
- A tarja apaga os pixels da imagem e remove o texto reconhecido correspondente; o PDF novo é uma nova versão e o original é mantido (você decide se vai para a lixeira).
- Limites: só acha o que o OCR leu; nome, RG, endereço e telefone não são detectados. A chave da NF-e e os códigos lidos não vão para a versão tarjada.

## 1.51.0
- Juntar documentos já salvos: no modo Selecionar, marque 2 ou mais e toque em Juntar. As páginas, o texto reconhecido e a marca d\'água são reaproveitados sem refazer nada.
- Dividir um documento: informe intervalos (1-3, 4, 6-8) ou "todas". Páginas não citadas formam o último documento.
- Os originais vão para a lixeira por 30 dias; se algo falhar no meio, nada fica pela metade. PDFs com senha não podem ser juntados nem divididos.

## 1.50.0
- Atalhos no ícone do app (pressione e segure no Android): Digitalizar (abre a câmera com o último perfil), Importar imagem e Buscar documentos.
- O atalho Importar destaca o botão, porque o navegador só abre o seletor de arquivos com um toque seu.

## 1.49.0
- Proteção contra armazenamento cheio: antes de salvar, o app estima o espaço livre e bloqueia (sem gravar nada) ou pede confirmação quando o lote não cabe ou sobra pouco.
- Se o aparelho recusar a gravação no meio do lote, o que já entrou é desfeito e as páginas da sessão são mantidas para você tentar de novo.
- O app agora verifica se o navegador concedeu armazenamento persistente, mostra o resultado em Configurações e avisa uma vez quando não concedeu.

## 1.48.0
- Correção de segurança: o backup sem senha deixou de exportar páginas, miniatura, texto do OCR e códigos de documentos protegidos por senha; nesses casos só o PDF cifrado sai, e o app avisa.
- Backup cifrado: ao exportar, defina uma senha (mín. 8 caracteres) e o arquivo inteiro vira um .azb cifrado com AES-256-GCM (chave derivada por PBKDF2-SHA256, 600 mil iterações). Dentro dele vai tudo, inclusive os documentos protegidos.
- Restaurar abre .azb e .zip; para .azb pede a senha e recusa senha errada ou arquivo alterado. Sem a senha não há recuperação.

## 1.47.0
- Perfis de digitalização: em Configurações, crie perfis com modelo de nome (ex.: NF_{data}_{seq}), pasta, qualidade do PDF e modo de salvamento (um PDF ou um por página).
- Campos do nome: {data}, {hora}, {aaaa}, {mm}, {dd} e {seq} (contador de 3 dígitos por perfil). O contador só avança quando o documento é salvo com o nome sugerido, então editar o nome à mão não gasta número.
- No diálogo de salvar, escolher o perfil preenche nome, pasta, qualidade e modo; o último perfil usado é lembrado.

## 1.46.0
- Leitura de códigos ao salvar: código de barras (Code 128, EAN, ITF, Code 39), QR e Data Matrix das páginas são lidos e guardados no documento, com botão de copiar.
- Chave de acesso da NF-e/NFC-e: o app valida os 44 dígitos pelo dígito verificador (módulo 11) e mostra UF, mês/ano, CNPJ, número e série. Se o código não for lido, tenta achar a chave no texto do OCR.
- A busca da biblioteca encontra documentos pela chave (com ou sem espaços) e pelo conteúdo dos códigos. O backup preserva esses dados.
- No Android usa o leitor nativo do navegador; no PC, o ZXing embutido (Apache-2.0), sem rede. Pode ser desligado em Configurações.

## 1.45.0
- Receber pelo Compartilhar: com o app instalado no Android, o Azure Scanner aparece na lista "Compartilhar" da Galeria e de outros apps; as imagens enviadas abrem direto na revisão de página.
- Aceita até 30 imagens por vez (máx. 60 MB cada); outros tipos de arquivo são ignorados com aviso.

## 1.44.0
- Alerta de qualidade: ao confirmar uma página, o app mede a nitidez do texto e procura reflexo forte; se algo estiver ruim, pergunta se você quer refazer a foto antes de seguir.
- A medida de nitidez é independente da resolução e da cor do papel; folha em branco e modo "Restaurar foto" não geram alerta. Pode ser desligado em Configurações.

## 1.43.0
- Backup verificável: o ZIP exportado agora leva as páginas, a miniatura, o texto do OCR, a pasta e as etiquetas de cada documento, com um manifesto que guarda o SHA-256 de cada arquivo. Os PDFs continuam legíveis na raiz do ZIP.
- Novo botão "Restaurar backup (ZIP)" em Configurações: confere cada arquivo antes de gravar, recusa só o documento adulterado ou corrompido, nunca sobrescreve um documento que já existe no aparelho e grava tudo de uma vez.
- ZIPs gerados por versões anteriores também são aceitos (restaura só os PDFs, sem prova de integridade).
- Lembrete de backup: aviso discreto quando nunca houve backup (após 3 dias) ou o último tem mais de 14 dias.

## 1.42.0
- Fórmulas em LaTeX funcionam: o botão "Extrair fórmula (LaTeX)" reconhece a fórmula da página atual, com o modelo pix2tex (via RapidLatexOCR, licença MIT) executado no próprio aparelho.
- O modelo (cerca de 170 MiB) é baixado uma única vez, com aviso de tamanho antes de começar. Cada arquivo é conferido por SHA-256 antes de ser gravado; se a primeira fonte falhar, a segunda é usada.
- Resultado conferido contra o pacote oficial em Python: mesmo texto em todos os casos de teste, e o pré-processamento reproduz a reamostragem do Pillow.
- Memória: o redimensionador é descarregado antes de carregar o codificador.

## 1.41.0
- OCR funciona de verdade: os motores (Tesseract, Transformers.js, ONNX) agora vão junto com o app, em vez de depender de uma pasta que não estava publicada.
- Idiomas de OCR (Português e Inglês) instalam a partir do próprio app, sem depender de CDN; a internet só serve de reserva.
- Tradução corrigida: os modelos opus-mt-pt-en e opus-mt-en-pt não existem no Hugging Face. Passa a usar opus-mt-ROMANCE-en (PT→EN) e opus-mt-en-ROMANCE (EN→PT, saída em português do Brasil).
- O motor de tradução é um módulo ES e era carregado como script comum, então nunca iniciava; agora é carregado corretamente, com os arquivos WASM do próprio app.
- Fórmulas em LaTeX: o botão Baixar fica desativado com o aviso "Ainda não disponível nesta versão" enquanto não houver modelo publicado.

## 1.40.1
- Visualizar PDF funciona no celular: o app mostra as páginas em vez de depender do leitor de PDF do navegador. PDF com senha abre no leitor do aparelho.
- Digitalização atual reorganizada: miniatura maior, filtro ao lado, ações compactas; Gerar PDF em destaque.
- Detecção da folha em páginas com muito texto ou tabelas, que antes ficavam sem recorte.

## 1.40.0
- Cartão "Instale o Azure Scanner" na tela inicial, com botão Instalar; no iPhone mostra o passo a passo do Safari.
- O cartão some quando o app já está instalado; "Agora não" esconde por 14 dias.

## 1.39.7
- Barra superior: removida a listra vertical; as listras de luz seguem todas no mesmo ângulo diagonal.

## 1.39.6
- A faixa ilustrada (robô e título) agora é o próprio fundo da barra superior: sem emendas, com a onda branca como borda.

## 1.39.5
- Título ilustrado ocupando quase toda a largura do cabeçalho; botão Ajustes em bloco (ícone com rótulo embaixo).

## 1.39.4
- Título ilustrado maior e sem cortes; cabeçalho nas mesmas cores da imagem; botão Ajustes mais compacto.

## 1.39.3
- Cabeçalho com o título ilustrado (robô e "Azure Scanner") no lugar do nome em texto.

## 1.39.2
- Botão de configurações mais claro: ícone de engrenagem, rótulo "Ajustes", contorno branco e reação ao toque.

## 1.39.1
- Detalhes dourados trocados por branco: arco do cabeçalho, barras dos títulos, botão Nova digitalização, filtro ativo, etapas da revisão e disparador da câmera.

## 1.39.0
- Novo visual marinho e ouro: cabeçalho com arco dourado, cartões de vidro com borda azul luminosa e botões em pílula com brilho.
- Nova digitalização em dourado; Confirmar página em verde; filtro ativo em dourado.

## 1.38.1
- Remover dedos e mãos só age em manchas sólidas que entram pela borda da página; papel bege, cartões e fotos no documento não são mais manchados.
- A pré-visualização aplica a remoção de dedos, igual à página confirmada.

## 1.38.0
- Contorno da folha refinado na resolução real da foto (precisão de ~1 px, antes ~14 px em fotos de 12 MP).
- A foto capturada é sempre conferida: o contorno da câmera ao vivo vira só ponto de partida.
- Contorno com lado falso (linha de texto ou moldura interna) perde para um com bordas reais.
- Captura instantânea: a revisão abre na hora com o quadro do vídeo; a foto em resolução total chega em segundo plano e substitui o quadro.
- Captura automática mais rápida (6 leituras estáveis em vez de 8).

## 1.37.1
- Correções: a rotação da página só altera o contorno depois que a imagem gira; contornos alternativos giram junto com a imagem.
- Arrastar os cantos não é mais sobrescrito pela detecção automática que termina depois.
- Unir páginas agora preserva anotações, carimbos e assinaturas.
- PDF com senha (AES-256) declara cabeçalho PDF 2.0; falha do worker não quebra mais o fluxo da foto.
- Miniaturas da biblioteca não vazam mais memória; a opção de OCR respeita a escolha do usuário; a nitidez invalida o cache da página renderizada.

## 1.37.0
- Captura sem pausa: a foto fica no worker; pré-visualização, recorte, rotação e detecção são feitos fora da tela.
- Detecção da folha usa a foto guardada no worker, sem copiar a imagem inteira para a tela principal.

## 1.36.0
- Captura instantânea: a revisão abre já com a foto; os pixels só são lidos quando necessários, sem travar a tela após a foto.

## 1.35.0
- Tela inicial com cartão de destaque e engrenagem no cabeçalho; revisão com etapas numeradas ligadas por linha, como na referência.

## 1.34.0
- Telas alinhadas ao layout de referência aprovado (textos, títulos e hierarquia).
- README reescrito para o GitHub, incluído no ZIP.

## 1.33.0
- Captura mais rápida: a busca da folha usa miniatura de 720 px, copiando cerca de 1,5 MB em vez de cerca de 48 MB.

## 1.32.0
- Identidade visual Azul Abissal aplicada a todas as telas: fundo de grade de luz, painéis em vidro, botões com brilho.

## 1.31.0
- Sinalização na revisão: três passos numerados, ícones nos botões e rótulo Mais opções, sem nada sobre a foto.

## 1.30.3
- Revisão simplificada: nada fica sobre a foto; cabeçalho com Cancelar, botões maiores e textos curtos.

## 1.30.2
- Revisão reorganizada: foto fixa no alto e folha de controles com rolagem própria. Deslizar nos controles não mexe mais na foto nem na página.

## 1.30.1
- Foto da revisão ampliada: ocupa a largura da tela e cerca de 70% da altura.

## 1.30.0
- Tela de revisão reorganizada: foto em destaque, filtros em faixa, ajustes recolhíveis e ações fixas no rodapé.

## 1.29.0
- Tela de abertura com fundo de escaneamento azul e a versão do app.

## 1.28.0
- Cor original passa a ser o filtro padrão recomendado.

## 1.27.0
- Desempenho: equilíbrio de branco por histograma (cerca de 2,5x mais rápido) e remoção de pontos sem ordenação completa.

## 1.26.1
- Tradução: mensagens de erro claras, separando motor ausente (pasta vendor) de falha de conexão com o Hugging Face.

## 1.26.0
- Carimbos e assinatura inseridos podem ser arrastados na página; assinatura vira um item único.

## 1.25.0
- Configurações mostram quanto os documentos ocupam e o total usado pelo app.

## 1.24.0
- Varredura final: removidas funções e textos sem uso.

## 1.23.0
- Imprimir documentos da biblioteca: novos documentos guardam as imagens tratadas; documentos antigos usam o visualizador.

## 1.22.0
- Frente e verso: junta duas páginas da bandeja numa única folha, uma em cima da outra.

## 1.21.0
- Carimbos de texto nas anotações (ex.: APROVADO, RECEBIDO), com cor e posição centralizada.

## 1.20.0
- Assinatura reutilizável: desenhe, salve no aparelho e insira em qualquer página, no canto inferior direito.

## 1.19.0
- Anotação à mão livre em cada página (cores, desfazer e limpar), incluída no PDF e na impressão.

## 1.18.0
- Retomada da digitalização: as páginas em andamento são gravadas a cada mudança e podem ser recuperadas se o app fechar.

## 1.17.0
- Opção Imprimir depois de salvar: imprime as páginas tratadas por uma página oculta de impressão.

## 1.16.0
- Senha opcional por documento ao salvar o PDF, com criptografia AES-256 (PDF 2.0).
- Permissões do PDF liberadas; a senha é a única barreira de abertura.

## 1.15.0
- Etapa 4 (3 de 3, parte 1): marca d\'água nas páginas do PDF, configurável em Configurações.

## 1.14.0
- Etapa 4 (2 de 3): seleção múltipla na biblioteca, com organização e envio para a lixeira em lote.

## 1.13.0
- Etapa 4 (1 de 3): reordenar páginas arrastando pela alça na bandeja da digitalização.

## 1.12.0
- Análise da câmera ao vivo (contorno e prévia tratada) roda no worker; a tela não trava durante o enquadramento.

## 1.11.0
- Processamento pesado (busca da folha, recorte, correção de inclinação, tratamento de página) roda em segundo plano, sem travar a tela.
- A revisão abre na hora; o contorno da folha chega logo em seguida.

## 1.10.0
- Removido o cofre de documentos de identidade (senha e biometria).
- Documentos de identidade gravados em versões anteriores são apagados ao abrir o app.

## 1.9.0
- Nova tela de captura em tela cheia: preview total, filtros sobre a imagem, zoom na borda e captura na base.

## 1.8.6
- Prévia ao vivo segue o filtro escolhido: com Cor original, mostra a imagem sem tratamento.
- Detecção ao vivo mais leve (uma passagem por quadro).

## 1.8.5
- Captura com menos cópias de imagem (mais leve no momento da foto); recorte final até 3500 px.
- Preview da câmera ocupa o espaço disponível, sem o painel cobrindo a imagem.
- Revisão mostra os outros contornos encontrados para troca por toque.

## 1.8.4
- Detector separa objetos: guarda todos os contornos plausíveis; o principal continua sendo o de maior pontuação, com ajuste manual dos cantos.

## 1.8.3
- Detecção descarta contornos que encostam na borda da foto.

## 1.8.2
- Detecção testa a imagem com e sem correção de iluminação e escolhe o melhor contorno (sombras fortes passam a ser tratadas).

## 1.8.1
- Detecção rejeita regiões sem borda real (parede, mesa com pouco contraste) e formas que não são retangulares.

## 1.8.0
- Pré-visualização tratada em tempo real na câmera, como o CamScanner (ativável em Configurações).
- Ajustes de brilho e contraste na revisão de cada página.

## 1.7.1
- Área da câmera ocupa a maior parte da tela; controles compactados.
- Botões para girar a foto 90 graus após a captura; os cantos da folha acompanham a imagem.

## 1.7.0
- Qualidade do PDF: Leve (para e-mail), Padrão e Impressão.
- Recorte automático de margens escuras e remoção opcional de dedos e mãos.
- Miniaturas da primeira página na biblioteca.
- Lixeira por 30 dias, com restaurar e excluir definitivamente.
- Lupa ao ajustar os cantos, botão de desfazer a última página e gesto de voltar pela borda.
- Alvos de toque de pelo menos 48 px.
- Termo de uso e privacidade no primeiro acesso.
- Exportar todos os dados em ZIP e apagar todos os dados do aparelho.

## 1.6.0
- Detecção de folhas e caixas por bordas e linhas, com validação de suporte de borda e sem confundir a borda da imagem.
- Tela de abertura com o ícone e tour de três passos na primeira abertura.
- Visualizar o PDF dentro do app.
- Retorno de vibração na captura e som do obturador opcional.
- Correção: o plano de fundo agora aparece.
- Lista de testes em aparelho (TESTES-APARELHO.md).

## 1.5.1
- Nova identidade visual: ícone do app na barra superior e no instalável, e plano de fundo na tela.
- Imagens embutidas no HTML único, sem arquivos externos.

## 1.5.0
- Qualidade: equilíbrio de branco pelo papel, nitidez com limiar (padrão média) e menos ruído.
- Correção automática da inclinação do texto, com opção para desligar.
- Captura automática quando a folha estiver parada, com opção para desligar.

## 1.4.0
- Novo layout: tema escuro profissional, botão grande de digitalizar na tela inicial e confirmação fixa na revisão.
- Captura com painel inferior: filtros, câmera, zoom e disparo grande ao alcance do polegar.

## 1.3.2
- Nomes das câmeras pelo tipo real (ângulo amplo, principal, aproximação, macro), em português.
- Mensagem de folha detectada removida: o aviso aparece só quando a folha não é encontrada.
- Filtro automático: remoção de ruído do sensor antes do ajuste de iluminação.

## 1.3.1
- Versão em HTML único: um arquivo que abre direto no Chrome, sem instalar nem publicar.
- Sem registro de service worker quando o app roda como arquivo local.

## 1.3.0
- Atualizações: os arquivos do app passam a vir da rede primeiro; o cache é só reserva offline.
- Aviso quando há uma versão nova, com botão para recarregar.
- Versão e histórico de mudanças em Configurações.
- Instalação do app pelo botão do Chrome e diagnóstico dos recursos do navegador.

## 1.2.0
- Captura em resolução total do sensor (quando o Chrome permite).
- Seleção de câmera (inclui macro e ultra-grande-angular, quando informadas), zoom e foco por toque.
- Guia de enquadramento sempre visível na câmera.

## 1.1.0
- Filtro Automático como padrão: correção de iluminação, papel branco e tinta reforçada.
- P&B com binarização adaptativa.
- Detecção do enquadramento ao vivo.

## 1.0.2
- Estrutura plana (sem subpastas) para publicação no GitHub Pages.
