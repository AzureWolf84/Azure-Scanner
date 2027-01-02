# Azure Scanner

**Scanner de documentos offline para celular.** Fotografe um documento, ajuste a folha, aplique um filtro e salve como PDF. Tudo fica no próprio aparelho: nada é enviado para a internet.

![Azure Scanner](icon-512.png)

---

## Recursos

**Captura**
- **Pasta sincronizada (computador):** grava cópias dos PDFs numa pasta que o Drive, Dropbox ou OneDrive do computador já sincroniza, sem login no app.
- Câmera traseira com detecção automática da folha e captura automática quando o enquadramento estabiliza.
- Pré-visualização tratada ao vivo (com o filtro Automático).
- Seletor de câmera, zoom e foco por toque.
- Modo lote: captura várias páginas seguidas.

**Ajuste da página**
- Quatro cantos ajustáveis, com lupa, e outros contornos encontrados para escolher.
- Filtros: Cor original (padrão), Automático, Cinza, Preto e branco e Contraste.
- Brilho, contraste, borracha de sombras e manchas, restauração e divisão de livro aberto.
- Girar a página, refazer a detecção e pré-visualizar.

**Documento**
- Vários documentos em uma folha só (frente e verso).
- Anotações à mão livre, carimbos de texto e assinatura reutilizável, todos arrastáveis.
- Reordenar páginas arrastando a alça.
- Marca d'água nas páginas do PDF.
- PDF com senha, criptografado em AES-256 (PDF 2.0).
- Impressão das páginas tratadas, direto do app.
- Reconhecimento de texto (OCR) para pesquisar e copiar.

**Placas de veículos**
- Lê placas antigas (ABC-1234) e Mercosul (ABC1D23) por foto, da galeria ou em tempo real na câmera (confirma quando a leitura se repete), no próprio aparelho.
- Registro com marca, modelo, ano, cor e observação digitados por você; busca, CSV e backup.
- Botão opcional (desligado por padrão) que copia a placa e abre o app oficial e gratuito Sinesp Cidadão.

**Biblioteca**
- Pastas, etiquetas, busca por nome, pasta ou etiqueta.
- Seleção múltipla para organizar, juntar documentos ou enviar para a lixeira; Dividir um documento por intervalos de páginas.
- Lixeira com restauração em 30 dias (inclui os originais após juntar ou dividir).
- Atalhos no ícone do app, backup cifrado com senha e proteção contra armazenamento cheio.
- Recuperação automática de uma digitalização interrompida.

**Privacidade e dados**
- Funciona offline, depois do primeiro carregamento.
- Exporta todos os seus dados em um arquivo ZIP, ou apaga tudo com um toque.
- Termo de uso aceito na primeira abertura.

---

## Como usar

1. Toque em **Nova digitalização** e fotografe a folha.
2. Confira o contorno. Se precisar, arraste os quatro cantos.
3. Escolha o filtro e toque em **Confirmar página**.
4. Repita para as outras páginas, ou toque em **Salvar** para gerar o PDF.

---

## Instalação

**Opção 1: GitHub Pages (recomendado).** Publique os arquivos deste repositório em GitHub Pages e abra o endereço no Chrome do celular. Depois, use "Adicionar à tela inicial" para instalar como aplicativo.

**Opção 2: arquivo único.** Use `azure-scanner-vX.Y.Z.html`. Ele abre direto no Chrome, sem servidor.

> Para a câmera funcionar, o endereço precisa ser HTTPS (GitHub Pages já é) ou `localhost`.

---

## Estrutura do projeto

| Arquivo | Função |
|---|---|
| `index.html` | Estrutura das telas e política de segurança de conteúdo (CSP em `<meta>`) |
| `styles.css` | Visual (tema Azul Abissal) |
| `app.js` | Interface e fluxo de uso |
| `core.js` | Processamento de imagem e geração do PDF |
| `worker.js` | Processamento em segundo plano (não trava a tela) |
| `crypt.js` | Criptografia AES-256 do PDF |
| `ocr.js` | Reconhecimento de texto (Tesseract.js) |
| `translate.js` | Tradução PT ↔ EN (Transformers.js) |
| `latex.js` | Extração de fórmulas em LaTeX |
| `backup.js` | Backup com SHA-256, cifra opcional com senha (AES-256-GCM) e restauração |
| `codes.js` | Códigos de barras/QR e chave da NF-e |
| `plate.js` | Leitura de placas de veículos (antiga e Mercosul) e registro das placas |
| `plate-det.onnx`, `plate-ocr.onnx` | Modelos de detecção e leitura de placas (MIT) |
| `boleto.js` | Boleto bancário (linha digitável/barras), conta de concessionária e QR Pix, com validação por dígitos verificadores e CRC16 |
| `fields.js` | Extração de campos (CNPJ, CPF, datas, total, placa), vencimentos, exportação CSV, calendário .ics e arquivo de contas e parcelas para o Prosperity |
| `pii.js` | Detecção de CPF, CNPJ e placas para a tarja de dados pessoais |
| `i18n.js` | Textos em português e inglês |
| `version.js` | Versão e histórico de mudanças |
| `sw.js` | Cache offline (service worker) |
| `build.py` | Gera o ZIP e o HTML único |
| `fetch-vendor.sh` | Recria os arquivos de terceiros (motores e idiomas de OCR) a partir do npm |
| `THIRD-PARTY-NOTICES.txt` | Licenças dos componentes de terceiros |
| `*.test.js` | Testes automatizados |

---

## Desenvolvimento

```bash
# rodar os testes (Node.js 18+)
for t in *.test.js; do node "$t" | tail -n1; done

# gerar o ZIP e o HTML único
python3 build.py <pasta-de-saida>
```

**Motores de OCR e tradução.** Tesseract.js, Transformers.js, ONNX Runtime e os idiomas de OCR (Português e Inglês) já estão no repositório, na mesma pasta do app, e são publicados junto com ele. `./fetch-vendor.sh` recria esses arquivos a partir do npm (versões fixadas) e serve para conferir ou atualizar. Só os modelos de tradução (cerca de 100 MB cada) são baixados do Hugging Face, uma vez, quando o usuário toca em "Baixar".

---

## Limitações conhecidas

- **Detecção da folha:** funciona bem em fundo de contraste, mas pode se confundir com objetos de alto contraste (cartazes em moldura, mãos). Ajuste os cantos quando precisar.
- **Tradução:** depende de internet no primeiro download de cada modelo (Português → Inglês e Inglês → Português).
- **Fórmulas em LaTeX:** o download do modelo (~170 MiB) usa a internet uma vez; depois funciona offline. Reconhece uma fórmula por vez (até 672 × 192 px após o ajuste automático), em fotos nítidas de fórmulas impressas; manuscrito e imagens com várias linhas têm precisão menor. Em celulares modestos cada fórmula pode levar alguns segundos.
- **Testes em aparelhos:** os testes automatizados cobrem a lógica. O comportamento em celulares reais deve ser validado com `TESTES-APARELHO.md`.
- **Documentos antigos:** documentos salvos antes da versão 1.23 não têm as imagens para impressão direta. Use o visualizador para imprimir.

---

## Privacidade (LGPD)

O app não coleta nem envia dados. Documentos, miniaturas e rascunhos ficam no armazenamento do próprio navegador. Uma CSP no `index.html` restringe scripts à própria origem e conexões a Hugging Face, jsDelivr e GitHub (só para baixar modelos). Quem gera ou distribui o app deve avaliar a conformidade com a LGPD antes de tratar documentos de terceiros.

---

## Licença

Defina a licença antes de publicar. O projeto ainda não tem uma licença escolhida.
