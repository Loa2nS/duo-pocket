// Fil du moteur : emulation, son, sauvegardes. La page ne fait qu'afficher et transmettre les commandes.
'use strict';
const FPS = 59.8261;
let M, G = null, rom = null, port = null, sh = null, shd = null, beat = 0, running = false, busy = false;
let rate = 48000, spf = rate / FPS, level = 0, levelAt = 0, produced = 0, goal = 0, lastReport = -1e9, reported = 0;
let keys = 0, tap = 0, pen = [0, 0, 0], penTap = 0, speed = 1, fluid = true, hz = 60;
let scale = 1, wantHd = false, flat = 0, poly3d = 0;
let drawMs = 6, skipMs = 5, ffMs = 12, frames = 0, drawn = 0, skipped = 0, under = 0, fix = 0, statAt = 0, work = 0;
let dirty = 0, lastHash = '', saving = Promise.resolve(), flushing = 0, device = '', pool = [], ahead = null, born = 0, hdAt = 0, hdFail = 0;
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
  boot0 = m; G = m.game; device = m.device; rate = m.rate; spf = rate / FPS; speed = 1; fluid = m.opts.fluid; wantHd = m.opts.hd;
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
  born = now(); say('ready', { resumed, asked: !!m.state }); // la double definition arrive ensuite, voir after()
}
function setScale(s) { if (s !== scale) { scale = s; M._dp_opt(1, s); say('scale', { s }); } }

