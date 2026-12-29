// Sortie audio : une reserve circulaire absorbe les irregularites du moteur.
// Si le jeu prend du retard, on repete une periode du son au meilleur raccord au lieu de le couper ;
// s'il prend de l'avance, on en saute une. La hauteur des notes ne change pas.
const ms = v => Math.round(sampleRate * v / 1000);
class DuoOut extends AudioWorkletProcessor {
  constructor() {
    super();
    this.N = 32768; this.L = new Float32Array(this.N); this.R = new Float32Array(this.N);
    this.r = 0; this.n = 0; this.f = 0; this.past = 0; // lecture, echantillons a venir, echantillons deja joues encore presents
    this.recv = 0; this.miss = 0; this.fix = 0; this.on = false; this.g = 0; this.q = 0; this.e = 0;
    this.base = this.goal = ms(44); this.top = ms(95); this.mute = true;
    this.X = ms(5); this.lo = ms(4); this.hi = ms(15); this.d = 0; this.x = 0; this.xn = 1; this.held = 0; this.h = 1;
    this.port.onmessage = e => {
      if (e.data.port) { this.s = null; this.p = e.data.port; this.p.onmessage = v => this.push(v.data); }
      // Memoire partagee avec le moteur : le son ne depend plus du fil de la page. Voir openPort() dans engine.worker.js.
      if (e.data.sab) { this.s = new Int32Array(e.data.sab, 0, 16); this.pcm = new Int16Array(e.data.sab, 64, 32768); this.cmd = 0; }
    };
  }
  pull() {
    const s = this.s, C = this.pcm.length >> 1, c = Atomics.load(s, 2);
    if (c !== this.cmd) { this.cmd = c; if (Atomics.load(s, 3) === 1) { Atomics.store(s, 1, Atomics.load(s, 9)); this.push('flush'); } else this.push('mute'); }
    const w = Atomics.load(s, 0); let r = s[1], k = (w - r) | 0; if (k > C) { k = Math.round(this.goal); r = (w - k) | 0; } // apres une suspension : seulement le plus recent
    while (k > 0) { const i = r & (C - 1), m = Math.min(k, C - i, 1024); this.push(this.pcm.subarray(i * 2, (i + m) * 2)); r = (r + m) | 0; k -= m; }
    Atomics.store(s, 1, r);
  }
  push(d) {
    if (d === 'flush') { this.n = this.past = this.x = this.held = 0; this.on = false; this.mute = false; this.e = 0; return; }
    if (d === 'mute') { this.mute = true; return; }
    const a = d.length ? d : new Int16Array(d), k = a.length >> 1, max = this.N - this.hi * 2; this.recv += k; this.held = 0;
    if (this.n + k > max) { const x = this.n + k - max; this.r = (this.r + x) % this.N; this.n -= x; this.x = 0; }
    let w = (this.r + this.n) % this.N;
    for (let i = 0; i < k; i++) { this.L[w] = a[i * 2] / 32768; this.R[w] = a[i * 2 + 1] / 32768; if (++w === this.N) w = 0; }
    this.n += k; this.past = Math.min(this.past, this.N - this.n);
  }
  // Decalage (en echantillons) ou le son ressemble le plus a ce qui suit : en arriere (s = -1) ou en avant (s = 1).
  seek(s, len, max) {
    const { L, R, N } = this, at = i => { const k = (this.r + i + N * 2) % N; return L[k] + R[k]; };
    const score = (o, step) => { let c = 0, e = 1e-6; for (let i = 0; i < len; i += step) { const v = at(i + o); c += at(i) * v; e += v * v; } return c / Math.sqrt(e); };
    let best = max, top = -Infinity;
    for (let o = this.lo; o <= max; o += 4) { const v = score(o * s, 4); if (v > top) { top = v; best = o; } }
    const c = best; top = -Infinity;
    for (let o = Math.max(this.lo, c - 3); o <= Math.min(max, c + 3); o++) { const v = score(o * s, 1); if (v > top) { top = v; best = o; } }
    return best * s;
  }
  adjust() {
    const spare = Math.max(this.goal * .27, this.X * 1.6 + 128);
    if (this.n < spare && this.held < ms(120)) {
      const len = Math.min(this.X, this.n - 4), max = Math.min(this.hi, this.past - 4); if (len < 24 || max < this.lo) return;
      this.d = this.seek(-1, len, max); this.x = this.xn = len; this.held -= this.d; this.fix++; this.goal = Math.min(this.top, this.goal * 1.03);
    } else if (this.n > this.goal * 2.1 + ms(17)) { this.d = this.seek(1, this.X, this.hi); this.x = this.xn = this.X; }
  }
  process(_, out) {
    if (this.s) this.pull();
    const o = out[0], l = o[0], r = o[1] || o[0], n = l.length, { L, R, N } = this;
    if (this.mute && this.g <= 0) { l.fill(0); r.fill(0); }
    else {
      if (!this.on && !this.mute && this.n >= this.goal * .8) this.on = true;
      if (this.on && !this.mute && !this.x) this.adjust();
      const err = (this.n - this.goal) / this.goal; this.e += (err - this.e) * .02;
      const s = 1 + Math.max(-.004, Math.min(.005, this.e * .012)), hold = Math.max(.35, 1 - this.held / ms(180)); // le son retombe pendant une longue attente
      if (this.goal > this.base) this.goal -= (this.goal - this.base) * 2e-4;
      for (let i = 0; i < n; i++) {
        const live = this.on && !this.mute && this.n > 2;
        this.g += ((live ? 1 : 0) - this.g) * (live ? .01 : .06); if (this.g < 1e-4 && !live) this.g = 0; this.h += (hold - this.h) * .002;
        const a = this.r, b = a + 1 === N ? 0 : a + 1, f = this.f; let u = L[a] + (L[b] - L[a]) * f, v = R[a] + (R[b] - R[a]) * f;
        if (this.x) { const c = (a + this.d + N) % N, e = c + 1 === N ? 0 : c + 1, w = .5 - .5 * Math.cos(Math.PI * (1 - this.x / this.xn)); u += (L[c] + (L[e] - L[c]) * f - u) * w; v += (R[c] + (R[e] - R[c]) * f - v) * w; }
        l[i] = u * this.g * this.h; r[i] = v * this.g * this.h;
        if (live) {
          this.f += s; while (this.f >= 1) { this.f -= 1; if (++this.r === N) this.r = 0; this.n--; if (this.past < N - this.n) this.past++; if (this.x && --this.x === 0) { this.r = (this.r + this.d + N) % N; this.n -= this.d; this.past += this.d; } }
        } else if (this.on && !this.mute) { this.on = false; this.x = 0; this.miss++; this.goal = Math.min(this.top, this.goal * 1.12); }
      }
    }
    if (this.s) { const s = this.s; s[5] = this.recv; s[6] = this.miss; s[7] = this.goal; s[8] = this.fix; Atomics.store(s, 4, this.n); Atomics.store(s, 10, this.cmd); Atomics.add(s, 11, 1); }
    else if (++this.q >= 4) { this.q = 0; if (this.p) this.p.postMessage([this.n, this.recv, this.miss, this.goal, this.fix, Date.now()]); }
    return true;
  }
}
registerProcessor('duo-out', DuoOut);
