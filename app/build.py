#!/usr/bin/env python3
"""Assemble Duo Pocket en un seul index.html autonome, plus les petits fichiers d'installation (PWA).

Avec --preprod : la version d'essai, dans dist/preprod (app/preprod.sh la met en ligne). Meme code, mais son adresse, son nom, son icone et ses donnees sont a part."""
import base64, gzip, hashlib, json, os, re, shutil, subprocess, sys, time
here = os.path.dirname(os.path.abspath(__file__)); root = os.path.dirname(here); src = os.path.join(here, 'src'); out = os.path.join(root, 'docs')  # dossier publie par GitHub Pages
VERSION = '2.2.0'; ENGINE_ID = 'desmume-1'
rd = lambda p, m='r': open(p, m, **({} if 'b' in m else {'encoding': 'utf-8'})).read()
b64 = lambda b: base64.b64encode(b).decode()
PRE = '--preprod' in sys.argv; NUMERO = 4  # numero de la preprod : a augmenter a chaque mise en ligne d'essai
if PRE: out = os.path.join(root, 'dist', 'preprod'); VERSION += f' préprod {NUMERO}'
NOM = 'Duo Preprod' if PRE else 'Duo Pocket'
# Les deux versions sont sur le meme site : le navigateur leur donnerait la meme base, les memes fichiers de jeu et le meme cache.
# La preprod a donc ses propres noms partout. Elle refuse aussi de se relier aux vraies sauvegardes.
A_PART = {
    'db.js': [("indexedDB.open('duo-pocket', 1)", "indexedDB.open('duo-preprod', 1)"), ("getDirectoryHandle('roms', { create: true })", "getDirectoryHandle('roms-preprod', { create: true })")],
    'lib.js': [("caches.open('duo-fond')", "caches.open('duo-preprod-fond')")],
    'sync.js': [("const REP = 'duo-pocket-sauvegardes'", "const REP = 'duo-pocket-preprod-sauvegardes'"),
                ("const old = this.c; this.c = { repo,", "if (!/preprod/i.test(repo.split('/')[1])) throw new Error('Ici, c’est la préprod : relie seulement un dépôt de test, avec « preprod » dans son nom. Tes vraies sauvegardes restent à l’abri.');\n    const old = this.c; this.c = { repo,"),
                ("give(`Duo Pocket ${dayKey()}.json`", "give(`Duo Preprod ${dayKey()}.json`")],
    'settings.js': [("toast('Duo Pocket est installée')", "toast('La préprod est installée')")],
    # La page de la version utilisee, gardee en cache pour tout le site, peut s'afficher a la premiere visite : le service de la preprod
    # demande « qui » est la, et recharge la page si ce n'est pas la preprod qui repond.
    'boot.js': [("LOGO + 'Duo Pocket'", "LOGO + '<span style=\"color:#ffc46b\">Preprod</span>'"), ("\nboot();", "\nif (!isLocal && navigator.serviceWorker) { navigator.serviceWorker.addEventListener('message', e => { if (e.data === 'qui') e.ports[0].postMessage('preprod'); }); navigator.serviceWorker.startMessages?.(); }\nboot();")],
    'sw.js': [("V = 'duo-pocket-' + B", "V = 'duo-preprod-page-' + B"), ("n.startsWith('duo-pocket-')", "n.startsWith('duo-preprod-page-')"), (".then(() => self.clients.claim())));", ".then(() => self.clients.claim()).then(() => { relais(); })));\nconst repond = c => new Promise(ok => { const m = new MessageChannel(); m.port1.onmessage = () => ok(true); c.postMessage('qui', [m.port2]); setTimeout(() => ok(false), 1500); });\nasync function relais() { for (const c of await self.clients.matchAll({ type: 'window' })) if (!(await repond(c))) await c.navigate(c.url).catch(() => { }); }")],
    'index.html': [('<title>Duo Pocket</title>', '<title>Duo Preprod</title>\n<meta name="robots" content="noindex">'), ('name="apple-mobile-web-app-title" content="Duo Pocket"', 'name="apple-mobile-web-app-title" content="Duo Preprod"')],
}
def S(n):
    s = rd(os.path.join(src, n))
    for a, b in A_PART.get(n, ()) if PRE else ():
        if s.count(a) != 1: sys.exit(f'preprod : passage introuvable ou en double dans {n} : {a[:60]}')
        s = s.replace(a, b)
    return s
