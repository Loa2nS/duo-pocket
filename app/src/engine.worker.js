// Fil du moteur : emulation, son, sauvegardes. La page ne fait qu'afficher et transmettre les commandes.
'use strict';
const FPS = 59.8261;
let M, G = null, rom = null, port = null, running = false, busy = false;
let rate = 48000, spf = rate / FPS, level = 0, levelAt = 0, produced = 0, goal = 0, lastReport = -1e9, reported = 0;
let keys = 0, tap = 0, pen = [0, 0, 0], penTap = 0, speed = 1, fluid = true, hz = 60;
let scale = 1, wantHd = false, flat = 0, poly3d = 0, hdBad = false;
let drawMs = 6, skipMs = 5, ffMs = 12, frames = 0, drawn = 0, skipped = 0, under = 0, statAt = 0, work = 0;
let dirty = 0, lastHash = '', saving = Promise.resolve(), device = '', pool = [];
const say = (t, o, tr) => postMessage({ t, ...o }, tr || []);
const now = () => performance.now();

function romRead(pos, ptr, len) {
  if (pos >= rom.size) return 0;
  len = Math.min(len, rom.size - pos);
  const dst = M.HEAPU8.subarray(ptr, ptr + len);
  if (rom.h) return rom.h.read(dst, { at: pos });
  dst.set(new Uint8Array(new FileReaderSync().readAsArrayBuffer(rom.blob.slice(pos, pos + len)))); return len;
}
async function openRom(r) {
  if (r.bytes) return { size: r.bytes.length, blob: new Blob([r.bytes]) };
  if (r.file) {
    const f = await (await romDir()).getFileHandle(r.file);
    try { let h; try { h = await f.createSyncAccessHandle({ mode: 'read-only' }); } catch { h = await f.createSyncAccessHandle(); } return { size: await h.getSize(), h }; }
    catch { const b = await f.getFile(); return { size: b.size, blob: b }; }
  }
  let b = await DB.get('roms', r.id); if (!b) throw new Error('rom'); if (b instanceof ArrayBuffer) b = new Blob([b]); return { size: b.size, blob: b };
}
const put = b => { const p = M._dp_alloc(b.length); M.HEAPU8.set(b, p); return p; };

let boot0 = null;
// Moteur neuf : cartouche et sauvegarde du jeu en place, juste avant la premiere image. Renvoie 1 si la ROM est lue.
async function boot(sav) {
  const m = boot0;
  M = await DuoEngine({
    romRead, print() {}, printErr() {},
    instantiateWasm(imp, cb) {
      WebAssembly.instantiate(m.wasm, imp).then(r => cb(r.instance || r, r.module || m.wasm), e => say('error', { code: 'wasm', msg: String(e) }));
      return {};
    },
  });
  M._dp_init(rate); M._dp_opt(0, m.opts.lang); scale = 1;
  if (m.opts.nick) { const n = m.opts.nick.slice(0, 10), p = M._dp_alloc(20); for (let i = 0; i < n.length; i++) M.HEAPU16[(p >> 1) + i] = n.charCodeAt(i); M._dp_nickname(p, n.length); M._dp_free(p); }
  if (sav && sav.length) M.HEAPU8.set(sav, M._dp_save_prepare(sav.length));
  return M._dp_load(rom.size);
}
// Un point illisible ne doit jamais empecher de jouer : en cas d'echec, l'appelant repart d'un moteur neuf.
function restore(raw) { let p = 0; try { p = put(raw); return M._dp_state_load(p, raw.length) === 1; } catch { return false; } finally { try { if (p) M._dp_free(p); } catch { } } }
const stateOf = async key => { const st = await DB.get('states', key); return st && st.eng === ENGINE_ID ? gunzip(st.gz) : null; };
const savNow = () => { const n = M._dp_save_size(), p = M._dp_save_ptr(); return n && p ? M.HEAPU8.slice(p, p + n) : null; };

async function load(m) {
  boot0 = m; G = m.game; device = m.device; rate = m.rate; spf = rate / FPS; speed = 1; fluid = m.opts.fluid; wantHd = m.opts.hd; hdBad = false;
  rom = await openRom(m.rom);
  const s = await DB.get('saves', G.id), sav = s && s.bytes; if (sav && sav.length) lastHash = s.hash;
  const r = await boot(sav);
  if (r !== 1) return say('error', { code: r === -1001 ? 'crypt' : 'rom' });
  let resumed = false;
  if (m.state) {
    const raw = await stateOf(m.state).catch(() => null);
    if (raw) { resumed = restore(raw); if (!resumed) await boot(sav); }
    M._dp_save_changed();
  }
  if (wantHd) setScale(2);
  say('ready', { resumed, asked: !!m.state });
}
function setScale(s) { if (s !== scale) { scale = s; M._dp_opt(1, s); say('scale', { s }); } }

