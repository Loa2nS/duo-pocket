// Reglages enregistres sur l'appareil
const DEF = { size: 100, screens: 'both', land: 'side', desk: 'stack', sound: true, silent: false, blow: false, fluid: true, quality: 'hd', fast: 2, lang: 2, nick: '', fps: false, pad: 'cursor', wave: 'soie', anim: null, color: 'argent', sort: 'recent', dens: 2, tv: false, demo: true };
let S = { ...DEF };
const saveS = () => DB.put('kv', 'settings', S).catch(() => { });

// ---------------------------------------------------------------- Son
const Sound = {
  ctx: null, node: null, gain: null, ready: null,
  // A appeler dans un geste (clic, touche) : les navigateurs l'exigent.
  unlock() {
    try { if (navigator.audioSession) navigator.audioSession.type = S.silent ? 'playback' : 'ambient'; } catch { }
    if (!this.ctx) {
      const C = window.AudioContext || window.webkitAudioContext; if (!C) return null;
      this.ctx = new C({ latencyHint: 'interactive' });
      this.ready = this.ctx.audioWorklet ? this.ctx.audioWorklet.addModule(assetUrl['w-audio'] ||= URL.createObjectURL(new Blob([$('#w-audio').textContent], { type: 'text/javascript' }))).then(() => true, () => false) : Promise.resolve(false);
    }
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => { });
    return this.ctx;
  },
  async connect(worker) {
    this.drop(); if (!this.ctx || !await this.ready) return false;
    this.node = new AudioWorkletNode(this.ctx, 'duo-out', { numberOfInputs: 0, outputChannelCount: [2] }); this.gain = this.ctx.createGain(); this.gain.gain.value = S.sound ? 1 : 0;
    this.node.connect(this.gain).connect(this.ctx.destination);
    const sab = this.shared(64 + 65536); if (sab) try { this.node.port.postMessage({ sab }); worker.postMessage({ t: 'port', sab }); this.mode = 'partage'; return true; } catch { } // refus du navigateur : on passe par des messages
    this.mode = 'messages'; const c = new MessageChannel(); this.node.port.postMessage({ port: c.port2 }, [c.port2]); worker.postMessage({ t: 'port', port: c.port1 }, [c.port1]); return true;
  },
  // Memoire partagee, si la page est isolee (voir sw.js). Certains navigateurs ne la donnent que par WebAssembly.
  shared(n) { if (!self.crossOriginIsolated) return null; try { const p = Math.ceil(n / 65536); const b = self.SharedArrayBuffer ? new SharedArrayBuffer(n) : new WebAssembly.Memory({ initial: p, maximum: p, shared: true }).buffer; return b; } catch { return null; } },
  set() { if (this.gain) this.gain.gain.setTargetAtTime(S.sound ? 1 : 0, this.ctx.currentTime, .015); },
  drop() { if (this.node) { this.node.disconnect(); this.gain.disconnect(); this.node = null; } },
};