# Garde-fou : tout ce qui est partage entre les pages d'un meme site doit porter un nom de preprod.
def etanche(nom, t):
    for m in re.finditer(r"(?:indexedDB\.(?:open|deleteDatabase)|caches\.(?:open|has)|getDirectoryHandle|new BroadcastChannel|locks\.request)\(\s*([^,)]+)", t):
        if not (m[1].strip("'\"`").startswith(('duo-preprod', 'roms-preprod')) or (nom == 'sw.js' and m[1] == 'V')): sys.exit(f'preprod : {nom} utilise {m[0]}), partage avec la version utilisee')
    if 'localStorage' in t: sys.exit(f'preprod : {nom} utilise localStorage, partage avec la version utilisee')
gz = lambda b: gzip.compress(b, 9, mtime=0)
def safe(js): return js.replace('</script', '<\\/script').replace('<!--', '<\\!--')
def asset(i, data): return f'<script type="application/octet-stream" id="a-{i}">{b64(data)}</script>'
def text(i, data): return f'<script type="text/plain" id="w-{i}">{safe(data)}</script>'
eng = os.path.join(root, 'engine', 'dist'); arc = os.path.join(root, 'archive'); art = os.path.join(root, 'art'); npm = os.environ.get('FONTS', os.path.join(root, 'fonts'))
parts = [asset('engine', gz(rd(eng + '/dsengine.wasm', 'rb'))), asset('unpack', gz(rd(arc + '/unpack.wasm', 'rb'))), asset('starfall', gz(rd(art + '/Starfall.nds', 'rb'))), asset('starcov', rd(art + '/starfall.webp', 'rb'))]
parts += [asset('wave-' + w, rd(f'{art}/{w}.webp', 'rb')) for w in ('soie', 'maree', 'voile', 'echo')]
db = S('db.js')
parts += [text('db', db), text('engine', f"const ENGINE_ID='{ENGINE_ID}';\n" + rd(eng + '/dsengine.js') + '\n' + S('engine.worker.js')), text('import', rd(arc + '/unpack.js') + '\n' + S('import.worker.js')), text('pack', S('pack.worker.js')), text('audio', S('audio.worklet.js'))]
fonts = ''
for fam, f, rng in (('DM Sans', 'dm-sans-latin-wght-normal.woff2', None), ('DM Sans', 'dm-sans-latin-ext-wght-normal.woff2', 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF'), ('Space Grotesk', 'space-grotesk-latin-wght-normal.woff2', None)):
    w = '100 1000' if fam == 'DM Sans' else '300 700'
    fonts += f"@font-face{{font-family:'{fam}';font-style:normal;font-weight:{w};font-display:block;src:url(data:font/woff2;base64,{b64(rd(npm + '/' + f, 'rb'))}) format('woff2');{'unicode-range:' + rng if rng else 'unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD'}}}\n"
fonds = {k: rd(f'{art}/soie-{k}.mp4', 'rb') for k in ('large', 'haut')}; noms = {k: f'fond/soie-{k}-{hashlib.sha256(b).hexdigest()[:8]}.mp4' for k, b in fonds.items()}  # nom lie au contenu : garde sur l'appareil tant qu'il ne change pas
js = f"'use strict';\nconst VERSION='{VERSION}',ENGINE_ID='{ENGINE_ID}',FOND=__FOND__;\n" + '\n'.join([db] + [S(n) for n in ('util.js', 'play.js', 'pads.js', 'sync.js', 'settings.js', 'lib.js', 'bandeau.js', 'boot.js')])
def verify(name, code):  # une erreur de syntaxe arrete l'assemblage
    r = subprocess.run(['node', '--check', '-'], input=code, capture_output=True, text=True)
    if r.returncode: sys.exit(f'{name} : {r.stderr[:1500]}')
verify('page', js.replace('__FOND__', '{}')); verify('sw.js', S('sw.js')); verify('import', db + S('import.worker.js')); verify('moteur', db + S('engine.worker.js')); verify('son', S('audio.worklet.js')); verify('compression', db + S('pack.worker.js'))
html = S('index.html')
def page(links, plus=(), fond='{}'):
    h = html
    for k, v in (('<!--LINKS-->', links), ('/*FONTS*/', fonts), ('/*CSS*/', S('style.css')), ('<!--ASSETS-->', '\n'.join([*parts, *plus])), ('/*JS*/', safe(js.replace('__FOND__', fond, 1)))): h = h.replace(k, v, 1)
    return h
os.makedirs(out + '/icons', exist_ok=True)
icones = art + ('/icons-preprod' if PRE else '/icons')
for i in os.listdir(icones): shutil.copy(f'{icones}/{i}', f'{out}/icons/{i}')
links = '<link rel="manifest" href="manifest.webmanifest">\n<link rel="apple-touch-icon" href="icons/apple-touch-icon.png">\n<link rel="icon" type="image/png" href="icons/icon-192.png">'
shutil.rmtree(out + '/fond', ignore_errors=True); os.makedirs(out + '/fond')
for k, n in noms.items(): open(f'{out}/{n}', 'wb').write(fonds[k])
h = page(links, fond=json.dumps(noms)); build = hashlib.sha256(h.encode()).hexdigest()[:12]; mark = lambda t: t.replace('<!--BUILD-->', f'<meta name="build" content="{build}">', 1); h = mark(h)
open(out + '/index.html', 'w', encoding='utf-8').write(h); open(out + '/sw.js', 'w', encoding='utf-8').write(S('sw.js').replace('__BUILD__', build))
# Ce que l'application Mac ou Windows compare et telecharge. La date ne change que si le contenu change.
vu = json.loads(rd(out + '/version.json')) if os.path.exists(out + '/version.json') else {}
files = {n: hashlib.sha256(rd(f'{out}/{n}', 'rb')).hexdigest() for n in ['index.html', *noms.values()]}
json.dump({'version': VERSION, 'build': build, 'date': vu['date'] if vu.get('files') == files else int(time.time()), 'coque': 1, 'files': files}, open(out + '/version.json', 'w'), indent=1)
json.dump({'name': NOM, 'short_name': NOM, 'description': 'Tes jeux Nintendo DS sur iPhone, Android, Mac, PC et TV.', 'lang': 'fr', 'id': './', 'start_url': './', 'scope': './', 'display': 'standalone', 'display_override': ['standalone', 'fullscreen'], 'orientation': 'any', 'background_color': '#0c0d0f', 'theme_color': '#0c0d0f', 'categories': ['games', 'entertainment'], 'icons': [{'src': 'icons/icon-192.png', 'sizes': '192x192', 'type': 'image/png'}, {'src': 'icons/icon-512.png', 'sizes': '512x512', 'type': 'image/png'}, {'src': 'icons/maskable-512.png', 'sizes': '512x512', 'type': 'image/png', 'purpose': 'maskable'}]}, open(out + '/manifest.webmanifest', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
open(out + '/.nojekyll', 'w').write('')
if PRE: etanche('la page', js + S('import.worker.js') + S('engine.worker.js') + S('pack.worker.js')); etanche('sw.js', S('sw.js')); print('preprod', NUMERO, ':', round(len(h.encode()) / 1e6, 2), 'Mo, build', build); sys.exit()
local = mark(page(f'<link rel="icon" type="image/png" href="data:image/png;base64,{b64(rd(art + "/icons/icon-192.png", "rb"))}">', [asset('fond-large', fonds['large'])])); os.makedirs(root + '/dist', exist_ok=True); open(root + '/dist/Duo Pocket.html', 'w', encoding='utf-8').write(local)
print('index.html', round(len(h.encode()) / 1e6, 2), 'Mo, build', build)
