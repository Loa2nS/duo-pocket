// Hors ligne : l'app entiere tient dans quelques fichiers, gardes sur l'appareil.
const B = '0ea67c243425', V = 'duo-pocket-' + B, FILES = ['manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];
async function fill() {
  const c = await caches.open(V), get = async f => { const r = await fetch(new Request(`${f}?b=${B}`, { cache: 'reload' })); if (!r.ok) throw new Error(f); return r; };
  // Le serveur peut servir l'ancienne page quelques minutes apres une publication : dans ce cas on echoue, et le navigateur reessaie plus tard.
  const r = await get('index.html'); if (!(await r.clone().text()).includes(`content="${B}"`)) throw new Error('version');
  await c.put('index.html', r); for (const f of FILES) await c.put(f, await get(f));
}
self.addEventListener('install', e => e.waitUntil(fill().then(() => (self.registration.active ? null : self.skipWaiting()))));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('duo-pocket-') && n !== V).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('message', e => { if (e.data === 'go') self.skipWaiting(); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(caches.open(V).then(async c => (await c.match(e.request.mode === 'navigate' ? 'index.html' : e.request, { ignoreSearch: true })) || fetch(e.request)));
});