// ---- Cadence : le tampon audio sert d'horloge, l'ecran donne le rythme.
function drain() { const t = now(); level -= (t - levelAt) * rate / 1000; levelAt = t; if (level < -spf * 6) level = -spf * 6; }
function report(d) { // [reserve, recus, manques, reserve visee]
  if (!d || d.length !== 4) return;
  lastReport = now(); under = d[2]; reported = d[1]; goal = d[3];
  if (running) { level = d[0] + (produced - d[1]); levelAt = lastReport; }
}
function one(draw) {
  const a = now(); const k = keys | tap;
  const n = M._dp_frame(draw ? 1 : 0, k, pen[0] || penTap ? 1 : 0, pen[1], pen[2]);
  frames++; if (draw) drawn++; else skipped++;
  if (M._dp_save_changed()) dirty = frames;
  const d = now() - a; work += d;
  if (draw) drawMs += (d - drawMs) * .06; else skipMs += (d - skipMs) * .06;
  return n;
}
function pcm(n) { const p = M._dp_audio() >> 1; return M.HEAP16.slice(p, p + n * 2); }
function sendPcm(a) { produced += a.length >> 1; level += a.length >> 1; if (port) port.postMessage(a.buffer, [a.buffer]); }
function step(draw) {
  if (speed === 1) { sendPcm(pcm(one(draw))); }
  else {
    // Avance rapide : N images par tour. Le son garde sa hauteur : fondu du debut vers la fin du lot.
    // Si l'appareil ne tient pas la vitesse demandee, le lot dure plus longtemps au lieu de couper le son.
    const N = Math.max(1, Math.min(speed, 1 + Math.floor(Math.max(0, 48 - drawMs) / Math.max(.5, skipMs)))), src = [], t0 = now(); let tot = 0;
    for (let i = 0; i < N; i++) { const a = pcm(one(draw && i === N - 1)); src.push(a); tot += a.length >> 1; }
    ffMs += (now() - t0 - ffMs) * .2;
    const all = new Int16Array(tot * 2); let o = 0; for (const a of src) { all.set(a, o); o += a.length; }
    const L = Math.max(1, Math.min(tot, Math.round(spf * Math.max(1, ffMs * 1.12 * FPS / 1000)))), out = new Int16Array(L * 2), d = (tot - L) * 2;
    for (let i = 0; i < L; i++) { const w = i / L, k = i * 2; out[k] = all[k] * (1 - w) + all[k + d] * w; out[k + 1] = all[k + 1] * (1 - w) + all[k + 1 + d] * w; }
    sendPcm(out);
  }
  tap = 0; penTap = 0;
  if (draw) picture();
}
function picture() {
  const w = 256 * scale, h = 384 * scale, n = w * h * 4, p = M._dp_video();
  let b = pool.pop(); if (!b || b.byteLength !== n) b = new ArrayBuffer(n);
  new Uint8Array(b).set(M.HEAPU8.subarray(p, p + n)); say('frame', { b, w, h }, [b]);
}
function pump(tick) {
  if (!running || busy) return;
  drain();
  // Ecran a 60 Hz : une image par rafraichissement. Sinon (economie d'energie a 30 Hz, 120 Hz, page chargee), c'est le son qui rythme.
  const lock = hz > 57.5 && hz < 62.5, target = goal || spf * 2.6, low = target - spf * (lock ? 1.1 : .8); let n = 0;
  if (lock ? tick && level < target + spf * 1.4 : level < target) n = 1;
  if (level + n * spf < low) n = Math.min(4, Math.ceil((low - level) / spf));
  if (n > 1 && drawMs > 40) n = 1;
  for (let i = 0; i < n; i++) step(i === n - 1 || !fluid);
  if (n) after();
}
function after() {
  if (dirty && frames - dirty > 20) { dirty = 0; flushSave(); }
  // Qualite automatique : HD ×2 tant que la machine suit et qu'il y a de la 3D a affiner.
  if (wantHd) {
    if (M._dp_polys() > 0) { flat = 0; poly3d++; } else if (++flat > 240) poly3d = 0;
    if (scale > 1 && (drawMs > 12.4 || flat > 240)) { if (drawMs > 12.4 && poly3d) hdBad = true; setScale(1); drawMs = Math.min(drawMs, 9); }
    else if (scale === 1 && !hdBad && poly3d > 30 && drawMs < 6.5) { setScale(2); }
  }
  const t = now();
  if (t - statAt > 1000) { if (statAt) say('stats', { fps: frames * 1000 / (t - statAt), shown: drawn * 1000 / (t - statAt), ms: work / Math.max(1, frames), under, scale }); statAt = t; frames = 0; drawn = 0; skipped = 0; work = 0; if (dirty) dirty = 1; }
}
async function flushSave() {
  const n = M._dp_save_size(); if (!n) return;
  const p = M._dp_save_ptr(), bytes = M.HEAPU8.slice(p, p + n);
  saving = saving.then(async () => {
    const hash = (await sha256(bytes)).slice(0, 20); if (hash === lastHash) return;
    const old = await DB.get('saves', G.id) || {};
    const rec = { bytes, hash, at: Date.now(), dev: device, base: old.base || null, root: old.root || lineage() }; // base : derniere version synchronisee
    await DB.put('saves', G.id, rec); lastHash = hash; say('saved', { at: rec.at, hash });
  }).catch(e => say('savefail', { msg: String(e && e.name || e) }));
  return saving;
}
async function saveState(key, extra) {
  busy = true;
  try {
    dirty = 0; await flushSave();
    const n = M._dp_state_save(0); if (!n) throw new Error('etat');
    const p = M._dp_state_ptr(), raw = M.HEAPU8.slice(p, p + n); M._dp_state_free();
    const f = M._dp_video(), px = M.HEAPU8.slice(f, f + 256 * scale * 384 * scale * 4);
    say('shot', { key, b: px.buffer, w: 256 * scale, h: 384 * scale }, [px.buffer]);
    busy = false; levelAt = now();
    const gz = await gzip(raw);
    const rec = { gz, at: Date.now(), hash: lastHash, eng: ENGINE_ID, dev: device, ...extra };
    await DB.put('states', key, rec); say('state', { key, at: rec.at, size: gz.length });
  } catch (e) { say('statefail', { key, msg: String(e && e.name || e) }); } finally { busy = false; }
}
onmessage = async e => {
  const m = e.data;
  switch (m.t) {
    case 'load': try { await load(m); } catch (x) { say('error', { code: x && x.message === 'rom' ? 'absent' : 'load', msg: String(x) }); } break;
    case 'port': port = m.port; port.onmessage = v => { report(v.data); pump(false); }; break;
    case 'tick': keys = m.k; tap |= m.tap; if (m.p) { pen = m.p; if (m.pt) penTap = 1; } hz = m.hz; pump(true); break;
    case 'back': if (pool.length < 4) pool.push(m.b); break;
    case 'run': if (!running) { running = true; level = 0; levelAt = now(); statAt = 0; produced = reported; if (port) port.postMessage('flush'); } break;
    case 'pause': running = false; keys = tap = penTap = 0; pen = [0, 0, 0]; if (port) port.postMessage('mute'); break;
    case 'speed': speed = m.v; break;
    case 'opt': if ('fluid' in m) fluid = m.fluid; if ('hd' in m) { wantHd = m.hd; hdBad = false; if (!wantHd) setScale(1); else { poly3d = 999; drawMs = 5; } if (!running) { M._dp_frame(1, 0, 0, 0, 0); picture(); } } break;
    case 'state': await saveState(m.key, m.extra); break;
    case 'loadstate': {
      busy = true; let ok = false;
      const raw = await stateOf(m.key).catch(() => null);
      if (raw) {
        const n = M._dp_state_save(0), u = M._dp_state_ptr(), undo = n ? M.HEAPU8.slice(u, u + n) : null; M._dp_state_free(); const sav = savNow();
        ok = restore(raw); if (!ok) { const hd = scale; await boot(sav); if (undo) restore(undo); if (hd > 1) setScale(hd); }
      }
      M._dp_save_changed(); if (ok) { if (M._dp_save_size()) dirty = 1; else lastHash = ''; } busy = false; levelAt = now(); M._dp_frame(1, 0, 0, 0, 0); picture(); say('loaded', { ok }); break;
    }
    case 'reset': M._dp_reset(); break;
    case 'close': running = false; if (m.key) await saveState(m.key, m.extra); else { dirty = 0; await flushSave(); } await saving; if (rom && rom.h) rom.h.close(); say('closed'); break;
  }
};
