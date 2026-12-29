// Sortie audio : reserve circulaire, vitesse ajustee en douceur pour absorber l'ecart entre l'ecran et le son.
class DuoOut extends AudioWorkletProcessor {
  constructor() {
    super();
    this.N = 16384; this.L = new Float32Array(this.N); this.R = new Float32Array(this.N);
    this.r = 0; this.n = 0; this.f = 0; this.recv = 0; this.miss = 0; this.on = false; this.g = 0; this.q = 0; this.e = 0;
    this.goal = Math.round(sampleRate * 0.044); this.mute = true;
    this.port.onmessage = e => { if (e.data.port) { this.p = e.data.port; this.p.onmessage = v => this.push(v.data); } };
  }
  push(d) {
    if (d === 'flush') { this.n = 0; this.on = false; this.mute = false; this.e = 0; return; }
    if (d === 'mute') { this.mute = true; return; }
    const a = new Int16Array(d), k = a.length >> 1; this.recv += k;
    if (this.n + k > this.N) { const x = this.n + k - this.N; this.r = (this.r + x) % this.N; this.n -= x; }
    let w = (this.r + this.n) % this.N;
    for (let i = 0; i < k; i++) { this.L[w] = a[i * 2] / 32768; this.R[w] = a[i * 2 + 1] / 32768; if (++w === this.N) w = 0; }
    this.n += k;
  }
  process(_, out) {
    const o = out[0], l = o[0], r = o[1] || o[0], n = l.length;
    if (this.mute && this.g <= 0) { l.fill(0); r.fill(0); }
    else {
      if (!this.on && this.n >= this.goal * .8) this.on = true;
      const err = (this.n - this.goal) / this.goal; this.e += (err - this.e) * .02;
      let s = 1 + Math.max(-.004, Math.min(.005, this.e * .012));
      if (this.n < this.goal * .45) s -= .07 * (1 - this.n / (this.goal * .45)); // ralentit un peu plutot que de craquer
      for (let i = 0; i < n; i++) {
        const live = this.on && !this.mute && this.n > 2;
        this.g += ((live ? 1 : 0) - this.g) * (live ? .01 : .06); if (this.g < 1e-4 && !live) this.g = 0;
        const a = this.r, b = (a + 1) % this.N, f = this.f;
        l[i] = (this.L[a] + (this.L[b] - this.L[a]) * f) * this.g; r[i] = (this.R[a] + (this.R[b] - this.R[a]) * f) * this.g;
        if (live) { this.f += s; while (this.f >= 1) { this.f -= 1; this.r = (this.r + 1) % this.N; this.n--; } }
        else if (this.on && !this.mute) { this.on = false; this.miss++; this.goal = Math.min(sampleRate * .1, this.goal * 1.12); } // appareil juste : reserve un peu plus grande plutot que des craquements
      }
    }
    if (++this.q >= 4) { this.q = 0; if (this.p) this.p.postMessage([this.n, this.recv, this.miss, this.goal]); }
    return true;
  }
}
registerProcessor('duo-out', DuoOut);
