const nodeCrypto = require('crypto');
const zlib = require('zlib');
const Core = require('./core.js');
const Backup = require('./backup.js');
let fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FALHA:', m); } }
const enc = new TextEncoder();
const nsha = (b) => nodeCrypto.createHash('sha256').update(b).digest('hex');
const pdfBytes = (txt) => enc.encode('%PDF-1.7\n' + txt + '\n%%EOF');
const jpg = (n) => Uint8Array.from([0xff, 0xd8, 0xff, n, 1, 2, 3, 0xff, 0xd9]);
const mkDoc = (id, name, extra) => ({ id, name, createdAt: 1700000000000, pageCount: 2, folder: 'Notas', tags: ['a', 'b'],
  ocrText: 'texto ação', ocrLang: 'por', pdf: new Blob([pdfBytes(name)], { type: 'application/pdf' }),
  thumb: new Blob([jpg(9)], { type: 'image/jpeg' }), images: [jpg(1), jpg(2)], ...extra });

(async () => {
  // SHA-256 em JS puro igual ao do Node, em tamanhos de borda
  for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000, 100003]) {
    const b = nodeCrypto.randomBytes(n);
    ok(Backup.sha256Sync(b) === nsha(b), 'sha256 puro com ' + n + ' bytes');
  }
  ok((await Backup.sha256(enc.encode('abc'))) === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', 'sha256 de "abc"');

  // ida e volta
  const docs = [mkDoc('d1', 'Contrato / 2026: "A"'), mkDoc('d2', 'Nota')];
  const built = await Backup.build(docs, { appVersion: '1.43.0', now: 1710000000000 });
  const names = built.files.map((f) => f.name);
  ok(names.includes('001 - Contrato _ 2026_ _A_.pdf') && names.includes('002 - Nota.pdf'), 'PDFs legíveis na raiz, com nome seguro');
  ok(names.includes('dados.json') && names.includes('azure-backup/manifesto.json'), 'dados.json e manifesto presentes');
  ok(names.includes('azure-backup/d1/pagina-002.jpg') && names.includes('azure-backup/d2/miniatura.jpg'), 'páginas e miniatura no backup');
  ok(built.manifest.docs.length === 2 && built.manifest.format === 1 && built.manifest.appVersion === '1.43.0', 'manifesto descreve 2 documentos');
  const zip = Core.buildZip(built.files);
  const plan = await Backup.plan(zip, []);
  ok(plan.docs.length === 2 && plan.skipped.length === 0 && plan.existing === 0 && !plan.legacy, 'restauração completa sem pendências');
  const r1 = plan.docs.find((d) => d.id === 'd1');
  ok(r1.name === docs[0].name && r1.folder === 'Notas' && r1.tags.join() === 'a,b' && r1.ocrText === 'texto ação' && r1.pageCount === 2, 'campos de texto restaurados');
  ok(r1.images.length === 2 && r1.images[1] instanceof Uint8Array && r1.images[1][3] === 2 && r1.thumb.size === 9, 'páginas (bytes) e miniatura restauradas');
  ok(Buffer.from(await r1.pdf.arrayBuffer()).equals(Buffer.from(pdfBytes(docs[0].name))), 'PDF restaurado byte a byte');

  // já existente nunca é sobrescrito
  const p2 = await Backup.plan(zip, ['d1']);
  ok(p2.docs.length === 1 && p2.docs[0].id === 'd2' && p2.existing === 1, 'documento já presente é preservado');

  // adulteração: um arquivo trocado por conteúdo de mesmo tamanho (CRC refeito pelo ZIP) é recusado só naquele documento
  const tampered = built.files.map((f) => (f.name === 'azure-backup/d2/pagina-001.jpg' ? { name: f.name, data: jpg(7) } : f));
  const p3 = await Backup.plan(Core.buildZip(tampered), []);
  ok(p3.docs.length === 1 && p3.docs[0].id === 'd1' && p3.skipped.length === 1 && /alterado/.test(p3.skipped[0].reason), 'arquivo adulterado recusa só o documento afetado: ' + JSON.stringify(p3.skipped));
  const missing = built.files.filter((f) => f.name !== 'azure-backup/d1/documento.pdf');
  const p4 = await Backup.plan(Core.buildZip(missing), []);
  ok(p4.skipped.length === 1 && /ausente/.test(p4.skipped[0].reason), 'arquivo ausente é informado');
  const notPdf = built.files.map((f) => (f.name === 'azure-backup/d1/documento.pdf' ? { name: f.name, data: enc.encode('MZxx') } : f));
  const m2 = JSON.parse(JSON.stringify(built.manifest));
  m2.docs[0].pdf.sha256 = nsha(Buffer.from('MZxx')); m2.docs[0].pdf.size = 4;
  const forged = notPdf.map((f) => (f.name === 'azure-backup/manifesto.json' ? { name: f.name, data: enc.encode(JSON.stringify(m2)) } : f));
  const p5 = await Backup.plan(Core.buildZip(forged), []);
  ok(p5.skipped.some((s) => /PDF não é válido/.test(s.reason)), 'conteúdo que não é PDF é recusado mesmo com hash coerente');

  // referência de arquivo fora da pasta do documento (path traversal / mistura entre documentos)
  const m3 = JSON.parse(JSON.stringify(built.manifest));
  m3.docs[0].pdf.file = 'azure-backup/d2/documento.pdf';
  const f3 = built.files.map((f) => (f.name === 'azure-backup/manifesto.json' ? { name: f.name, data: enc.encode(JSON.stringify(m3)) } : f));
  const p6 = await Backup.plan(Core.buildZip(f3), []);
  ok(p6.skipped.length === 1 && /inválida/.test(p6.skipped[0].reason), 'referência para a pasta de outro documento é recusada');

  // id repetido
  const m4 = JSON.parse(JSON.stringify(built.manifest)); m4.docs[1].id = 'd1';
  const f4 = built.files.map((f) => (f.name === 'azure-backup/manifesto.json' ? { name: f.name, data: enc.encode(JSON.stringify(m4)) } : f));
  const p7 = await Backup.plan(Core.buildZip(f4), []);
  ok(p7.docs.length === 1 && p7.skipped.length === 1 && /repetido/.test(p7.skipped[0].reason), 'id repetido no manifesto é recusado');

  // formato futuro e arquivos inválidos
  const m5 = { ...built.manifest, format: 99 };
  const f5 = built.files.map((f) => (f.name === 'azure-backup/manifesto.json' ? { name: f.name, data: enc.encode(JSON.stringify(m5)) } : f));
  let e5 = ''; try { await Backup.plan(Core.buildZip(f5), []); } catch (e) { e5 = e.message; }
  ok(/formato desconhecido/.test(e5), 'formato de backup desconhecido gera erro claro');
  let e6 = ''; try { await Backup.plan(enc.encode('isto não é zip'), []); } catch (e) { e6 = e.message; }
  ok(/ZIP válido/.test(e6), 'arquivo que não é ZIP gera erro claro');
  let e7 = ''; try { await Backup.plan(Core.buildZip([{ name: 'x.txt', data: enc.encode('x') }]), []); } catch (e) { e7 = e.message; }
  ok(/não é um backup/.test(e7), 'ZIP qualquer gera erro claro');
  const trunc = zip.slice(0, zip.length - 40);
  let e8 = ''; try { await Backup.plan(trunc, []); } catch (e) { e8 = e.message; }
  ok(e8.length > 0, 'ZIP truncado é recusado: ' + e8);
  const flip = Uint8Array.from(zip); flip[Buffer.from(zip).indexOf('%PDF') + 6] ^= 0xff;
  let e9 = ''; try { await Backup.plan(flip, []); } catch (e) { e9 = e.message; }
  ok(/corrompido/.test(e9), 'byte alterado dentro do ZIP é detectado pelo CRC: ' + e9);

  // ZIP comprimido (deflate) gerado por outra ferramenta
  {
    const data = enc.encode('olá '.repeat(200));
    const comp = zlib.deflateRawSync(data);
    const name = enc.encode('a.txt');
    const crc = Backup.crc32(data);
    const lh = new DataView(new ArrayBuffer(30)); lh.setUint32(0, 0x04034b50, true); lh.setUint16(8, 8, true); lh.setUint32(14, crc, true);
    lh.setUint32(18, comp.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, name.length, true);
    const ch = new DataView(new ArrayBuffer(46)); ch.setUint32(0, 0x02014b50, true); ch.setUint16(10, 8, true); ch.setUint32(16, crc, true);
    ch.setUint32(20, comp.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, name.length, true); ch.setUint32(42, 0, true);
    const cdOff = 30 + name.length + comp.length;
    const end = new DataView(new ArrayBuffer(22)); end.setUint32(0, 0x06054b50, true); end.setUint16(8, 1, true); end.setUint16(10, 1, true);
    end.setUint32(12, 46 + name.length, true); end.setUint32(16, cdOff, true);
    const z = Buffer.concat([Buffer.from(lh.buffer), Buffer.from(name), Buffer.from(comp), Buffer.from(ch.buffer), Buffer.from(name), Buffer.from(end.buffer)]);
    const m = await Backup.readZip(new Uint8Array(z));
    ok(Buffer.from(m.get('a.txt')).equals(Buffer.from(data)), 'ZIP com compressão deflate é lido');
  }

  // caminho com ".." é ignorado
  {
    const z = Core.buildZip([{ name: '../fora.txt', data: enc.encode('x') }, { name: 'ok.txt', data: enc.encode('y') }]);
    const m = await Backup.readZip(z);
    ok(!m.has('../fora.txt') && m.has('ok.txt'), 'nome de arquivo com ".." é ignorado');
  }

  // ZIP antigo (sem manifesto)
  {
    const legacy = Core.buildZip([
      { name: '001 - Velho.pdf', data: pdfBytes('velho') },
      { name: 'dados.json', data: enc.encode(JSON.stringify([{ tipo: 'documento', arquivo: '001 - Velho.pdf', nome: 'Velho', criado: '2025-01-02T03:04:05.000Z', paginas: 3, pasta: 'X', etiquetas: ['t'] },
        { tipo: 'documento', arquivo: 'sumiu.pdf', nome: 'Sumido' }])) }
    ]);
    const pl = await Backup.plan(legacy, []);
    ok(pl.legacy && pl.docs.length === 1 && pl.docs[0].name === 'Velho' && pl.docs[0].pageCount === 3 && pl.docs[0].folder === 'X' && pl.docs[0].createdAt === Date.parse('2025-01-02T03:04:05.000Z'), 'ZIP antigo restaura o PDF e os metadados');
    ok(pl.skipped.length === 1 && /ausente/.test(pl.skipped[0].reason), 'ZIP antigo informa o que faltou');
    const again = await Backup.plan(legacy, [pl.docs[0].id]);
    ok(again.docs.length === 0 && again.existing === 1, 'restaurar o mesmo ZIP antigo duas vezes não duplica');
  }

  // lembrete
  {
    const D = 86400000, now = 1800000000000;
    ok(!Backup.shouldRemind({ docCount: 0, now }), 'sem documentos não lembra');
    ok(!Backup.shouldRemind({ docCount: 3, now, oldestDocAt: now - 1 * D }), 'documento novo: ainda dentro da tolerância');
    ok(Backup.shouldRemind({ docCount: 3, now, oldestDocAt: now - 4 * D }), 'nunca fez backup e há documentos antigos: lembra');
    ok(!Backup.shouldRemind({ docCount: 3, now, lastBackupAt: new Date(now - 5 * D).toISOString() }), 'backup recente: não lembra');
    ok(Backup.shouldRemind({ docCount: 3, now, lastBackupAt: new Date(now - 15 * D).toISOString() }), 'backup com mais de 14 dias: lembra');
    ok(!Backup.shouldRemind({ docCount: 3, now, lastBackupAt: new Date(now - 30 * D).toISOString(), lastRemindAt: new Date(now - 1 * D).toISOString() }), 'depois de lembrar, espera 3 dias');
    ok(Backup.shouldRemind({ docCount: 3, now, lastBackupAt: new Date(now - 30 * D).toISOString(), lastRemindAt: new Date(now - 4 * D).toISOString() }), 'passado o adiamento, lembra de novo');
  }


  // ---- 2.2: criptografia do backup e documentos protegidos
  {
    const ITER = { iterations: 2000 };
    const plain = enc.encode('conteúdo secreto '.repeat(500));
    const ct = await Backup.encrypt(plain, 'senha-forte-123', ITER);
    ok(Backup.isEncrypted(ct) && !Backup.isEncrypted(plain), 'cabeçalho AZB2 identifica o arquivo cifrado');
    ok(!Buffer.from(ct).includes(Buffer.from('secreto')), 'texto claro não aparece no arquivo cifrado');
    ok(Buffer.from(await Backup.decrypt(ct, 'senha-forte-123')).equals(Buffer.from(plain)), 'ida e volta com a senha certa');
    let e1 = ''; try { await Backup.decrypt(ct, 'senha-errada-1'); } catch (e) { e1 = e.message; }
    ok(/Senha incorreta/.test(e1), 'senha errada é recusada: ' + e1);
    const flipped = Uint8Array.from(ct); flipped[ct.length - 5] ^= 1;
    let e2 = ''; try { await Backup.decrypt(flipped, 'senha-forte-123'); } catch (e) { e2 = e.message; }
    ok(/Senha incorreta|corrompido/.test(e2), 'byte alterado no conteúdo é detectado');
    const hdr = Uint8Array.from(ct); hdr[10] ^= 1;
    let e3 = ''; try { await Backup.decrypt(hdr, 'senha-forte-123'); } catch (e) { e3 = e.message; }
    ok(e3.length > 0, 'cabeçalho adulterado (sal) é detectado');
    const hdr2 = Uint8Array.from(ct); hdr2[7] ^= 0x10;
    let e4 = ''; try { await Backup.decrypt(hdr2, 'senha-forte-123'); } catch (e) { e4 = e.message; }
    ok(e4.length > 0, 'iterações adulteradas são detectadas');
    let e5 = ''; try { await Backup.encrypt(plain, 'curta'); } catch (e) { e5 = e.message; }
    ok(/pelo menos 8/.test(e5), 'senha curta é recusada');
    const ct2 = await Backup.encrypt(plain, 'senha-forte-123', ITER);
    ok(!Buffer.from(ct).equals(Buffer.from(ct2)), 'sal e IV aleatórios: duas cifragens diferem');

    // documento com PDF protegido
    const encPdf = enc.encode('%PDF-1.7\n1 0 obj<<>>endobj\ntrailer<</Root 1 0 R/Encrypt 5 0 R>>\n%%EOF');
    const secret = { id: 's1', name: 'Segredo', createdAt: 1700000000000, pageCount: 1, folder: '', tags: [], ocrText: 'CPF 123.456.789-09',
      pdf: new Blob([encPdf], { type: 'application/pdf' }), thumb: new Blob([jpg(9)]), images: [jpg(1)], nfe: { key: '1'.repeat(44) }, codes: [{ format: 'qr_code', text: 'x' }] };
    ok(Backup.isEncryptedPdf(encPdf) && !Backup.isEncryptedPdf(pdfBytes('x')), 'detecta PDF protegido pelo /Encrypt do trailer');
    const open = await Backup.build([secret, mkDoc('n1', 'Normal')], {});
    const allNames = open.files.map((f) => f.name).join('|');
    ok(!allNames.includes('azure-backup/s1/pagina') && !allNames.includes('azure-backup/s1/miniatura'), 'backup sem senha NÃO exporta páginas nem miniatura do documento protegido');
    const me = open.manifest.docs.find((d) => d.id === 's1');
    ok(me.protected === true && me.ocrText === '' && !me.nfe && !me.codes && me.images.length === 0, 'nem texto do OCR, chave ou códigos do documento protegido saem em claro');
    ok(open.manifest.docs.find((d) => d.id === 'n1').images.length === 2, 'documento comum segue com páginas');
    const jsonStr = new TextDecoder().decode(open.files.find((f) => f.name === 'azure-backup/manifesto.json').data) + new TextDecoder().decode(open.files.find((f) => f.name === 'dados.json').data);
    ok(!jsonStr.includes('123.456.789-09'), 'texto sigiloso não vaza nos JSONs');
    const full = await Backup.build([secret], { encrypted: true });
    ok(full.manifest.docs[0].images.length === 1 && full.manifest.docs[0].ocrText.includes('CPF') && full.manifest.encrypted === true, 'backup cifrado leva tudo');

    // restauração do arquivo cifrado
    const blob = await Backup.encrypt(Core.buildZip(full.files), 'senha-forte-123', ITER);
    let needs = false; try { await Backup.plan(blob, []); } catch (e) { needs = !!e.needsPassword; }
    ok(needs, 'sem senha pede a senha');
    let wrong = ''; try { await Backup.plan(blob, [], 'senha-errada-1'); } catch (e) { wrong = e.message; }
    ok(/Senha incorreta/.test(wrong), 'senha errada na restauração');
    const rp = await Backup.plan(blob, [], 'senha-forte-123');
    ok(rp.docs.length === 1 && rp.docs[0].images.length === 1 && rp.docs[0].ocrText.includes('CPF'), 'restaura backup cifrado completo');
    // restauração do backup aberto com documento protegido: restaura só o PDF cifrado
    const rq = await Backup.plan(Core.buildZip(open.files), []);
    const rs = rq.docs.find((d) => d.id === 's1');
    ok(rs && rs.images.length === 0 && !rs.thumb && rs.ocrText === '', 'restauração de protegido sem senha traz só o PDF cifrado');
  }

  console.log(`Testes do backup: ${passes} aprovados, ${fails} falhas`);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('ERRO INESPERADO:', e); process.exit(1); });
