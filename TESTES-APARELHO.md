# Testes em aparelho (checklist)

Execute em pelo menos três celulares de faixas de preço diferentes, com Chrome atualizado.
Para cada item, anote o aparelho, a versão do app (Configurações) e o resultado.

## Instalação e atualização
- [ ] Abrir o HTML único no Chrome e o PWA publicado (HTTPS).
- [ ] A tela de abertura com o ícone aparece e some sozinha.
- [ ] O tour da primeira abertura aparece uma vez e não volta depois.
- [ ] O botão "Instalar o app" aparece e instala.
- [ ] Após publicar uma versão nova, o aviso de atualização aparece.

## Câmera
- [ ] A lista mostra os tipos de câmera (principal, ângulo amplo, aproximação, macro, frontal).
- [ ] A resolução da foto é alta (comparar com a câmera padrão).
- [ ] Tocar na tela foca no ponto tocado; o anel aparece.
- [ ] O zoom responde quando o aparelho suporta.
- [ ] A guia tracejada aparece sempre na tela.

## Detecção e captura
- [ ] Folha de papel em mesa escura: contorno correto.
- [ ] Caixa de remédio em fundo escuro: contorno correto.
- [ ] Parede clara ou sala sem folha: nenhum contorno falso.
- [ ] A captura automática dispara quando a folha fica parada, e não dispara em movimento.
- [ ] Vibração ao capturar; som só se ativado em Configurações.

## Qualidade
- [ ] Filtro automático: papel branco, texto escuro, sem ruído em áreas coloridas.
- [ ] Página torta é endireitada.
- [ ] Nitidez leve, média e forte: comparar a legibilidade.
- [ ] Comparar a mesma página com o CamScanner (texto pequeno e cor).

## Documento e biblioteca
- [ ] Visualizar abre o PDF dentro do app.
- [ ] Baixar, Compartilhar e Abrir funcionam.
- [ ] Modo lote captura várias páginas e gera um único PDF.

## Offline e segurança
- [ ] Com o celular em modo avião, o app abre e captura.
- [ ] Documento de identidade pede senha ou biometria.
- [ ] Ao trocar de aba, o cofre fica bloqueado.

## OCR e tradução
- [ ] Início > Reconhecimento de texto > Baixar Português: instala em poucos segundos e mostra "Instalado".
- [ ] Digitalizar um texto com OCR ligado: o PDF permite selecionar e pesquisar o texto.
- [ ] Em modo avião, o OCR continua funcionando.
- [ ] Baixar Tradução Português → Inglês (cerca de 100 MB, de preferência no Wi-Fi) e traduzir um documento.
- [ ] Baixar Tradução Inglês → Português e conferir que a saída está em português.
- [ ] Início > OCR > Fórmulas em LaTeX > Baixar (cerca de 170 MiB, de preferência no Wi-Fi): confirma o aviso e termina em "Instalado".
- [ ] Fotografar uma fórmula impressa, abrir Ajustes de revisão > Extrair fórmula (LaTeX): o texto aparece em poucos segundos e "Copiar LaTeX" copia.
- [ ] Em modo avião, a extração de fórmula continua funcionando.
- [ ] Em aparelho com pouca memória, o app não recarrega a página durante a extração (se recarregar, anote o modelo do aparelho).

## Placas de veículos (1.61.0)
- [ ] "Ler placa de veículo" > "Fotografar placa": a câmera do sistema abre e a placa é lida (antiga e Mercosul).
- [ ] "Escolher da galeria": foto de carro estacionado, de frente e de trás, de dia e à noite.
- [ ] Placa Mercosul com I, O, B ou S na 5ª posição: o resultado usa letra (faixa azul confirma).
- [ ] Placa de moto (duas linhas): anotar se lê certo.
- [ ] Salvar com marca, modelo, ano e cor; fechar o app, abrir de novo e conferir a lista.
- [ ] Ligar "Mostrar o botão de consulta oficial", tocar em "Consultar no Sinesp Cidadão": a placa é copiada e o app (ou a Play Store) abre.
- [ ] Em modo avião, depois da primeira leitura: a leitura continua funcionando.
- [ ] Exportar backup e restaurar em outro aparelho: as placas voltam.

## Placas em tempo real (1.62.0)
- [ ] "Ler em tempo real": a câmera abre em tela cheia e a moldura amarela acompanha a placa.
- [ ] Confirma em 1 a 2 segundos parado na placa; moldura verde, vibração e bipe (e sem bipe com "Som" desligado).
- [ ] "Usar esta placa" preenche o formulário; nada é salvo antes de tocar em Salvar.
- [ ] "Continuar lendo" não confirma a mesma placa de novo logo em seguida; confirma outra placa.
- [ ] Lanterna liga e desliga (se o aparelho tiver).
- [ ] Sem placa por 1 minuto: pausa; um toque continua.
- [ ] Sair do app com a câmera aberta: a câmera desliga (luz de câmera apaga); ao voltar, um toque religa.
- [ ] 5 minutos seguidos lendo: anotar se o celular esquenta e quanto de bateria gastou.
