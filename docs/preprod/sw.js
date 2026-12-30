// Hors ligne : l'app entiere tient dans quelques fichiers, gardes sur l'appareil.
const B = 'accbf0ee8a3a', V = 'duo-preprod-page-' + B, FILES = ['manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];
async function fill() {
  const c = await caches.open(V), get = async f => { const r = await fetch(new Request(`${f}?b=${B}`, { cache: 'reload' })); if (!r.ok) throw new Error(f); return r; };
  // Le serveur peut servir l'ancienne page quelques minutes apres une publication : dans ce cas on echoue, et le navigateur reessaie plus tard.
  const r = await get('index.html'); if (!(await r.clone().text()).includes(`content="${B}"`)) throw new Error('version');
  await c.put('index.html', r); for (const f of FILES) await c.put(f, await get(f));
}
self.addEventListener('install', e => e.waitUntil(fill().then(() => (self.registration.active ? null : self.skipWaiting()))));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('duo-preprod-page-') && n !== V).map(n => caches.delete(n)))).then(() => self.clients.claim()).then(() => { relais(); })));
const repond = c => new Promise(ok => { const m = new MessageChannel(); m.port1.onmessage = () => ok(true); c.postMessage('qui', [m.port2]); setTimeout(() => ok(false), 1500); });
async function relais() { for (const c of await self.clients.matchAll({ type: 'window' })) if (!(await repond(c))) await c.navigate(c.url).catch(() => { }); }
self.addEventListener('message', e => { if (e.data === 'go') self.skipWaiting(); });
// Isole la page (rien d'exterieur ne peut s'y inserer) : le navigateur autorise alors la memoire partagee, utilisee pour le son.
const alone = r => { const h = new Headers(r.headers); h.set('Cross-Origin-Opener-Policy', 'same-origin'); h.set('Cross-Origin-Embedder-Policy', 'require-corp'); return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h }); };
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const nav = e.request.mode === 'navigate';
  e.respondWith(caches.open(V).then(async c => { const r = (await c.match(nav ? 'index.html' : e.request, { ignoreSearch: true })) || await fetch(e.request); return nav && r.ok ? alone(r) : r; }));
});
