// Import : .nds, .zip, .rar (4 et 5) et .7z. Tout se fait sur l'appareil, par morceaux.
'use strict';
const MAX = 512 * 1048576, say = (t, o) => postMessage({ t, ...o });
let opfs = null, U = null, wasm = null;
const uid = () => 'r-' + (self.crypto && crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2)) + '.nds';
async function canOpfs() {
  if (opfs !== null) return opfs;
  try { const d = await romDir(), f = await d.getFileHandle('essai', { create: true }), h = await f.createSyncAccessHandle(); await h.close(); await d.removeEntry('essai'); opfs = true; } catch { opfs = false; }
  return opfs;
}
// Destination d'une ROM : fichier prive (OPFS) si possible, sinon morceaux en memoire puis IndexedDB.
async function sink() {
  if (await canOpfs()) {
    const name = uid(), d = await romDir(), h = await (await d.getFileHandle(name, { create: true })).createSyncAccessHandle(); let n = 0;
    return { name, write(b) { h.write(b, { at: n }); n += b.length; }, read: (p, l) => { const b = new Uint8Array(l); h.read(b, { at: p }); return b; }, size: () => n, keep: async () => { await h.flush(); await h.close(); return { file: name }; }, blob: async () => { await h.flush(); await h.close(); return (await d.getFileHandle(name)).getFile(); }, drop: async () => { try { h.close(); } catch { } await d.removeEntry(name).catch(() => { }); } };
  }
  const parts = []; let n = 0, b = null; const all = () => b || (b = new Blob(parts));
  return { write(x) { parts.push(x.slice()); n += x.length; }, read: (p, l) => new Uint8Array(new FileReaderSync().readAsArrayBuffer(all().slice(p, p + l))), size: () => n, keep: async id => { try { await DB.put('roms', id, all()); } catch (e) { if (/quota/i.test(e && e.name + e.message)) throw e; await DB.put('roms', id, await all().arrayBuffer()); } return { file: null }; }, blob: async () => all(), drop: async () => { } };
}
const u16 = (b, o) => b[o] | b[o + 1] << 8, u32 = (b, o) => (b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) >>> 0;
function check(h, size) { // Memes regles que l'app Mac
  if (size < 512 || size > MAX) return 'taille';
  if (h[18] === 3) return 'dsi';
  for (const i of [32, 48]) { const s = u32(h, i), c = u32(h, i + 12); if (s < 512 || !c || s > size || c > size - s) return 'illisible'; }
  if (u32(h, 0) === 0x4b50 || (h[0] === 80 && h[1] === 75)) return 'illisible';
  return '';
}
async function ident(s) { // Identifiant identique a celui de Duo Pocket V11 et de l'app Mac
  const size = s.size(), c = Math.min(size, 65536), b = new Uint8Array(4 + c * 5); new DataView(b.buffer).setUint32(0, size, true);
  for (let i = 0; i < 5; i++) b.set(s.read(Math.floor((size - c) * i / 4), c), 4 + i * c);
  return sha256(b);
}
function clean(t) { return t.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/["“”«»]/g, '').replace(/\s+/g, ' ').trim(); }
function fromFile(n) {
  n = n.split(/[\\/]/).pop().replace(/\.(nds|zip|rar|7z)$/i, '').replace(/_/g, ' ');
  const s = n.replace(/^\s*\d{3,4}\s*[-–.]\s*/, '').replace(/\s*[([][^)\]]*[)\]]/g, '').trim(); return clean(s || n) || 'Jeu DS';
}
function banner(s, name) {
  const h = s.read(0, 512), off = u32(h, 0x68), r = { code: String.fromCharCode(...h.subarray(12, 16)).replace(/[^A-Z0-9]/g, ''), title: '', maker: '', icon: null };
  if (off >= 512 && off + 0x840 <= s.size()) {
    const b = s.read(off, 0x840), v = u16(b, 0);
    if ([1, 2, 3, 0x103].includes(v)) {
      const px = new Uint8ClampedArray(4096); let seen = false;
      for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
        const t = (y >> 3) * 4 + (x >> 3), i = (b[32 + t * 32 + (y & 7) * 4 + ((x & 7) >> 1)] >> ((x & 1) * 4)) & 15, c = u16(b, 0x220 + i * 2), o = (y * 32 + x) * 4;
        if (i) { seen = true; for (let k = 0; k < 3; k++) { const q = (c >> (k * 5)) & 31; px[o + k] = (q << 3) | (q >> 2); } px[o + 3] = 255; }
      }
      if (seen) r.icon = px;
      const lang = i => { let t = ''; for (let k = 0; k < 128; k++) { const c = u16(b, 0x240 + i * 256 + k * 2); if (!c || c === 0xffff) break; t += String.fromCharCode(c); } return t; };
      const lines = (lang(2) || lang(1) || lang(0)).split('\n').map(clean).filter(Boolean);
      if (lines.length > 1) r.maker = lines.pop();
      r.title = lines.join(' ');
    }
  }
  if (!r.title || r.title.length < 2) r.title = fromFile(name);
  return r;
}
async function finish(s, name) {
  const h = s.read(0, 512), bad = check(h, s.size());
  if (bad) { await s.drop(); return say('item', { status: 'bad', name, why: bad }); }
  const id = await ident(s), old = await DB.get('games', id);
  if (old && old.here) { await s.drop(); return say('item', { status: 'dup', name, id }); }
  const b = banner(s, name), size = s.size(); let k;
  try { k = await s.keep(id); } catch (e) { await s.drop(); return say('item', { status: 'bad', name, why: /quota|space/i.test(e && e.name + e.message) ? 'place' : 'refus', msg: String(e) }); }
  say('item', { status: 'new', name, game: { id, file: k.file, size, code: b.code, title: b.title, maker: b.maker, fileName: name.split(/[\\/]/).pop() }, icon: b.icon });
}
async function unpacker() {
  if (U) return U;
  U = await DuoUnpack({ src: (...a) => U.o.src(...a), entry: (...a) => U.o.entry(...a), data: (...a) => U.o.data(...a), end: (...a) => U.o.end(...a), instantiateWasm(imp, cb) { WebAssembly.instantiate(wasm, imp).then(r => cb(r.instance || r, r.module || wasm)); return {}; } });
  return U;
}
function pass(blob, o) {
  const fr = new FileReaderSync(); U.o = { src(p, d, l) { l = Math.min(l, blob.size - p); if (l <= 0) return 0; try { U.HEAPU8.set(new Uint8Array(fr.readAsArrayBuffer(blob.slice(p, p + l))), d); return l; } catch { return -1; } }, entry: () => 0, data: () => 1, end: () => 1, ...o };
  const n = U._up_run(blob.size); return { n, err: U.UTF8ToString(U._up_error()) };
}
async function archive(blob, name, depth) {
  await unpacker(); const list = []; let i = 0;
  const p1 = pass(blob, { entry(n, s) { const ok = !/__MACOSX\/|(^|[\\/])\./.test(n) && (/\.nds$/i.test(n) ? s >= 512 && s <= MAX : depth < 2 && /\.(zip|rar|7z)$/i.test(n)); if (ok) list.push({ i, n, s }); i++; return 0; } });
  if (!list.length) return say('item', { status: 'bad', name, why: /encrypt|chiffre|passphrase/i.test(p1.err) ? 'mdp' : p1.n < 0 ? 'archive' : 'vide' });
  for (const e of list) e.sink = await sink();
  let j = 0, cur = null, done = 0; const total = list.reduce((a, e) => a + e.s, 0);
  const r = pass(blob, {
    entry(n) { cur = list.find(e => e.i === j) || null; j++; return cur ? 1 : 0; },
    data(p, l) { try { cur.sink.write(U.HEAPU8.subarray(p, p + l)); } catch { cur.full = true; return 0; } done += l; if (done % 16777216 < l) say('progress', { name: cur.n.split(/[\\/]/).pop(), f: done / total }); return 1; },
    end(ok) { if (cur) cur.ok = !!ok; return 1; },
  });
  for (const e of list) {
    const label = e.n.split(/[\\/]/).pop();
    if (!e.ok || e.sink.size() !== e.s) { await e.sink.drop(); say('item', { status: 'bad', name: label, why: e.full ? 'place' : /encrypt|chiffre|passphrase/i.test(r.err) ? 'mdp' : 'archive' }); continue; }
    if (/\.nds$/i.test(e.n)) await finish(e.sink, label);
    else { const b = await e.sink.blob(); await archive(b, label, depth + 1); await e.sink.drop(); }
  }
}
async function raw(blob, name) {
  if (blob.size > MAX) return say('item', { status: 'bad', name, why: 'taille' });
  const s = await sink();
  try { for (let p = 0; p < blob.size; p += 8388608) { s.write(new Uint8Array(await blob.slice(p, p + 8388608).arrayBuffer())); if (blob.size > 33554432) say('progress', { name, f: p / blob.size }); } }
  catch (e) { await s.drop(); return say('item', { status: 'bad', name, why: /quota|space|storage/i.test(String(e)) ? 'place' : 'illisible' }); }
  return finish(s, name);
}
onmessage = async e => {
  const { files, wasm: w } = e.data; wasm = w; let k = 0;
  for (const f of files) {
    say('file', { name: f.name, k: ++k, n: files.length });
    try {
      const h = new Uint8Array(await f.slice(0, 8).arrayBuffer()), sig = String.fromCharCode(...h);
      if (/\.(zip|rar|7z)$/i.test(f.name) || sig.startsWith('PK\x03\x04') || sig.startsWith('Rar!') || sig.startsWith('7z\xbc\xaf')) await archive(f, f.name, 0);
      else if (/\.(sav|dsv)$/i.test(f.name)) say('item', { status: 'bad', name: f.name, why: 'sav' });
      else await raw(f, f.name);
    } catch (x) { say('item', { status: 'bad', name: f.name, why: /quota|space/i.test(String(x)) ? 'place' : 'illisible', msg: String(x) }); }
  }
  say('done', {});
};