// ---------------------------------------------------------------- Image
const Screen = {
  cv: null, gl: null, ctx: null, tex: null, tw: 0, th: 0, rects: [], last: null, prog: null,
  init() {
    this.cv = $('#cv'); const gl = this.cv.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    if (!gl) { this.ctx = this.cv.getContext('2d', { alpha: false }); this.tmp = document.createElement('canvas'); return; }
    this.cv.addEventListener('webglcontextlost', e => e.preventDefault()); this.cv.addEventListener('webglcontextrestored', () => { this.setup(); this.draw(); });
    this.gl = gl; this.setup();
  },
  setup() {
    const gl = this.gl, sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); return o; }, p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, 'attribute vec2 a;varying vec2 v;uniform vec4 u;void main(){v=u.xy+a*u.zw;gl_Position=vec4(a.x*2.-1.,1.-a.y*2.,0.,1.);}'));
    // m : 0 pixels nets sans deformation, 1 image lissee
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, 'precision highp float;varying vec2 v;uniform sampler2D t;uniform vec2 s;uniform vec2 k;uniform vec2 y;uniform float m;void main(){vec2 p=v*s;vec2 i=floor(p),f=p-i;vec2 q=m<.5?clamp(f*k,0.,.5)+clamp((f-1.)*k+.5,0.,.5):f*f*f*(f*(f*6.-15.)+10.);vec2 c=(i+q)/s;if(m>.5){p=v*s-.5;i=floor(p);f=p-i;f=f*f*f*(f*(f*6.-15.)+10.);c=(i+f+.5)/s;}c.y=clamp(c.y,y.x,y.y);gl_FragColor=vec4(texture2D(t,c).rgb,1.);}'));
    gl.linkProgram(p); gl.useProgram(p); this.u = {}; for (const n of ['u', 't', 's', 'k', 'y', 'm']) this.u[n] = gl.getUniformLocation(p, n);
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW); const a = gl.getAttribLocation(p, 'a'); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    this.tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.tex); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    this.tw = this.th = 0;
  },
  size(w, h) { const d = Math.min(devicePixelRatio || 1, 3), W = Math.round(w * d), H = Math.round(h * d); this.d = d; if (this.cv.width !== W || this.cv.height !== H) { this.cv.width = W; this.cv.height = H; } },
  put(f) { const old = this.last; this.last = f; if (old && old.b) Game.recycle(old.b); this.fresh = true; },
  draw() {
    const f = this.last; if (!f) return; const d = this.d, px = new Uint8Array(f.b);
    if (this.gl) {
      const gl = this.gl; if (gl.isContextLost()) return;
      if (this.tw !== f.w || this.th !== f.h) { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, f.w, f.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, px); this.tw = f.w; this.th = f.h; } else if (this.fresh) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, f.w, f.h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      gl.viewport(0, 0, this.cv.width, this.cv.height); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.uniform1f(this.u.m, S.quality === 'smooth' ? 1 : 0); gl.uniform2f(this.u.s, f.w, f.h);
      for (const r of this.rects) { const x = Math.round(r.x * d), y = Math.round(r.y * d), w = Math.round(r.w * d), h = Math.round(r.h * d), o = r.i ? .5 : 0; gl.viewport(x, this.cv.height - y - h, w, h); gl.uniform4f(this.u.u, 0, o, 1, .5); gl.uniform2f(this.u.k, w / f.w, h / (f.h / 2)); gl.uniform2f(this.u.y, o + .5 / f.h, o + .5 - .5 / f.h); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }
    } else {
      this.tmp.width = f.w; this.tmp.height = f.h; this.tmp.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(f.b), f.w, f.h), 0, 0);
      const c = this.ctx; c.fillStyle = '#000'; c.fillRect(0, 0, this.cv.width, this.cv.height); c.imageSmoothingEnabled = S.quality === 'smooth';
      for (const r of this.rects) c.drawImage(this.tmp, 0, r.i ? f.h / 2 : 0, f.w, f.h / 2, r.x * d, r.y * d, r.w * d, r.h * d);
    }
    this.fresh = false;
  },
};
function shotUrl(m, w = 192) { // Vignette des deux ecrans
  const a = document.createElement('canvas'); a.width = m.w; a.height = m.h; a.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(m.b), m.w, m.h), 0, 0);
  const c = document.createElement('canvas'); c.width = w; c.height = w * 1.5; const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(a, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', .78);
}

