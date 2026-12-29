// Duo Pocket, application locale pour Mac et Windows.
// La page complete est livree dans l'application : tout fonctionne sans reseau. Quand le site publie une version
// plus recente de la page, elle est telechargee en fond, verifiee fichier par fichier, puis proposee.
'use strict';
const { app, BrowserWindow, Menu, ipcMain, net, protocol, screen, session, shell } = require('electron');
const { createHash } = require('node:crypto'), fs = require('node:fs'), path = require('node:path');

const COQUE = 1;   // version de l'echange entre la page et cette application
const DEPOT = 'https://github.com/Loa2nS/duo-pocket', SITE = (!app.isPackaged && process.env.DUO_SITE) || 'https://loa2ns.github.io/duo-pocket/';
const MAC = process.platform === 'darwin', ORIGINE = 'duo://app', FOND = '#0c0d0f', BARRE = 32;
const donnees = f => path.join(app.getPath('userData'), f);
let win = null, web = null, plusRecent = null, fini = false, demande = false;

protocol.registerSchemesAsPrivileged([{ scheme: 'duo', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } }]);
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
if (process.env.DUO_DONNEES && !app.isPackaged) app.setPath('userData', process.env.DUO_DONNEES);

// ---------------------------------------------------------------- Page : livree avec l'application, ou plus recente et telechargee
const LIVREE = app.isPackaged ? path.join(process.resourcesPath, 'web') : path.join(__dirname, '..', 'docs');
const NOM = /^[\w-]+(?:[./][\w-]+)*$/;   // jamais de chemin qui sort du dossier
const valide = v => !!v && /^[0-9a-f]{12}$/.test(v.build) && Number.isInteger(v.date) && Number.isInteger(v.coque) && !!v.files?.['index.html'] && Object.entries(v.files).every(([n, s]) => NOM.test(n) && /^[0-9a-f]{64}$/.test(s));
const empreinte = b => createHash('sha256').update(b).digest('hex');
function lire(dossier) { try { const v = JSON.parse(fs.readFileSync(path.join(dossier, 'version.json'), 'utf8')); return valide(v) && v.coque <= COQUE && Object.keys(v.files).every(n => fs.existsSync(path.join(dossier, n))) ? { ...v, dossier } : null; } catch { return null; } }
function choisir() {
  let v = lire(LIVREE); try { for (const n of fs.readdirSync(donnees('web'))) { const x = lire(donnees(path.join('web', n))); if (x && (!v || x.date > v.date)) v = x; } } catch { }
  return v;
}
let cherche = 0;
async function chercher() { // une verification au lancement, puis au plus une par heure au retour sur la fenetre
  if (Date.now() - cherche < 36e5) return; cherche = Date.now();
  try {
    const prendre = async f => { const r = await net.fetch(SITE + f, { cache: 'no-store' }); if (!r.ok) throw new Error(f + ' ' + r.status); return Buffer.from(await r.arrayBuffer()); };
    const v = JSON.parse((await prendre('version.json')).toString('utf8')); if (!valide(v) || v.date <= (plusRecent || web).date) return;
    if (v.coque > COQUE) return dire('coque');   // cette page demande une application plus recente
    const cible = donnees(path.join('web', v.build)), tmp = cible + '.partiel'; fs.rmSync(tmp, { recursive: true, force: true });
    for (const [n, s] of Object.entries(v.files)) { const b = await prendre(n + '?b=' + v.build); if (empreinte(b) !== s) throw new Error('fichier different : ' + n); const f = path.join(tmp, n); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, b); }
    fs.writeFileSync(path.join(tmp, 'version.json'), JSON.stringify(v)); fs.rmSync(cible, { recursive: true, force: true }); fs.renameSync(tmp, cible); plusRecent = { ...v, dossier: cible }; dire('maj', v.version);
  } catch { cherche = Date.now() - 33e5; }   // pas de reseau, ou publication en cours : nouvel essai dans 5 minutes au plus tot
}
function ranger() { // garde seulement la page en service
  try { for (const n of fs.readdirSync(donnees('web'))) { const d = donnees(path.join('web', n)); if (d !== web.dossier) fs.rmSync(d, { recursive: true, force: true }); } } catch { }
}

