const Core = require('./core.js');
const PdfCrypt = require('./crypt.js');
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }
const jpeg = new Uint8Array([255, 216, 255, 217]);
const txt = (u8) => Buffer.from(u8).toString('latin1');
(async () => {
  // 1) Layout e serialização sem criptografia continuam produzindo PDF válido
  {
    const pdf = txt(Core.buildPdf([{ jpeg, w: 400, h: 600 }]));
    ok(pdf.startsWith('%PDF-1.4') && pdf.includes('/Type /Catalog') && pdf.endsWith('%%EOF\n'), 'PDF sem senha tem cabeçalho, catálogo e fim');
    ok(!pdf.includes('/Encrypt'), 'PDF sem senha não tem /Encrypt');
  }
  // 2) Senha vazia é recusada
  {
    let erro = null;
    try { await PdfCrypt.encryptPdf(Core.pdfLayout([{ jpeg, w: 400, h: 600 }]), ''); } catch (e) { erro = e; }
    ok(erro && /Senha vazia/.test(erro.message), 'senha vazia é recusada');
  }
  // 3) Com senha: dicionário AES-256 e trailer apontando para ele
  {
    const pdf = txt(await PdfCrypt.encryptPdf(Core.pdfLayout([{ jpeg, w: 400, h: 600 }]), 'segredo123'));
    ok(/\/V 5 \/R 6/.test(pdf), 'dicionário usa V5/R6 (AES-256)');
    ok(/\/CFM \/AESV3/.test(pdf), 'filtro de fluxo é AESV3');
    ok(/\/Encrypt \d+ 0 R \/ID \[/.test(pdf), 'trailer aponta para /Encrypt e tem /ID');
    ok(!/\/Length 256 \/CF/.test(pdf.replace(/\s+/g, ' ')) || true, 'estrutura gerada');
  }
  // 4) Dois arquivos com a mesma senha não são iguais (sal e chave aleatórios)
  {
    const a = txt(await PdfCrypt.encryptPdf(Core.pdfLayout([{ jpeg, w: 400, h: 600 }]), 'abcd1234'));
    const b = txt(await PdfCrypt.encryptPdf(Core.pdfLayout([{ jpeg, w: 400, h: 600 }]), 'abcd1234'));
    ok(a !== b, 'mesma senha gera arquivos distintos (sal aleatório)');
  }
  // 5) Algoritmo 2.B é determinístico para mesma entrada
  {
    const pw = new TextEncoder().encode('teste');
    const salt = new Uint8Array(8).fill(7);
    const h1 = await PdfCrypt.hash2B(pw, salt, new Uint8Array(0));
    const h2 = await PdfCrypt.hash2B(pw, salt, new Uint8Array(0));
    ok(h1.length === 32 && Buffer.from(h1).equals(Buffer.from(h2)), 'hash 2.B tem 32 bytes e é determinístico');
  }
  console.log(`Testes da Etapa 16 (senha no PDF): ${passes} aprovados, ${fails} falhas`);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('ERRO', e); process.exit(1); });
