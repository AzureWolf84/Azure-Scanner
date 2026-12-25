// Testes da gravação em pasta sincronizada (File System Access) com uma pasta simulada.
const fs = require('fs');
const Core = require('./core.js');
let f = 0, p = 0; const ok = (c, m) => { if (c) p++; else { f++; console.log('FALHA:', m); } };
const nf = () => Object.assign(new Error('nf'), { name: 'NotFoundError' });
function fakeDir(opts) {
  const files = new Map(); const o = opts || {};
  const dir = {
    files,
    async getFileHandle(name, c) {
      if (!files.has(name)) { if (!(c && c.create)) throw nf(); files.set(name, new Blob([])); }
      return {
        async createWritable() {
          if (o.failOpen) throw Object.assign(new Error('sem espaço'), { name: 'QuotaExceededError' });
          let pend = null;
          return {
            async write(b) { if (o.failWrite) throw Object.assign(new Error('falhou'), { name: 'NotAllowedError' }); pend = b; },
            async close() { files.set(name, pend); },
            async abort() { dir.aborted = (dir.aborted || 0) + 1; }
          };
        }
      };
    },
    async removeEntry(name) { files.delete(name); }
  };
  return dir;
}
(async () => {
  ok(Core.folderFileName('Nota: fiscal/março?') === 'Nota_ fiscal_março_', 'troca caracteres proibidos: ' + Core.folderFileName('Nota: fiscal/março?'));
  ok(Core.folderFileName('  relatório.  ') === 'relatório', 'tira espaços e pontos do fim');
  ok(Core.folderFileName('') === 'documento' && Core.folderFileName('///') === 'documento' && Core.folderFileName(null) === 'documento', 'nome vazio vira "documento"');
  ok(Core.folderFileName('CON') === 'CON_' && Core.folderFileName('lpt3') === 'lpt3_' && Core.folderFileName('Contrato') === 'Contrato', 'nomes reservados do Windows');
  ok(Core.folderFileName('a'.repeat(300)).length === 120, 'limita o tamanho');
  ok(Core.folderFileName('a\u0000b\nc') === 'a_b_c', 'remove caracteres de controle: ' + JSON.stringify(Core.folderFileName('a\u0000b\nc')));

  const d = fakeDir();
  const n1 = await Core.writeToFolder(d, 'Contrato', new Blob(['x']), 'pdf');
  const n2 = await Core.writeToFolder(d, 'Contrato', new Blob(['y']), 'pdf');
  const n3 = await Core.writeToFolder(d, 'Contrato', new Blob(['z']), 'pdf');
  ok(n1 === 'Contrato.pdf' && n2 === 'Contrato (2).pdf' && n3 === 'Contrato (3).pdf', 'nomes únicos: ' + [n1, n2, n3]);
  ok(d.files.size === 3 && (await d.files.get('Contrato.pdf').text()) === 'x', 'não sobrescreve o primeiro');

  const e1 = fakeDir({ failWrite: true });
  let err = null; try { await Core.writeToFolder(e1, 'Falha', new Blob(['x']), 'pdf'); } catch (e) { err = e; }
  ok(err && err.name === 'NotAllowedError' && e1.files.size === 0, 'falha na escrita: erro propagado e nada fica na pasta');
  ok(e1.aborted === 1, 'falha na escrita: abort chamado');
  const e2 = fakeDir({ failOpen: true });
  err = null; try { await Core.writeToFolder(e2, 'Falha', new Blob(['x']), 'pdf'); } catch (e) { err = e; }
  ok(err && err.name === 'QuotaExceededError' && e2.files.size === 0, 'falha ao abrir: sem arquivo vazio deixado');

  const e3 = { async getFileHandle() { throw Object.assign(new Error('perm'), { name: 'NotAllowedError' }); } };
  err = null; try { await Core.writeToFolder(e3, 'X', new Blob(['x'])); } catch (e) { err = e; }
  ok(err && err.name === 'NotAllowedError', 'erro de permissão ao checar existência não é tratado como "livre"');

  let full = 0;
  err = null; try { await Core.uniqueFileName('A', 'pdf', async () => { full++; return true; }); } catch (e) { err = e; }
  ok(err && full === 999, 'desiste após 999 tentativas');

  ok(await Core.folderPermission({ queryPermission: async () => 'granted' }, false) === true, 'permissão já concedida');
  ok(await Core.folderPermission({ queryPermission: async () => 'prompt' }, false) === false, 'sem toque: não pede');
  let asked = 0;
  ok(await Core.folderPermission({ queryPermission: async () => 'prompt', requestPermission: async () => { asked++; return 'granted'; } }, true) === true && asked === 1, 'com toque: pede e concede');
  ok(await Core.folderPermission({ queryPermission: async () => 'prompt', requestPermission: async () => 'denied' }, true) === false, 'permissão negada');
  ok(await Core.folderPermission({ queryPermission: async () => { throw new Error('x'); } }, true) === false && await Core.folderPermission(null, true) === false, 'sem suporte/handle vazio');

  const html = fs.readFileSync('./index.html', 'utf8'), app = fs.readFileSync('./app.js', 'utf8');
  ['folderSection', 'folderInfo', 'btnPickFolder', 'btnForgetFolder', 'autoFolderToggle'].forEach((id) => {
    ok(html.includes(`id="${id}"`) && app.includes(`#${id}`), 'id ligado no HTML e no app: ' + id);
  });
  ok(/#folderSection'\)\.hidden = !folderSupported\(\)/.test(app), 'seção oculta onde não há showDirectoryPicker');
  console.log(`Testes da pasta sincronizada: ${p} aprovados, ${f} falhas`); process.exit(f ? 1 : 0);
})();
