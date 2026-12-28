#!/usr/bin/env python3
"""Azure Scanner - gera o artefato de uma versão.

Uso: python3 build.py [pasta_de_saida]

1. Confere que a versão é a mesma em version.js, sw.js e no histórico (changelog).
2. Gera CHANGELOG.md, BUILD.txt e SHA256SUMS.txt.
3. Gera azure-scanner-v<versão>.zip (arquivos na raiz, sem subpastas) na pasta de saída.
"""
import hashlib, os, re, sys, zipfile, datetime

ROOT = os.path.dirname(os.path.abspath(__file__))
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, '..')


def read(name):
    with open(os.path.join(ROOT, name), encoding='utf-8') as f:
        return f.read()


def main():
    vjs = read('version.js')
    sw = read('sw.js')
    m_v = re.search(r"version:\s*'([\d.]+)'", vjs)
    m_b = re.search(r"build:\s*'([\d-]+)'", vjs)
    m_sw = re.search(r"const VERSION = '([\d.]+)';", sw)
    m_top = re.search(r"changelog:\s*\[\s*\{\s*version:\s*'([\d.]+)'", vjs)
    if not (m_v and m_sw and m_top and m_b):
        sys.exit('ERRO: não foi possível ler a versão em version.js ou sw.js')
    version, build, sw_version, top = m_v.group(1), m_b.group(1), m_sw.group(1), m_top.group(1)
    if not (version == sw_version == top):
        sys.exit(f'ERRO: versões diferentes -> version.js={version}, sw.js={sw_version}, histórico={top}')

    files = sorted(f for f in os.listdir(ROOT)
                   if os.path.isfile(os.path.join(ROOT, f)) and f not in ('BUILD.txt', 'SHA256SUMS.txt', 'CHANGELOG.md'))
    if any(os.path.isdir(os.path.join(ROOT, d)) for d in os.listdir(ROOT) if not d.startswith('.')):
        sys.exit('ERRO: há subpastas no projeto (o GitHub Pages não aceita pastas)')

    # histórico legível
    log = ['# Histórico de versões', '']
    for entry in re.finditer(r"\{ version: '([\d.]+)', items: \[(.*?)\] \}", vjs, re.S):
        log.append(f'## {entry.group(1)}')
        for item in re.findall(r"'((?:[^'\\]|\\.)*)'", entry.group(2)):
            log.append(f'- {item}')
        log.append('')
    write('CHANGELOG.md', '\n'.join(log))

    sums = []
    for f in files + ['CHANGELOG.md']:
        sums.append(f"{hashlib.sha256(open(os.path.join(ROOT, f), 'rb').read()).hexdigest()}  {f}")
    write('SHA256SUMS.txt', '\n'.join(sums) + '\n')
    write('BUILD.txt', '\n'.join([
        f'Azure Scanner - versão {version} (build {build})',
        f'Gerado em: {datetime.date.today().isoformat()}',
        'Navegador recomendado: Google Chrome (Android) 116 ou superior.',
        'Publicação: copiar todos os arquivos para a raiz do repositório (GitHub Pages, sem subpastas).',
        'Conferir a integridade com SHA256SUMS.txt (sha256sum -c SHA256SUMS.txt).',
        ''
    ]))
    files = sorted(set(files + ['CHANGELOG.md', 'SHA256SUMS.txt', 'BUILD.txt']))

    os.makedirs(OUT, exist_ok=True)
    html_path = os.path.join(OUT, f'azure-scanner-v{version}.html')
    write_bundle(html_path, version)
    zip_path = os.path.join(OUT, f'azure-scanner-v{version}.zip')
    with zipfile.ZipFile(zip_path, 'w', zipfile.ZIP_DEFLATED) as z:
        for f in files:
            z.write(os.path.join(ROOT, f), f)
    print(f'OK: {zip_path} ({len(files)} arquivos, versão {version})')
    print(f'OK: {html_path} (HTML único, abre direto no Chrome)')


def write_bundle(path, version):
    """Gera um único HTML com CSS e JavaScript embutidos (sem service worker nem manifesto)."""
    html = read('index.html')
    css = read('styles.css')
    html = re.sub(r'\s*<link rel="manifest"[^>]*>', '', html)
    html = re.sub(r'\s*<link rel="icon"[^>]*>', '', html)
    html = re.sub(r'<link rel="stylesheet" href="styles.css">', lambda m: '<style>\n' + css + '\n</style>', html)

    def inline(m):
        src = m.group(1)
        if not os.path.exists(os.path.join(ROOT, src)):
            sys.exit(f'ERRO: script ausente para o HTML único: {src}')
        code = read(src)
        if '</script' in code.lower():
            sys.exit(f'ERRO: {src} contém "</script" e não pode ser embutido')
        return '<script>\n' + code + '\n</script>'

    # marcador do modo HTML único: inserido no <body> do modelo, antes de qualquer código embutido
    html = html.replace('<body>', '<body>\n<script>window.AZURE_BUNDLE = true;</script>', 1)
    # A ponte do Azure Den só existe no site publicado; o HTML único não a carrega.
    html = re.sub(r'\s*<script src="/AzureHUB/shared/ponte\.js" defer></script>', '', html)
    html = re.sub(r'<script src="([^"]+)"></script>', inline, html)

    # CSP do HTML único: scripts embutidos só rodam se o hash SHA-256 constar da política
    import hashlib, base64 as _b64
    hashes = []
    for m in re.finditer(r'<script>(.*?)</script>', html, re.S):
        h = _b64.b64encode(hashlib.sha256(m.group(1).encode('utf-8')).digest()).decode('ascii')
        hashes.append(f"'sha256-{h}'")
    html, n = re.subn(r"script-src 'self'", lambda m: 'script-src ' + ' '.join(hashes), html, count=1)
    if n != 1:
        sys.exit('ERRO: CSP do modelo sem script-src para o HTML único')

    import base64
    def data_uri(name, mime):
        raw = open(os.path.join(ROOT, name), 'rb').read()
        return f'data:{mime};base64,' + base64.b64encode(raw).decode('ascii')
    html = html.replace("url('background.jpg')", f"url('{data_uri('background.jpg', 'image/jpeg')}')")
    html = html.replace('src="icon-192.png"', f'src="{data_uri("icon-192.png", "image/png")}"')
    html = html.replace("url('title-band.webp')", f"url('{data_uri('title-band.webp', 'image/webp')}')")
    # worker embutido como texto: core + worker, sem importScripts (no HTML único não há arquivos externos)
    worker_src = read('worker.js').replace("importScripts('./core.js');", '')
    worker_text = read('core.js') + '\n' + worker_src
    assert '</script' not in worker_text.lower(), 'worker contém </script'
    # o último </body> é o real: </body> dentro de código JavaScript nunca é o fechamento do documento
    pos = html.rfind('</body>')
    html = html[:pos] + '<script type="text/plain" id="azure-worker-src">\n' + worker_text + '\n</script>\n' + html[pos:]
    html = html.replace('<title>Azure Scanner</title>', f'<title>Azure Scanner {version}</title>', 1)
    if re.search(r'<(script|link)[^>]+(src|href)="(?!https?:)[^"]+"', html):
        sys.exit('ERRO: o HTML único ainda referencia arquivos externos')
    with open(path, 'w', encoding='utf-8') as f:
        f.write(html)


def write(name, text):
    with open(os.path.join(ROOT, name), 'w', encoding='utf-8') as f:
        f.write(text)


if __name__ == '__main__':
    main()