// ---------------------------------------------------------------- Commandes
// bits : 0 droite, 1 gauche, 2 bas, 3 haut, 4 select, 5 start, 6 B, 7 A, 8 Y, 9 X, 10 L, 11 R, 14 souffle
const K = { right: 1, left: 2, down: 4, up: 8, select: 16, start: 32, b: 64, a: 128, y: 256, x: 512, l: 1024, r: 2048, blow: 16384 };
const In = {
  touch: 0, keyb: 0, pad: 0, tap: 0, pen: [0, 128, 96], penTap: 0, ptr: new Map(), zones: [], penId: null, src: '',
  get held() { return this.touch | this.keyb | this.pad; },
  press(src, v) { const add = v & ~this[src]; this[src] = v; this.tap |= add; },
  clear() { this.touch = this.keyb = 0; this.tap = this.penTap = 0; this.pen = [0, this.pen[1], this.pen[2]]; this.ptr.clear(); this.penId = null; this.padPen = false; paintPad(); },
  penAt(x, y, down) { const r = Screen.rects.find(r => r.i === 1); if (!r) return; const px = clamp(Math.floor((x - r.x) * 256 / r.w), 0, 255), py = clamp(Math.floor((y - r.y) * 192 / r.h), 0, 191); if (down && !this.pen[0]) this.penTap = 1; this.pen = [down ? 1 : 0, px, py]; },
};
let ctl = {}; // elements des touches tactiles
function buildPad() {
  const z = $('#padz'), D = (id, d, a) => `<g data-d="${id}"><path d="${d}"/><path class="a" d="${a}"/></g>`;
  const dp = h('div', { id: 'dpad', html: `<svg viewBox="0 0 132 132">${D('up', 'M46 40V12A9 9 0 0 1 55 3H77A9 9 0 0 1 86 12V40L66 60Z', 'M66 15 75 27H57Z')}${D('right', 'M92 46H120A9 9 0 0 1 129 55V77A9 9 0 0 1 120 86H92L72 66Z', 'M117 66 105 75V57Z')}${D('down', 'M86 92V120A9 9 0 0 1 77 129H55A9 9 0 0 1 46 120V92L66 72Z', 'M66 117 57 105H75Z')}${D('left', 'M40 86H12A9 9 0 0 1 3 77V55A9 9 0 0 1 12 46H40L60 66Z', 'M15 66 27 57V75Z')}</svg>` });
  ctl = { dpad: dp }; for (const [k, t, c] of [['x', 'X'], ['y', 'Y'], ['a', 'A'], ['b', 'B'], ['l', 'L', 'pill'], ['r', 'R', 'pill'], ['select', 'SELECT', 'pill'], ['start', 'START', 'pill'], ['fast', '×2', 'pill'], ['menu', ic('menu', 22), 'pill'], ['blow', ic('wind', 21), 'pill']]) ctl[k] = h('div.k' + (c ? '.' + c : ''), null, t);
  z.replaceChildren(dp, ...Object.entries(ctl).filter(([k]) => k !== 'dpad').map(([, e]) => e)); layout();
}
const safe = () => { const s = getComputedStyle(document.documentElement), g = n => { probe.style.height = s.getPropertyValue(n); return probe.offsetHeight || 0; }; return { t: g('--st'), b: g('--sb'), l: g('--sl'), r: g('--sr') }; };
let probe;
function layout() {
  const st = $('#stage'); if (st.hidden) return; probe ||= document.body.appendChild(h('div', { style: 'position:absolute;visibility:hidden;width:1px;pointer-events:none' }));
  const W = st.clientWidth, H = st.clientHeight, s = safe(), touch = coarse() && !In.usePad && !document.body.classList.contains('tv'), land = W > H; Screen.size(W, H);
  const k = Math.min(S.size / 100, land ? 9 : (W - 6) / 298), list = S.screens === 'top' && touch ? [0] : S.screens === 'touch' && touch ? [1] : (Game.swap ? [1, 0] : [0, 1]); let R = [];
  const z = $('#padz'); z.hidden = !touch; document.body.classList.remove('over');
  const zone = (id, x, y, w, hh, o = {}) => { const e = ctl[id]; e.style.left = x + 'px'; e.style.top = y + 'px'; e.style.width = w + 'px'; e.style.height = hh + 'px'; if (o.f) e.style.fontSize = o.f + 'px'; In.zones.push({ id, x, y, w, h: hh, cx: x + w / 2, cy: y + hh / 2, m: o.m ?? 10 }); };
  In.zones = []; if (touch) ctl.blow.hidden = !S.blow; const fastTxt = '×' + S.fast; if (ctl.fast && ctl.fast.textContent !== fastTxt) ctl.fast.textContent = fastTxt;
  if (touch && !land) {
    const need = 175 * k + 8, top = s.t + 2, n = list.length, w = Math.min(W, (H - top - s.b - need - (n - 1) * 3 - 4) / n * 4 / 3), hh = w * .75;
    list.forEach((i, j) => R.push({ i, x: (W - w) / 2, y: top + j * (hh + 3), w, h: hh }));
    const y0 = top + n * hh + (n - 1) * 3 + 6, free = H - y0 - s.b, u = 44 * k, P = 3 * u, B = 52 * k, C = P + 6 * k, extra = Math.max(0, free - need), py = y0 + 36 * k + Math.min(extra * .45, 90) + 2, m = Math.max(10, 14 * k);
    zone('l', m, y0, 74 * k, 34 * k, { f: 14 * k, m: 12 }); zone('r', W - m - 74 * k, y0, 74 * k, 34 * k, { f: 14 * k, m: 12 });
    place('dpad', m - 2, py + 2, P, P); abxy(W - m - C + 2, py - 1, C, B, k);
    const cw = Math.max(54, W - 2 * (m + C) - 18), cx = W / 2, bh = 30 * k, c3 = S.blow ? 3 : 2, bw = Math.min(58 * k, (W - 2 * (m + 74 * k) - 8 * (c3 + 1)) / c3), ax = cx - (c3 * bw + (c3 - 1) * 8) / 2;
    zone('menu', ax, y0 + 1, bw, 32 * k, { m: 6 }); if (S.blow) zone('blow', ax + bw + 8, y0 + 1, bw, 32 * k, { m: 6 }); zone('fast', ax + (c3 - 1) * (bw + 8), y0 + 1, bw, 32 * k, { f: 14 * k, m: 6 });
    if (W - 2 * (m + C) - 14 >= 54) { const sw = Math.min(70 * k, cw); zone('select', cx - sw / 2, py + P / 2 - bh - 5, sw, bh, { f: 10.5 * k, m: 7 }); zone('start', cx - sw / 2, py + P / 2 + 7, sw, bh, { f: 10.5 * k, m: 7 }); }
    else { // grandes touches : cote a cote en bas, dans les coins libres entre la croix et le bouton B
      const x1 = m + 2 * u + 4, x2 = W - m - C + (C - B) / 2 - 2, sw = Math.min(70 * k, (x2 - x1 - 8) / 2), y = py + P - bh + 2; zone('select', (x1 + x2) / 2 - sw - 4, y, sw, bh, { f: 10.5, m: 3 }); zone('start', (x1 + x2) / 2 + 4, y, sw, bh, { f: 10.5, m: 3 });
    }
  } else if (touch) {
    const n = list.length, L = Math.max(s.l, 8), Rr = Math.max(s.r, 8), k2 = Math.min(k, 1.05), P = 126 * k2, B = 49 * k2, C = 130 * k2, bot = Math.max(s.b, 6);
    const w = n === 1 ? Math.min((H - 6) * 4 / 3, W - 2 * 150) : Math.min((W - L - Rr - 2 * 74 * k2 - 6) / 2, (H - 8 - 46) * 4 / 3), hh = w * .75, tot = n * w + (n - 1) * 5; list.forEach((i, j) => R.push({ i, x: (W - tot) / 2 + j * (w + 5), y: 4, w, h: hh }));
    if (4 + hh > H - bot - P) document.body.classList.add('over');
    zone('l', L, 10, 66 * k2, 40 * k2, { f: 14 * k2, m: 12 }); zone('r', W - Rr - 66 * k2, 10, 66 * k2, 40 * k2, { f: 14 * k2, m: 12 }); place('dpad', L, H - bot - P, P, P); abxy(W - Rr - C, H - bot - C, C, B, k2);
    const by = H - bot - 32, g = 8, ids = ['select', 'menu', ...(S.blow ? ['blow'] : []), 'fast', 'start'], bw = Math.min(68, (W - L - Rr - P - C - 24 - g * (ids.length - 1)) / ids.length); let x = W / 2 - (ids.length * bw + (ids.length - 1) * g) / 2; for (const id of ids) { zone(id, x, by, bw, 32, { f: id === 'fast' ? 14 : 10.5, m: 6 }); x += bw + g; }
  } else {
    const m = s.t, ord = Game.swap ? [1, 0] : [0, 1], mode = W < H ? 'stack' : S.desk;
    if (mode === 'side') { const w = Math.min((W - 8) / 2, (H - m) * 4 / 3), hh = w * .75; ord.forEach((i, j) => R.push({ i, x: (W - 2 * w - 8) / 2 + j * (w + 8), y: m + (H - m - hh) / 2, w, h: hh })); }
    else if (mode === 'big') { let hh = H - m, w = hh * 4 / 3, w2 = W - w - 10; if (w2 < w * .3) { w2 = W * .23; w = W - w2 - 10; hh = w * .75; } w2 = Math.min(w2, w * .62); const tot = w + 10 + w2; const y = m + (H - m - hh) / 2; R.push({ i: ord[0], x: (W - tot) / 2, y, w, h: hh }, { i: ord[1], x: (W - tot) / 2 + w + 10, y: y + hh - w2 * .75, w: w2, h: w2 * .75 }); }
    else { const w = Math.min(W, (H - m) / 1.5), hh = w * .75; ord.forEach((i, j) => R.push({ i, x: (W - w) / 2, y: m + (H - m - 2 * hh) / 2 + j * hh, w, h: hh })); }
  }
  Screen.rects = R; Screen.draw(); moveCursor();
}
function place(id, x, y, w, hh) { const e = ctl[id]; e.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${hh}px`; In.zones.push({ id, x, y, w, h: hh, cx: x + w / 2, cy: y + hh / 2, m: 12 }); }
function abxy(x, y, C, B, k) { const g = C - B, f = 18 * k, set = (id, X, Y) => { const e = ctl[id]; e.style.cssText = `left:${X}px;top:${Y}px;width:${B}px;height:${B}px;font-size:${f}px`; In.zones.push({ id, round: true, cx: X + B / 2, cy: Y + B / 2, r: B / 2 }); }; set('x', x + g / 2, y); set('y', x, y + g / 2); set('a', x + g, y + g / 2); set('b', x + g / 2, y + g); }
function hit(x, y, start) { // Touches sous un doigt. Entre deux boutons ronds, les deux s'enfoncent.
  const o = []; for (const z of In.zones) {
    if (z.round) { const d = Math.hypot(x - z.cx, y - z.cy); if (d < z.r * 1.24) o.push([z.id, d]); }
    else if (z.id === 'dpad') { const dx = x - z.cx, dy = y - z.cy, d = Math.hypot(dx, dy), R = z.w / 2; if (d < R * 1.3 && d > R * .16) { const a = Math.atan2(dy, dx) * 180 / Math.PI; if (Math.abs(a) < 67) o.push(['right', 0]); if (Math.abs(a) > 113) o.push(['left', 0]); if (a > 23 && a < 157) o.push(['down', 0]); if (a < -23 && a > -157) o.push(['up', 0]); } }
    else if (x > z.x - z.m && x < z.x + z.w + z.m && y > z.y - z.m && y < z.y + z.h + z.m) o.push([z.id, start ? 1 : 1]);
  } return o.map(e => e[0]);
}
function refreshTouch() { let v = 0; for (const p of In.ptr.values()) for (const id of p.ids) v |= K[id] || 0; In.press('touch', v); paintPad(); }
function paintPad() { if (!ctl.a) return; const v = In.touch; for (const id of ['a', 'b', 'x', 'y', 'l', 'r', 'select', 'start', 'blow']) ctl[id].classList.toggle('on', !!(v & K[id])); $$('[data-d]', ctl.dpad).forEach(g => g.classList.toggle('on', !!(v & K[g.dataset.d]))); ctl.fast.classList.toggle('act', Game.speed > 1); }
function stageEvents() {
  const st = $('#stage');
  st.addEventListener('pointerdown', e => {
    if (!Game.on || Sheets.top()) return; if (e.target.closest && e.target.closest('button')) return; e.preventDefault(); Sound.unlock(); Nav.pad = false; if (e.pointerType === 'touch' && In.usePad) { In.usePad = false; layout(); }
    if (e.button > 0) { Game.menu(); return; }
    const ids = $('#padz').hidden ? [] : hit(e.clientX, e.clientY, true);
    if (ids.includes('menu')) return Game.menu(); if (ids.includes('fast')) { Game.toggleFast(); return; }
    const r = Screen.rects.find(r => r.i === 1), inside = r && e.clientX >= r.x && e.clientX < r.x + r.w && e.clientY >= r.y && e.clientY < r.y + r.h;
    if (inside && (!ids.length || !document.body.classList.contains('over'))) { if (In.penId == null) { In.penId = e.pointerId; In.penAt(e.clientX, e.clientY, true); } return; }
    if (ids.length || !$('#padz').hidden) { In.ptr.set(e.pointerId, { ids }); refreshTouch(); }
  }, { passive: false });
  st.addEventListener('pointermove', e => {
    if (In.penId === e.pointerId) { const l = e.getCoalescedEvents ? e.getCoalescedEvents() : []; const q = l[l.length - 1] || e; In.penAt(q.clientX, q.clientY, true); return; }
    const p = In.ptr.get(e.pointerId); if (!p) return; const n = hit(e.clientX, e.clientY).filter(i => i !== 'menu' && i !== 'fast'); if (n.join() !== p.ids.join()) { p.ids = n; refreshTouch(); }
  });
  const up = e => { if (In.penId === e.pointerId) { In.penId = null; In.pen = [0, In.pen[1], In.pen[2]]; return; } if (In.ptr.delete(e.pointerId)) refreshTouch(); };
  st.addEventListener('pointerup', up); st.addEventListener('pointercancel', up); st.addEventListener('contextmenu', e => e.preventDefault());
  for (const t of ['touchstart', 'touchmove', 'touchend', 'gesturestart', 'dblclick']) st.addEventListener(t, e => e.preventDefault(), { passive: false });
}

// ---------------------------------------------------------------- Partie en cours
const Game = {
  on: false, g: null, hold: null, w: null, paused: true, speed: 1, swap: false, t0: 0, played: 0, stats: null, raf: 0, hz: 60, busy: false,
  recycle(b) { if (this.w) this.w.postMessage({ t: 'back', b }, [b]); },
  // mode : 'resume' (dernier point de reprise), 'cart' (depuis la cartouche) ou la cle d'un point de sauvegarde
  async start(g, mode = 'resume') {
    if (this.on || this.busy) return; this.busy = true; Sound.unlock(); Sheets.closeAll();
    const load = $('#load'), st = $('#stage'); load.replaceChildren(h('img', { src: coverOf(g), alt: '' }), h('div', null, g.title), h('small', null, 'Chargement…')); load.hidden = false; load.style.opacity = 1; st.hidden = false; $('#lib').inert = true; document.body.classList.add('playing'); Wall.sync();
    const fail = async msg => { this.busy = false; this.end(); toast(msg, { ms: 6000 }); };
    try {
      if (Sync.on) { $('small', load).textContent = 'Recherche de ta dernière progression…'; await Promise.race([Sync.pull(), sleep(2600)]); $('small', load).textContent = 'Chargement…'; }
      this.hold = g.id; g = Lib.get(g.id) || g;
      let state = null; const save = await DB.get('saves', g.id), auto = await DB.get('states', g.id + '|auto');
      if (mode === 'resume' && auto && auto.eng === ENGINE_ID) { if (!save || !save.hash || auto.hash === save.hash || auto.at > save.at) state = g.id + '|auto'; else this.note = 'Sauvegarde plus récente trouvée · démarrage depuis la cartouche'; } else if (mode !== 'resume' && mode !== 'cart') state = mode;
      this.g = g; this.swap = false; this.speed = 1; this.stats = null; Screen.last = null; $('#badge').classList.remove('on'); In.usePad = Nav.pad || (!coarse()); In.clear(); buildPad();
      const ctx = Sound.ctx, w = this.w = workerOf('engine'); let ok, ko; const ready = new Promise((a, b) => { ok = a; ko = b; });
      w.onerror = e => ko(new Error('moteur ' + (e.message || ''))); w.onmessage = e => this.msg(e.data, ok, ko); await Sound.connect(w);
      const mod = await wasmOf('engine'), rom = g.demo ? { bytes: await gunzip(asset('starfall')) } : { id: g.id, file: g.file };
      const m = { t: 'load', wasm: mod, rate: ctx ? ctx.sampleRate : 48000, game: { id: g.id }, rom, state, device: Dev.id, opts: { hd: S.quality === 'hd', fluid: S.fluid, lang: S.lang, nick: S.nick } };
      w.postMessage(m); const r = await Promise.race([ready, sleep(45000).then(() => { throw new Error('delai'); })]);
      this.on = true; this.busy = false; this.resumed = r.resumed; this.t0 = 0; this.played = 0; Lib.launched(g); this.run(true); this.loop();
      setTimeout(() => { load.style.opacity = 0; setTimeout(() => { load.hidden = true; }, 250); }, 120);
      if (this.note) { toast(this.note, { ms: 5000 }); this.note = null; } else if (r.asked && !r.resumed) toast('Point de reprise illisible · démarrage depuis la cartouche'); else if (ctx && ctx.state !== 'running') setTimeout(() => { if (ctx.state !== 'running') toast('Clique ou touche l’écran pour activer le son', { ms: 5000 }); }, 900);
      else if (!coarse() && !Nav.pad && !S.seenKeys) { toast('Échap : menu rapide   ·   F : plein écran', { ms: 4500 }); S.seenKeys = 1; saveS(); }
      if (!isIOS) history.pushState({ jeu: 1 }, ''); // bouton retour d'Android. Pas sur iPhone : le bord gauche declencherait un retour en jouant.
    } catch (e) {
      console.error('Lancement', e); const c = e instanceof WebAssembly.CompileError ? 'wasm' : e.code || e.message; return fail(c === 'crypt' ? 'Cette ROM est chiffrée. Il faut une copie déchiffrée de ta cartouche.' : c === 'absent' ? 'Le fichier du jeu est introuvable. Importe-le à nouveau.' : c === 'rom' ? 'Ce fichier n’est pas un jeu DS lisible.' : c === 'wasm' ? 'Ce navigateur est trop ancien pour le moteur. Il faut iOS ou Safari 16.4, Chrome ou Edge 91, au minimum.' : 'Lancement impossible. Relance l’app puis réessaie.');
    }
  },
  msg(m, ok, ko) {
    switch (m.t) {
      case 'ready': ok(m); break; case 'error': { const e = new Error(m.msg || m.code); e.code = m.code; if (this.on) toast('Le moteur s’est arrêté : ' + m.code); ko(e); break; }
      case 'frame': Screen.put(m); break; case 'stats': this.stats = m; if (S.fps) $('#fps').textContent = `${m.fps.toFixed(0)} i/s · ${m.ms.toFixed(1)} ms · ×${m.scale}${m.under ? ' · son ' + m.under : ''}`; break;
      case 'scale': break; case 'saved': Lib.saved(this.g, m.at); break; case 'savefail': toast('Sauvegarde impossible : espace insuffisant sur l’appareil', { ms: 7000 }); break;
      case 'shot': Pack.shot(m); break;
      case 'state': if (this.wait && this.wait.key === m.key) { this.wait.ok(m); this.wait = null; } Lib.stated(this.g, m); if (this.onshot) this.onshot(); break; case 'statefail': if (this.wait) { this.wait.ok(null); this.wait = null; } toast('Point de reprise non enregistré : ' + (/quota/i.test(m.msg) ? 'espace insuffisant' : 'réessaie')); break;
      case 'pack': Pack.run(m); break;
      case 'loaded': toast(m.ok ? 'Point de sauvegarde chargé' : 'Point de sauvegarde illisible'); break; case 'closed': if (this.bye) this.bye(); break;
    }
  },
  run(v) { // reprise ou pause
    if (!this.w) return; if (v && this.paused) { Sound.unlock(); this.paused = false; // apres un appel ou Siri, iOS veut un geste pour rendre le son
      this.t0 = performance.now(); this.w.postMessage({ t: 'run' }); Wake.on(); } else if (!v && !this.paused) { this.paused = true; this.count(); In.clear(); this.w.postMessage({ t: 'pause' }); Wake.off(); }
  },
  count() { if (this.t0) { this.played += (performance.now() - this.t0) / 1000; this.t0 = 0; } const s = Math.floor(this.played); if (s > 0) { this.played -= s; Lib.time(this.g, s); } },
  loop() {
    let prev = 0, acc = [], saveAt = performance.now();
    const f = t => {
      if (!this.on) return; this.raf = requestAnimationFrame(f); if (prev) { const d = t - prev; if (d > 2 && d < 60) { acc.push(d); if (acc.length > 40) { acc.sort((a, b) => a - b); this.hz = 1000 / acc[20]; acc = []; } } } prev = t;
      Pads.poll(); if (Screen.fresh) Screen.draw(); if (this.paused) return;
      const p = In.pen; this.w.postMessage({ t: 'tick', k: In.held, tap: In.tap, p, pt: In.penTap, hz: this.hz, at: Date.now() }); In.tap = 0; In.penTap = 0;
      if (t - saveAt > 60000) { saveAt = t; this.count(); this.t0 = performance.now(); this.w.postMessage({ t: 'state', key: this.g.id + '|auto', soft: 1 }); }
    }; this.raf = requestAnimationFrame(f);
  },
  state(key, extra) { return new Promise(ok => { this.wait = { key, ok }; this.w.postMessage({ t: 'state', key, extra }); setTimeout(() => ok(null), 9000); }); },
  toggleFast(v) { this.speed = v ?? (this.speed > 1 ? 1 : S.fast); if (this.w) this.w.postMessage({ t: 'speed', v: this.speed }); $('#badge').textContent = '×' + this.speed; $('#badge').classList.toggle('on', this.speed > 1 && $('#padz').hidden); paintPad(); },
  toggleSwap() { this.swap = !this.swap; layout(); },
  menu() {
    if (!this.on || Sheets.top() || this.leaving) return; this.run(false); this.state(this.g.id + '|auto'); let act = null; const t = this.stats, g = this.g;
    const go = f => () => { act = f; Sheets.close(s); };
    const pts = h('div.pts'), s = Sheets.open({ cls: 'quick', title: g.title, sub: t ? `${t.fps.toFixed(0)} images/s · ${t.ms.toFixed(1)} ms par image${t.scale > 1 ? ' · HD ×' + t.scale : ''}` : 'En pause', body: [
      h('button.play.full', { onclick: go(null) }, ic('play', 22), 'Reprendre'), h('div.acts', { style: { 'margin-top': '12px' } }, h('button.btn', { style: { flex: '1' }, onclick: go(() => { this.toggleFast(); this.run(true); }) }, ic('fast', 20), this.speed > 1 ? 'Vitesse normale' : `Vitesse ×${S.fast}`), h('button.btn', { style: { flex: '1' }, onclick: go(() => { this.toggleSwap(); this.run(true); }) }, ic('swap', 20), 'Inverser')),
      h('h3.sec', null, 'Points de sauvegarde'), pts, h('div.hr'),
      item(S.sound ? 'sound' : 'mute', S.sound ? 'Couper le son' : 'Réactiver le son', e => { S.sound = !S.sound; saveS(); Sound.set(); const b = e.currentTarget; b.replaceChildren(ic(S.sound ? 'sound' : 'mute', 22), h('span', null, S.sound ? 'Couper le son' : 'Réactiver le son')); }),
      item('layout', 'Affichage', () => { Settings.display(); }, { go: true }), item('camera', 'Capture d’écran', () => this.capture()), !isIOS && document.documentElement.requestFullscreen ? item('full', document.fullscreenElement ? 'Quitter le plein écran' : 'Plein écran', go(() => { fullscreen(); this.run(true); })) : null, item('restart', 'Redémarrer le jeu', async () => { if (await ask('Redémarrer le jeu ?', 'La partie repart de l’écran titre. Ta sauvegarde faite dans le jeu est conservée.', 'Redémarrer')) { act = () => { this.w.postMessage({ t: 'reset' }); this.run(true); }; Sheets.close(s); } }),
      item('grid', 'Sauvegarder et quitter', go(() => this.leave())),
    ], onclose: () => { if (act) act(); else this.run(true); } });
    const redraw = () => drawPoints(pts, g, { save: true, load: k => { act = () => { this.w.postMessage({ t: 'loadstate', key: k }); this.run(true); }; Sheets.close(s); } }); redraw(); this.onshot = redraw;
  },
  capture() { const f = Screen.last; if (!f) return; const c = document.createElement('canvas'), z = f.w >= 512 ? 2 : 4; c.width = f.w * z; c.height = f.h * z; const t = document.createElement('canvas'); t.width = f.w; t.height = f.h; t.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(f.b), f.w, f.h), 0, 0); const x = c.getContext('2d'); x.imageSmoothingEnabled = false; x.drawImage(t, 0, 0, c.width, c.height); c.toBlob(b => give(`${this.g.title.replace(/[^\p{L}\p{N} _.-]/gu, '')} ${dayKey()}.png`, b), 'image/png'); },
  async leave(quiet) {
    if (!this.on || this.leaving) return; this.leaving = true; this.run(false); const load = $('#load'); load.replaceChildren(h('div', null, 'Sauvegarde…')); load.hidden = false; load.style.opacity = 1; const g = this.g;
    await Promise.race([new Promise(ok => { this.bye = ok; this.w.postMessage({ t: 'close', key: g.id + '|auto' }); }), sleep(9000)]); this.bye = null; this.end(); if (!quiet) toast('Partie sauvegardée'); if (Sync.on) Sync.pull().then(() => Sync.push());
  },
  end() { this.on = false; this.hold = null; this.leaving = false; this.paused = true; cancelAnimationFrame(this.raf); if (this.w) { this.w.terminate(); this.w = null; } Sound.drop(); Wake.off(); Screen.last = null; this.onshot = null; $('#stage').hidden = true; $('#load').hidden = true; $('#lib').inert = false; document.body.classList.remove('playing'); In.clear(); if (history.state && history.state.jeu) history.back(); Lib.refresh(); Wall.sync(); },
};
// Compression et vignettes des points de reprise, dans un fil a part : ni le moteur ni l'affichage n'attendent
const Pack = {
  w: null,
  get() {
    if (!this.w) { this.w = workerOf('pack'); this.w.onmessage = e => { const r = e.data; if (r.shot) { if (r.raw) DB.put('shots', r.key, shotUrl(r.raw)).then(() => Game.onshot?.(), () => { }); else Game.onshot?.(); return; } const g = Lib.get(r.key.split('|')[0]); if (r.ok && g) { Lib.stated(g, r); Game.onshot?.(); } }; }
    return this.w;
  },
  run(m) { this.get().postMessage({ key: m.key, raw: m.raw, rec: m.rec }, [m.raw]); },
  shot(m) { this.get().postMessage({ shot: 1, key: m.key, b: m.b, w: m.w, h: m.h }, [m.b]); },
};
const Wake = { l: null, async on() { try { this.l = await navigator.wakeLock?.request('screen'); } catch { } }, off() { try { this.l?.release(); } catch { } this.l = null; } };
function fullscreen() { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => toast('Le navigateur demande un clic ou une touche pour le plein écran')); }
// Liste des points de sauvegarde d'un jeu
async function pointsOf(id) { const k = (await DB.prefix('states', id + '|')).sort().reverse(), o = []; for (const key of k) { const s = await DB.get('states', key); if (s) o.push({ key, at: s.at, auto: key.endsWith('|auto'), ok: s.eng === ENGINE_ID, img: await DB.get('shots', key) }); } return o.sort((a, b) => b.at - a.at); }
// Charger un point ramene aussi la sauvegarde du jeu a ce moment-la : si elle a change depuis, l'actuelle rejoint les versions precedentes.
async function keepSave(id, key) { const s = await DB.get('saves', id), t = await DB.get('states', key); if (s && t && s.hash !== t.hash) await backup(id, s); }
async function drawPoints(box, g, o) {
  const l = await pointsOf(g.id), el = [];
  if (o.save) el.push(h('button.pt', { onclick: async e => { const b = e.currentTarget; b.disabled = true; const man = l.filter(p => !p.auto); if (man.length >= 6) { const old = man[man.length - 1]; await DB.del('states', old.key); await DB.del('shots', old.key); } const r = await Game.state(`${g.id}|m${Date.now()}`, { man: true }); if (r) toast('Point de sauvegarde créé'); drawPoints(box, g, o); } }, h('div.no', null, ic('plus', 30)), h('b', null, 'Nouveau'), h('small', null, 'Sauvegarder ici')));
  for (const p of l) el.push(h('button.pt', { onclick: async () => { if (!p.ok) return toast('Point créé par une ancienne version du moteur'); const r = await ask(p.auto ? 'Reprise automatique' : 'Point de sauvegarde', `Enregistré ${when(p.at)}. ${Game.on ? 'La partie en cours sera remplacée par ce moment du jeu.' : ''}`, 'Charger', { alt: 'Supprimer' }); if (r === true) { await keepSave(g.id, p.key); o.load(p.key); } else if (r === 'alt') { await DB.del('states', p.key); await DB.del('shots', p.key); if (p.auto) { g.stateAt = 0; Lib.put(g); } drawPoints(box, g, o); } } }, p.img ? h('img', { src: p.img, alt: '' }) : h('div.no', null, ic('mark', 26)), h('b', null, p.auto ? 'Reprise auto' : 'Manuel'), h('small', null, when(p.at, true) + (when(p.at, true).includes(':') ? '' : ' ' + new Date(p.at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })))));
  if (!el.length) el.push(h('p.note', null, 'Aucun point pour l’instant. Une reprise automatique est créée quand tu quittes une partie.')); box.replaceChildren(...el);
}
