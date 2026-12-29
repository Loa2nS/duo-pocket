// ---------------------------------------------------------------- Navigation au clavier et a la manette dans l'interface
const Nav = {
  pad: false,
  list() { const s = Sheets.top(), r = s ? s.box : $('#lib'); return $$('button:not(:disabled),input,select,a[href]', r).filter(e => e.offsetParent && e.getClientRects().length && !e.closest('[hidden]')); },
  move(d) {
    const l = this.list(), a = document.activeElement; if (!l.length) return; const cur = l.includes(a) ? a : null;
    if (!cur) { const t = Sheets.top() ? l.find(e => !e.classList.contains('close')) : ($('.tile.sel') || $('#hero .play') || l[0]); return this.focus(t || l[0]); }
    if (cur.type === 'range' && (d === 'left' || d === 'right')) { cur.value = +cur.value + (d === 'right' ? 1 : -1) * (+cur.step || 1); cur.dispatchEvent(new Event('input')); return; }
    const r = cur.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2, v = d === 'up' || d === 'down', s = d === 'down' || d === 'right' ? 1 : -1; let best = null, bs = 1e9;
    for (const e of l) {
      if (e === cur) continue; const q = e.getBoundingClientRect(), x = q.left + q.width / 2, y = q.top + q.height / 2; const main = v ? (s > 0 ? q.top - r.bottom : r.top - q.bottom) : (s > 0 ? q.left - r.right : r.left - q.right), c = v ? (y - cy) * s : (x - cx) * s; if (c <= 4 || main < -Math.min(r.height, q.height) * .55) continue;
      const off = v ? Math.max(0, Math.max(q.left - r.right, r.left - q.right)) + Math.abs(x - cx) * .32 : Math.max(0, Math.max(q.top - r.bottom, r.top - q.bottom)) * 6 + Math.abs(y - cy) * 1.4; if (!v && Math.abs(y - cy) > Math.max(r.height, q.height) * .8) continue; const k = Math.max(0, main) * (v ? 1.6 : 1) + off; if (k < bs) { bs = k; best = e; }
    }
    if (best) this.focus(best);
  },
  focus(e) { e.focus({ preventScroll: true }); if (e.classList.contains('tile') && e.dataset.id) Lib.select(e.dataset.id, true); const top = e.closest('#hero,.top'); if (top && !Sheets.top()) $('#lib').scrollTo({ top: 0, behavior: 'smooth' }); else e.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' }); },
  press() { const a = document.activeElement; if (a && a !== document.body && this.list().includes(a)) { if (a.classList.contains('tile') && a.dataset.id) return Lib.play(a.dataset.id); a.click(); } else if (!Sheets.top()) { const g = Lib.sel(); if (g) Lib.play(g.id); } },
  back() { if (Sheets.top()) { if (!Sheets.top().o.sticky) Sheets.close(); } else if (Lib.q) Lib.search(''); else if (document.body.classList.contains('tv')) Lib.tv(false); },
};
// ---------------------------------------------------------------- Manettes (API standard) et pave tactile PS5 (WebHID)
const Pads = {
  held: 0, rep: 0, id: null, name: '', stick: [128, 96], shown: 0, r2: false, hid: null, hidOn: false, click: false, fx: null,
  scan() { let g = null; for (const p of navigator.getGamepads ? navigator.getGamepads() : []) if (p && p.connected && p.buttons.length >= 10) { if (!g || p.timestamp > g.timestamp) g = p; } return g; },
  update() { // etat affiche
    const g = this.scan(), was = this.id; this.id = g ? g.id : null; this.name = g ? (/dualsense|0ce6|0df2/i.test(g.id) ? 'DualSense' : /dualshock|09cc|05c4/i.test(g.id) ? 'DualShock 4' : /xbox|xinput|045e/i.test(g.id) ? 'Manette Xbox' : /switch|joy-con|057e/i.test(g.id) ? 'Manette Switch' : 'Manette') : '';
    if (!!was !== !!this.id) { document.body.classList.toggle('haspad', !!this.id); if (this.id) { toast(`${this.name} connectée`); this.auto(); } else { In.usePad = false; Nav.pad = false; if (Game.on && !Game.paused) Game.menu(); } if (Game.on) layout(); Lib.hints(); Settings.live(); }
  },
  poll() {
    const g = this.scan(); if (!g) { if (this.id) this.update(); return; } if (g.id !== this.id) this.update();
    const b = i => !!(g.buttons[i] && (g.buttons[i].pressed || g.buttons[i].value > .45)), ax = g.axes, X = ax[0] || 0, Y = ax[1] || 0; let v = 0; for (let i = 0; i < 18; i++) if (b(i)) v |= 1 << i;
    const D = this.held, z = (n, bit) => (D & (1 << bit) ? .32 : .5) < n; if (!(v & (3 << 14))) { if (z(-X, 14)) v |= 1 << 14; else if (z(X, 15)) v |= 1 << 15; } if (!(v & (3 << 12))) { if (z(-Y, 12)) v |= 1 << 12; else if (z(Y, 13)) v |= 1 << 13; }
    const edge = v & ~this.held; this.held = v; if (edge) { if (!Nav.pad) { Nav.pad = true; document.body.classList.add('pad'); document.body.classList.remove('mouse'); if (Game.on && !In.usePad) { In.usePad = true; layout(); } Lib.hints(); } }
    if (Game.on && !Sheets.top()) return this.game(g, v, edge); this.ui(v, edge); In.press('pad', 0);
  },
  ui(v, edge) {
    if (Game.on && !Sheets.top()) return; if (Game.busy) return; const E = i => edge & (1 << i), dir = [['up', 12], ['down', 13], ['left', 14], ['right', 15]].find(d => v & (1 << d[1])), t = performance.now();
    if (!dir) this.rep = 0; else if (edge & (1 << dir[1])) { Nav.move(dir[0]); this.rep = t + 340; } else if (this.rep && t > this.rep) { Nav.move(dir[0]); this.rep = t + 115; }
    if (E(0)) Nav.press(); else if (E(1)) { if (Game.on && Sheets.top()) Sheets.close(); else Nav.back(); } else if ((E(16) || E(9) || E(11))) { if (Sheets.top()) Sheets.close(); else Settings.open(); }
    else if (!Sheets.top()) { if (E(3)) { const g = Lib.sel(); if (g) Lib.card(g.id); } else if (E(2)) { const g = Lib.sel(); if (g) Lib.fav(g.id); } else if (E(4)) Lib.tabStep(-1); else if (E(5)) Lib.tabStep(1); else if (E(8)) Lib.tv(); }
  },
  game(g, v, edge) {
    const H = i => v & (1 << i), E = i => edge & (1 << i), now = performance.now();
    if (E(16) || E(11)) return Game.menu(); if (E(10)) Game.toggleFast();
    // Stylet au joystick droit : le curseur apparait, R2 (ou L3 en maintien) touche l'ecran
    const x = g.axes[2] || 0, y = g.axes[3] || 0, m = Math.hypot(x, y); if (m > .16) { const s = Math.pow((m - .16) / .84, 1.7) * 4.6 / m; this.stick[0] = clamp(this.stick[0] + x * s, 0, 255); this.stick[1] = clamp(this.stick[1] + y * s, 0, 191); this.show(); if (!S.seenPen) { S.seenPen = 1; saveS(); toast('Joystick droit : stylet · R2 pour toucher', { ms: 4500 }); } }
    const vis = now < this.shown, r2 = !!H(7), click = this.click || !!H(17);
    if (r2 && !this.r2 && !vis) Game.toggleSwap(); const down = (r2 && (vis || In.padPen)) || click || this.fingerDown; this.r2 = r2;
    if (down) { if (!In.padPen) In.penTap = 1; In.padPen = true; In.pen = [1, Math.round(this.stick[0]), Math.round(this.stick[1])]; this.show(); } else if (In.padPen) { In.padPen = false; In.pen = [0, In.pen[1], In.pen[2]]; }
    $('#cur').classList.toggle('dn', In.padPen); $('#cur').classList.toggle('on', now < this.shown);
    let k = 0; if (H(15)) k |= K.right; if (H(14)) k |= K.left; if (H(13)) k |= K.down; if (H(12)) k |= K.up; if (H(8)) k |= K.select; if (H(9)) k |= K.start; if (H(0)) k |= K.b; if (H(1)) k |= K.a; if (H(2)) k |= K.y; if (H(3)) k |= K.x; if (H(4)) k |= K.l; if (H(5)) k |= K.r; if (H(6)) k |= K.blow; In.press('pad', k);
  },
  show() { this.shown = performance.now() + 2600; moveCursor(); },
  // Pave tactile DualSense : seuls Chrome et Edge sur ordinateur y donnent acces, apres un accord unique.
  can: () => !!navigator.hid, F: [{ vendorId: 0x054c, productId: 0x0ce6 }, { vendorId: 0x054c, productId: 0x0df2 }],
  async auto() { if (!this.can() || this.hidOn) return; try { const d = (await navigator.hid.getDevices()).find(d => this.F.some(f => f.vendorId === d.vendorId && f.productId === d.productId)); if (d) await this.openHid(d); } catch { } },
  async ask() { try { const [d] = await navigator.hid.requestDevice({ filters: this.F }); if (!d) return false; await this.openHid(d); toast('Pavé tactile activé'); return true; } catch { toast('Pavé tactile indisponible. Débranche puis rebranche la manette.'); return false; } },
  async openHid(d) {
    if (!d.opened) await d.open(); this.hid = d; this.hidOn = true; this.last = null; try { await d.receiveFeatureReport(0x05); } catch { } // en Bluetooth, cette lecture active le rapport complet
    d.oninputreport = e => { const r = padReport(e.reportId, e.data); if (r) this.finger(r); }; navigator.hid.ondisconnect = e => { if (e.device === d) { this.hidOn = false; this.hid = null; this.click = false; this.fingerDown = false; Settings.live(); } }; Settings.live();
  },
  finger(r) {
    if (!Game.on || Game.paused) { this.click = false; this.fingerDown = false; this.last = null; return; }
    if (r.touch) {
      if (S.pad === 'direct') { this.stick = [clamp(r.x / 1919 * 1.16 - .08, 0, 1) * 255, clamp(r.y / 1079 * 1.16 - .08, 0, 1) * 191]; this.fingerDown = true; }
      else { if (this.last && this.last.id === r.id) { const dx = r.x - this.last.x, dy = r.y - this.last.y, a = 1 + Math.min(1.2, Math.hypot(dx, dy) / 60); this.stick[0] = clamp(this.stick[0] + dx * .2 * a, 0, 255); this.stick[1] = clamp(this.stick[1] + dy * .2 * a, 0, 191); } this.fingerDown = false; }
      this.last = r; this.show();
    } else { this.last = null; this.fingerDown = false; }
    this.click = r.click;
  },
};
// Position du doigt dans les rapports DualSense (USB 0x01, Bluetooth 0x31)
function padReport(id, v) {
  const o = id === 0x31 ? 1 : id === 0x01 && v.byteLength >= 60 ? 0 : -1; if (o < 0 || v.byteLength < o + 40) return null; const p = o + 32, c = v.getUint8(p);
  return { touch: !(c & 128), id: c & 127, x: v.getUint8(p + 1) | (v.getUint8(p + 2) & 15) << 8, y: v.getUint8(p + 2) >> 4 | v.getUint8(p + 3) << 4, click: !!(v.getUint8(o + 9) & 2) };
}
function moveCursor() { const r = Screen.rects.find(r => r.i === 1), c = $('#cur'); if (!r || !c) return; c.style.left = r.x + (Pads.stick[0] + .5) / 256 * r.w + 'px'; c.style.top = r.y + (Pads.stick[1] + .5) / 192 * r.h + 'px'; }
// ---------------------------------------------------------------- Clavier (memes touches que l'app Mac, AZERTY et QWERTY)
const KB = { ArrowRight: 'right', ArrowLeft: 'left', ArrowDown: 'down', ArrowUp: 'up', x: 'a', z: 'b', s: 'x', a: 'y', q: 'l', w: 'r', m: 'blow', Enter: 'start', Shift: 'select', Backspace: 'select' };
function keyEvents() {
  const key = e => (e.key.length === 1 ? e.key.toLowerCase() : e.key);
  addEventListener('keydown', e => {
    const k = key(e), typing = /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName) && document.activeElement.type !== 'range'; if (e.metaKey || e.ctrlKey || e.altKey) { if ((e.metaKey || e.ctrlKey) && !Game.on && k === 'o') { e.preventDefault(); Lib.import(); } if ((e.metaKey || e.ctrlKey) && !Game.on && k === 'f') { e.preventDefault(); Lib.openSearch(); } return; }
    if (Game.on && !Sheets.top()) {
      Sound.unlock(); if (!In.usePad) { In.usePad = true; layout(); } if (KB[k]) { e.preventDefault(); if (!e.repeat) In.press('keyb', In.keyb | K[KB[k]]); return; } if (e.repeat) return;
      if (k === 'Escape' || k === ' ' || k === 'p') { e.preventDefault(); Game.menu(); } else if (k === 'f') fullscreen(); else if (k === '2' || k === 'é' || k === 'Tab') { e.preventDefault(); Game.toggleFast(); } else if (k === 'e') Game.toggleSwap(); return;
    }
    if (Game.busy) return; if (k === 'Escape') { e.preventDefault(); if (Sheets.top()) Nav.back(); else if (Lib.q || typing) { Lib.search(''); document.activeElement.blur(); } else Settings.open(); return; }
    if (typing) { if (k === 'Enter' && document.activeElement.closest('.find')) document.activeElement.blur(); return; }
    const d = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }[k]; if (d) { e.preventDefault(); document.body.classList.add('pad'); Nav.move(d); return; }
    if (Sheets.top()) return; if (k === 'Enter' && (document.activeElement === document.body || document.activeElement.classList.contains('tile'))) { e.preventDefault(); Nav.press(); } else if (k === 'i') { const g = Lib.sel(); if (g) Lib.card(g.id); } else if (k === 'f') fullscreen(); else if (k === 't') Lib.tv(); else if (k === '/') { e.preventDefault(); Lib.openSearch(); }
  });
  addEventListener('keyup', e => { const k = key(e); if (KB[k] && In.keyb) In.press('keyb', In.keyb & ~K[KB[k]]); });
  addEventListener('blur', () => { In.clear(); });
  addEventListener('pointermove', e => { if (e.pointerType === 'mouse') { document.body.classList.remove('pad'); document.body.classList.add('mouse'); clearTimeout(keyEvents.t); keyEvents.t = setTimeout(() => document.body.classList.remove('mouse'), 2500); } }, { passive: true });
}