// ---------------------------------------------------------------- Adresse interne duo://app
const TYPES = { html: 'text/html; charset=utf-8', mp4: 'video/mp4', png: 'image/png', json: 'application/json' };
const REGLES = "default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' blob:; worker-src blob:; style-src 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; font-src data:; connect-src 'self' blob: data: https://api.github.com; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
async function servir(q) {
  const u = new URL(q.url), n = decodeURIComponent(u.pathname).slice(1) || 'index.html'; if (u.host !== 'app' || !Object.hasOwn(web.files, n)) return new Response('', { status: 404 });
  const b = await fs.promises.readFile(path.join(web.dossier, n)), h = { 'Content-Type': TYPES[n.split('.').pop()] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp', 'Cross-Origin-Resource-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': REGLES };
  const m = /^bytes=(\d+)-(\d*)$/.exec(q.headers.get('range') || ''); if (!m) return new Response(b, { headers: h });
  const a = +m[1], z = Math.min(m[2] ? +m[2] : b.length - 1, b.length - 1); return a > z ? new Response('', { status: 416 }) : new Response(b.subarray(a, z + 1), { status: 206, headers: { ...h, 'Content-Range': `bytes ${a}-${z}/${b.length}` } });
}

// ---------------------------------------------------------------- Autorisations : seulement ce que la page utilise
const PERMIS = new Set(['fullscreen', 'hid', 'clipboard-sanitized-write', 'persistent-storage', 'screen-wake-lock', 'pointerLock', 'keyboardLock']);
const ps5 = d => d.vendorId === 0x054c && (d.productId === 0x0ce6 || d.productId === 0x0df2);   // DualSense et DualSense Edge
function autoriser(s) {
  s.setSpellCheckerLanguages([]); s.setSpellCheckerEnabled(false);   // pas de dictionnaire a telecharger chez Google
  s.setPermissionCheckHandler((_, p) => PERMIS.has(p)); s.setPermissionRequestHandler((_, p, ok) => ok(PERMIS.has(p)));
  s.setDevicePermissionHandler(d => d.deviceType === 'hid' && ps5(d.device)); s.on('select-hid-device', (e, d, ok) => { e.preventDefault(); ok(d.deviceList.find(ps5)?.deviceId || ''); });
}

// ---------------------------------------------------------------- Fenetre
function place() { // meme taille et meme endroit que la derniere fois, si cet ecran est encore la
  let e = {}; try { e = JSON.parse(fs.readFileSync(donnees('fenetre.json'), 'utf8')); } catch { } const { width: W, height: H } = screen.getPrimaryDisplay().workAreaSize, w = Math.min(e.width || 1360, W), h = Math.min(e.height || 860, H), vue = Number.isInteger(e.x) && screen.getAllDisplays().some(({ workArea: a }) => e.x + w > a.x + 80 && e.x < a.x + a.width - 80 && e.y >= a.y - 8 && e.y < a.y + a.height - 80);
  return { r: { width: w, height: h, ...(vue ? { x: e.x, y: e.y } : {}) }, max: !!e.max };
}
function noter() { if (win && !win.isDestroyed()) try { fs.writeFileSync(donnees('fenetre.json'), JSON.stringify({ ...win.getNormalBounds(), max: win.isMaximized() })); } catch { } }
const dire = (nom, x) => { if (win && !win.isDestroyed()) win.webContents.send('duo:' + nom, x); };
const dehors = u => { if (/^https:\/\/(github\.com|loa2ns\.github\.io)\//.test(u)) shell.openExternal(u); };
function ouvrir() {
  const { r, max } = place(); fini = demande = false;
  win = new BrowserWindow({ ...r, minWidth: 420, minHeight: 560, show: false, title: 'Duo Pocket', backgroundColor: FOND, autoHideMenuBar: true, titleBarStyle: 'hidden', ...(MAC ? { trafficLightPosition: { x: 14, y: 9 } } : { titleBarOverlay: { color: '#00000000', symbolColor: '#d5d9df', height: BARRE } }),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), additionalArguments: ['--duo-version=' + app.getVersion(), '--duo-compte=loa2ns'], contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false } });
  const c = win.webContents; if (max) win.maximize(); win.once('ready-to-show', () => win.show());
  c.setWindowOpenHandler(({ url }) => { dehors(url); return { action: 'deny' }; }); c.on('will-navigate', (e, u) => { if (!u.startsWith(ORIGINE + '/')) { e.preventDefault(); dehors(u); } });
  c.on('render-process-gone', (_, d) => { if (d.reason !== 'clean-exit' && !fini) c.reload(); });
  const plein = () => dire('plein', win.isFullScreen()); win.on('enter-full-screen', plein); win.on('leave-full-screen', plein); c.on('did-finish-load', plein);
  win.on('focus', () => chercher()); win.on('close', e => { noter(); if (fini) return; e.preventDefault(); if (demande) return; demande = true; dire('fermer'); setTimeout(fermer, 6000); });
  win.on('closed', () => { win = null; }); win.loadURL(ORIGINE + '/index.html');
}
// La page range la partie en cours et envoie les sauvegardes avant que la fenetre se ferme.
function fermer() { if (fini || !win) return; fini = true; win.close(); }
ipcMain.on('duo', (e, nom) => {
  if (!win || e.sender !== win.webContents || !e.senderFrame?.url.startsWith(ORIGINE + '/')) return;
  if (nom === 'pret') { setTimeout(chercher, 2500); if (plusRecent && plusRecent !== web) dire('maj', plusRecent.version); }
  else if (nom === 'relancer') { if (plusRecent) { web = plusRecent; ranger(); } win.webContents.reloadIgnoringCache(); } else if (nom === 'ferme') fermer(); else if (nom === 'telecharger') shell.openExternal(DEPOT + '/releases/latest');
});
function menu() {
  if (!MAC) return Menu.setApplicationMenu(null); const l = (label, role, x = {}) => ({ label, role, ...x }), s = { type: 'separator' };
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Duo Pocket', submenu: [l('À propos de Duo Pocket', 'about'), s, l('Masquer Duo Pocket', 'hide'), l('Masquer les autres', 'hideOthers'), l('Tout afficher', 'unhide'), s, l('Quitter Duo Pocket', 'quit')] },
    { label: 'Édition', submenu: [l('Annuler', 'undo'), l('Rétablir', 'redo'), s, l('Couper', 'cut'), l('Copier', 'copy'), l('Coller', 'paste'), l('Tout sélectionner', 'selectAll')] },
    { label: 'Présentation', submenu: [l('Plein écran', 'togglefullscreen')] }, { label: 'Fenêtre', role: 'window', submenu: [l('Réduire', 'minimize'), l('Agrandir', 'zoom'), l('Fermer', 'close')] },
    { label: 'Aide', role: 'help', submenu: [{ label: 'Page du projet', click: () => shell.openExternal(DEPOT) }] },
  ]));
}
if (!app.requestSingleInstanceLock()) app.quit(); else {
  app.setAboutPanelOptions({ applicationName: 'Duo Pocket', copyright: 'Moteur DeSmuME, licence GPL 2 ou ultérieure', website: DEPOT });
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(() => { web = choisir(); if (!web) throw new Error('page absente'); ranger(); protocol.handle('duo', servir); autoriser(session.defaultSession); menu(); ouvrir(); }).catch(e => { console.error(e); require('electron').dialog.showErrorBox('Duo Pocket ne peut pas démarrer', 'Télécharge à nouveau l’application.\n' + e.message); app.exit(1); });
}
