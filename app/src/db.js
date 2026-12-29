// Base locale (IndexedDB), partagee par la page et les workers.
const DB = (() => {
  const STORES = ['games', 'roms', 'saves', 'states', 'shots', 'covers', 'kv'];
  let p = null, ram = null;
  const open = () => p || (p = new Promise((ok, ko) => {
    const r = indexedDB.open('duo-pocket', 1);
    r.onupgradeneeded = () => { for (const s of STORES) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s); };
    r.onsuccess = () => { const d = r.result; d.onversionchange = () => { d.close(); p = null; }; d.onclose = () => { p = null; }; ok(d); };
    r.onerror = () => { p = null; ko(r.error); };
  }));
  // Stockage interdit (apercu dans une autre app, page isolee) : on travaille en memoire, rien n'est garde.
  const memory = () => { const M = {}, S = s => (M[s] ||= new Map()), keys = s => [...S(s).keys()].sort(); return { get: (s, k) => S(s).get(k), put: (s, k, v) => { S(s).set(k, v); return k; }, del: (s, k) => { S(s).delete(k); }, putNewer: (s, k, v) => { S(s).set(k, v); }, keys, all: s => [...S(s).values()], prefix: (s, q) => keys(s).filter(k => k.startsWith(q)) }; };
  const ready = (async () => { for (let i = 0; i < 3; i++) { try { await open(); return; } catch { await new Promise(r => setTimeout(r, 150)); } } ram = memory(); })();
  const run = async (store, mode, fn, retry = true) => {
    try {
      const d = await open();
      return await new Promise((ok, ko) => {
        const t = d.transaction(store, mode); let q;
        t.oncomplete = () => ok(q && q.result); t.onerror = t.onabort = () => ko(t.error || new Error('IndexedDB'));
        q = fn(t.objectStore(store));
      });
    } catch (e) {
      // iOS coupe parfois la connexion apres une mise en veille : on rouvre une fois.
      if (!retry || (e && e.name === 'QuotaExceededError')) throw e;
      p = null; return run(store, mode, fn, false);
    }
  };
  const idb = {
    get: (s, k) => run(s, 'readonly', o => o.get(k)),
    put: (s, k, v) => run(s, 'readwrite', o => o.put(v, k)),
    del: (s, k) => run(s, 'readwrite', o => o.delete(k)),
    // N'ecrase jamais une valeur plus recente (champ at)
    putNewer: (s, k, v) => run(s, 'readwrite', o => { const q = o.get(k); q.onsuccess = () => { if (!(q.result && q.result.at > v.at)) o.put(v, k); }; return q; }),
    keys: s => run(s, 'readonly', o => o.getAllKeys()),
    all: s => run(s, 'readonly', o => o.getAll()),
    // Cles commencant par un prefixe
    prefix: (s, pre) => run(s, 'readonly', o => o.getAllKeys(IDBKeyRange.bound(pre, pre + '\uffff'))),
  }, api = { get mem() { return !!ram; } };
  for (const k of Object.keys(idb)) api[k] = async (...a) => { await ready; return (ram || idb)[k](...a); };
  return api;
})();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
// SHA-256 de secours quand crypto.subtle n'est pas disponible (page ouverte en local dans certains navigateurs).
function sha256js(m) {
  const K = [], H = []; let n = 2, c = 0; const f = x => ((x - Math.floor(x)) * 4294967296) | 0;
  while (c < 64) { let ok = true; for (let i = 2; i * i <= n; i++) if (n % i === 0) { ok = false; break; } if (ok) { if (c < 8) H[c] = f(Math.sqrt(n)); K[c++] = f(Math.cbrt(n)); } n++; }
  const l = m.length, N = ((l + 72) >> 6) << 6, b = new Uint8Array(N); b.set(m); b[l] = 128; const v = new DataView(b.buffer); v.setUint32(N - 8, Math.floor(l / 536870912)); v.setUint32(N - 4, l << 3);
  const w = new Int32Array(64), r = (x, k) => (x >>> k) | (x << (32 - k));
  for (let o = 0; o < N; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = v.getInt32(o + i * 4);
    for (let i = 16; i < 64; i++) { const a = w[i - 15], d = w[i - 2]; w[i] = (w[i - 16] + (r(a, 7) ^ r(a, 18) ^ (a >>> 3)) + w[i - 7] + (r(d, 17) ^ r(d, 19) ^ (d >>> 10))) | 0; }
    let [a, e2, c2, d, e, f2, g, h] = H;
    for (let i = 0; i < 64; i++) { const t1 = (h + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f2) ^ (~e & g)) + K[i] + w[i]) | 0, t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & e2) ^ (a & c2) ^ (e2 & c2))) | 0; h = g; g = f2; f2 = e; e = (d + t1) | 0; d = c2; c2 = e2; e2 = a; a = (t1 + t2) | 0; }
    [a, e2, c2, d, e, f2, g, h].forEach((x, i) => { H[i] = (H[i] + x) | 0; });
  }
  const out = new DataView(new ArrayBuffer(32)); H.forEach((x, i) => out.setInt32(i * 4, x)); return out.buffer;
}
const sha256 = async b => hex(self.crypto && crypto.subtle ? await crypto.subtle.digest('SHA-256', b) : sha256js(b));
const pipe = async (b, T, k) => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new T(k))).arrayBuffer());
const gzip = b => (self.CompressionStream ? pipe(b, CompressionStream, 'gzip') : Promise.resolve(b));
const gunzip = async b => (b[0] === 31 && b[1] === 139 ? pipe(b, DecompressionStream, 'gzip') : b);
const lineage = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7); // lignee d'une sauvegarde : nouvelle quand on repart de zero ou d'un fichier importe
const romDir = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('roms', { create: true });