// ---- Cadence : le tampon audio sert d'horloge, l'ecran donne le rythme.
function drain() { const t = now(); level -= (t - levelAt) * rate / 1000; levelAt = t; if (level < -spf * 6) level = -spf * 6; }
function report(d) { // [reserve, recus, coupures, reserve visee, retouches, heure]
  if (!d || d.length !== 6) return;
  lastReport = now(); under = d[2]; reported = d[1]; goal = d[3]; fix = d[4];
  if (running) { level = d[0] + (produced - d[1]) - Math.max(0, Date.now() - d[5]) * rate / 1000; levelAt = lastReport; }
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
function sendPcm(a) {
  const k = a.length >> 1; produced += k; level += k;
  if (sh) { const C = shd.length >> 1, i = sh[0] & (C - 1), m = Math.min(k, C - i); shd.set(a.subarray(0, m * 2), i * 2); if (m < k) shd.set(a.subarray(m * 2), 0); Atomics.store(sh, 0, (sh[0] + k) | 0); }
  else if (port) port.postMessage(a.buffer, [a.buffer]);
}
// Liaison avec la sortie son. En memoire partagee quand la page y a droit : entiers [0] ecrits [1] lus [2] ordre [3] type d'ordre
// [4] reserve [5] recus [6] coupures [7] reserve visee [8] retouches [9] position de depart [10] dernier ordre execute [11] battement, puis le son.
function openPort(m) {
  if (m.sab) { sh = new Int32Array(m.sab, 0, 16); shd = new Int16Array(m.sab, 64, 32768); }
  else { sh = null; port = m.port; port.onmessage = v => { report(v.data); if (fresh(v.data[5])) pump(false); }; }
}
function order(type) { // 1 : repartir de zero, 2 : silence
  if (sh) { if (type === 1) Atomics.store(sh, 9, sh[0]); Atomics.store(sh, 3, type); Atomics.add(sh, 2, 1); clearInterval(beat); beat = type === 1 ? setInterval(() => pump(false), 4) : 0; }
  else if (port) port.postMessage(type === 1 ? 'flush' : 'mute');
}
let pulse = 0, pulseAt = -1e9;
function alive() { const c = Atomics.load(sh, 11); if (c !== pulse) { pulse = c; pulseAt = now(); } return now() - pulseAt < 160 && Atomics.load(sh, 10) > 0; }
function listen() { // reserve exacte, lue directement
  const done = Atomics.load(sh, 10) === sh[2]; under = sh[6]; goal = sh[7]; fix = sh[8]; lastReport = now(); levelAt = lastReport;
  level = done ? sh[4] + ((sh[0] - Atomics.load(sh, 1)) | 0) : (sh[0] - sh[9]) | 0;
}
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
// Un ordre qui a attendu derriere un calcul ne relance pas de calcul : il met seulement les touches a jour.
// Sans cela, sur une machine trop lente pour un jeu, les ordres s'empilent et tout prend du retard.
const fresh = at => Date.now() - at < 25;
function pump(tick) {
  if (!running || busy) return;
  if (sh && alive()) listen(); else drain(); // son suspendu par le navigateur : le temps reel prend le relais
  // Ecran a 60 Hz : une image par rafraichissement. Sinon (economie d'energie a 30 Hz, 120 Hz, page chargee), c'est le son qui rythme.
  // Avant une sauvegarde automatique, on prend deux images d'avance : le son ne s'arrete pas pendant la copie.
  const lock = hz > 57.5 && hz < 62.5, target = (goal || spf * 2.6) + (ahead ? spf * 2 : 0), low = target - spf * (lock ? 1.1 : .8); let n = 0;
  if (lock ? tick && level < target + spf * 1.4 : level < target) n = 1;
  if (level + n * spf < low) n = Math.min(4, Math.ceil((low - level) / spf));
  if (n > 1) { const c = speed > 1 ? ffMs : drawMs; n = Math.min(n, 1 + Math.floor(Math.max(0, 45 - c) / Math.max(1, speed > 1 ? ffMs : fluid ? skipMs : drawMs))); } // rattrapage : 45 ms de calcul d'affilee au plus
  for (let i = 0; i < n; i++) step(i === n - 1 || !fluid);
  if (n) after();
  if (ahead && !dirty && !flushing && (level > target - spf * .7 || now() > ahead.end)) { const a = ahead; ahead = null; saveSoft(a.key); }
}
function after() {
  if (dirty && frames - dirty > 20) { dirty = 0; flushSave(); }
  // Qualite automatique : HD ×2 tant que la machine suit et qu'il y a de la 3D a affiner.
  if (wantHd) {
    if (M._dp_polys() > 0) { flat = 0; poly3d++; } else if (++flat > 240) poly3d = 0;
    // Le navigateur optimise le moteur pendant les premieres secondes : on attend, et on laisse trois essais.
    const t = now();
    if (scale > 1 && ((drawMs > 12.4 && t - hdAt > 1200) || drawMs > 19 || flat > 240)) { if (drawMs > 12.4 && poly3d) { hdFail++; hdAt = t + 9000; } setScale(1); drawMs = Math.min(drawMs, 9); }
    else if (scale === 1 && hdFail < 3 && poly3d > 30 && drawMs < 6.8 && t > hdAt && t - born > 2500) { hdAt = t; setScale(2); }
  }
  const t = now();
  if (t - statAt > 1000) { if (statAt) say('stats', { fps: frames * 1000 / (t - statAt), shown: drawn * 1000 / (t - statAt), ms: work / Math.max(1, frames), under, fix, scale }); statAt = t; frames = 0; drawn = 0; skipped = 0; work = 0; if (dirty) dirty = 1; }
}
async function flushSave() {
  const n = M._dp_save_size(); if (!n) return;
  const p = M._dp_save_ptr(), bytes = M.HEAPU8.slice(p, p + n); flushing++;
  saving = saving.then(async () => {
    const hash = (await sha256(bytes)).slice(0, 20); if (hash === lastHash) return;
    const old = await DB.get('saves', G.id) || {};
    const rec = { bytes, hash, at: Date.now(), dev: device, base: old.base || null, root: old.root || lineage() }; // base : derniere version synchronisee
    await DB.put('saves', G.id, rec); lastHash = hash; say('saved', { at: rec.at, hash });
  }).catch(e => say('savefail', { msg: String(e && e.name || e) })).then(() => { flushing--; });
  return saving;
}
function snapshot(key) {
  const n = M._dp_state_save(0); if (!n) return null;
  const p = M._dp_state_ptr(), raw = M.HEAPU8.slice(p, p + n); M._dp_state_free();
  const f = M._dp_video(), px = M.HEAPU8.slice(f, f + 256 * scale * 384 * scale * 4);
  say('shot', { key, b: px.buffer, w: 256 * scale, h: 384 * scale }, [px.buffer]); return raw;
}
// Sauvegarde automatique en pleine partie : une copie rapide ici, la compression dans un autre fil.
function saveSoft(key) { const raw = snapshot(key); if (raw) say('pack', { key, raw: raw.buffer, rec: { at: Date.now(), hash: lastHash, eng: ENGINE_ID, dev: device } }, [raw.buffer]); }
async function saveState(key, extra) {
  busy = true;
  try {
    dirty = 0; await flushSave();
    const raw = snapshot(key); if (!raw) throw new Error('etat');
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
    case 'port': openPort(m); break;
    case 'tick': keys = m.k; tap |= m.tap; if (m.p) { pen = m.p; if (m.pt) penTap = 1; } hz = m.hz; if (fresh(m.at)) pump(true); break;
    case 'back': if (pool.length < 4) pool.push(m.b); break;
    case 'run': if (!running) { running = true; level = 0; levelAt = now(); statAt = 0; produced = reported; order(1); } break;
    case 'pause': running = false; ahead = null; keys = tap = penTap = 0; pen = [0, 0, 0]; order(2); break;
    case 'speed': speed = m.v; break;
    case 'opt': if ('fluid' in m) fluid = m.fluid; if ('hd' in m) { wantHd = m.hd; hdFail = hdAt = 0; if (!wantHd) setScale(1); else { poly3d = 999; drawMs = 5; } if (!running) { M._dp_frame(1, 0, 0, 0, 0); picture(); } } break;
    case 'state': if (m.soft) { if (running) ahead = { key: m.key, end: now() + 600 }; } else { ahead = null; await saveState(m.key, m.extra); } break;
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
    case 'close': running = false; ahead = null; clearInterval(beat); if (m.key) await saveState(m.key, m.extra); else { dirty = 0; await flushSave(); } await saving; if (rom && rom.h) rom.h.close(); say('closed'); break;
  }
};
