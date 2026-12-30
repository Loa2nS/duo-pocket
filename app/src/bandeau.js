// ---------------------------------------------------------------- Bandeau du jeu choisi (telephone tenu droit)
// En descendant, la grande jaquette retrecit vers la gauche et les infos passent a sa droite ; plus bas, le tout tient dans un bandeau fixe.
// #hero est accroche a l'ecran (position: sticky) et garde sa place dans la page : la liste defile sans aucun saut. Tout se deduit de la position
// de defilement : chaque element va de sa place naturelle (0) a une etape cote a cote (S1), puis au bandeau (S2).
const Band = {
  on: false, s: -1, S1: 1, S2: 1, l: [],
  // Depuis iOS 26, le systeme floute le haut des apps installees jusqu'a 33 points sous la barre d'etat, sans moyen de l'eviter : le bandeau se place dessous.
  init() { if (isIOS && standalone && CSS.supports('animation-timeline', 'scroll()')) document.documentElement.style.setProperty('--flou', '33px'); },
  get calme() { return matchMedia('(prefers-reduced-motion: reduce)').matches; },
  get bas() { return this.on && this.s > (this.S1 + this.S2) / 2; }, // le bandeau se forme : toucher la jaquette remonte en haut
  top() { $('#lib').scrollTo({ top: 0, behavior: this.calme ? 'auto' : 'smooth' }); },
  // Contenu du bandeau, dessine a sa taille reelle : les grands elements s'y superposent en arrivant, puis lui laissent la place
  make(g, t, res) {
    return h('div.ban', null, h('button.mini', { 'aria-label': 'Remonter en haut de la page', onclick: () => this.top() }, h('img', { src: coverOf(g), alt: '' })),
      h('button.tx', { tabindex: -1, 'aria-hidden': 'true', onclick: () => this.top() }, h('b', null, g.title), h('small', null, t ? `Dernière partie ${when(t)}` : 'Jamais lancé')), h('button.go2', { 'aria-label': res ? 'Reprendre' : 'Jouer', onclick: () => Lib.play(g.id) }, ic('play', 20)));
  },
  // Releve les places naturelles. A refaire quand la fiche ou l'ecran change.
  measure() {
    const lib = $('#lib'), hero = $('#hero'), bar = $('.bar'), cov = $('.cov', hero), on = !!cov && innerWidth < 760 && innerHeight > innerWidth, px = v => parseFloat(v) || 0;
    for (const e of $$('.cov,.inf *,.ban,.ban *', hero)) if (e.style) for (const k of ['transform', 'opacity', 'borderRadius', 'clipPath']) if (e.style[k]) e.style[k] = '';
    hero.classList.remove('bas', 'pret'); lib.classList.toggle('pli', on); this.on = on; this.s = -1; this.ar = 0; if (!on) return;
    const p = hero.previousElementSibling, y0 = p.offsetTop + p.offsetHeight + px(getComputedStyle(p).marginBottom); hero.style.setProperty('--y0', y0 - px(getComputedStyle(lib).paddingTop) + 'px');
    const cb = getComputedStyle(bar), B = px(cb.paddingTop), W = hero.clientWidth, q = s => $(s, hero), D = 44, T2 = B - 48 - y0, T1 = T2 + 6, gap = 16;
    this.S2 = Math.max(120, y0 + hero.offsetHeight + px(cb.marginTop)); const C1 = 104, w1 = W - C1 - gap;
    const larg = e => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect().width; }; // largeur du texte, pas de sa boite
    // Titre sur deux lignes : la premiere garde sa couleur, la seconde et ses points de coupure suivent celle du titre, qui s'efface avant que la ligne suivante ne remonte
    const t1 = q('h1'), txt = t1.textContent, cut = document.createRange(), haut = t1.getBoundingClientRect().top, lig = px(getComputedStyle(t1).lineHeight); t1.textContent = txt; t1.style.color = ''; this.l2 = null;
    for (const m of txt.matchAll(/\s+/g)) { const i = m.index + m[0].length; cut.setStart(t1.firstChild, i); cut.setEnd(t1.firstChild, Math.min(txt.length, i + 1)); if (cut.getBoundingClientRect().top - haut > lig * .6) { t1.replaceChildren(h('span', { style: 'color:var(--txt)' }, txt.slice(0, i)), txt.slice(i)); this.l2 = t1; break; } }
    this.c = { e: cov, x: cov.offsetLeft, y: cov.offsetTop, d: cov.offsetWidth, C1, D, T1, T2, W, gap };
    // Etape cote a cote : lignes resserrees, chacune a une taille qui tient a droite de la jaquette
    const go = q('.go'), last = go.lastElementChild, col = [['.eyb', 1, 8], ['h1', .72, 3], ['.sta', .86, 9], ['.chips', .82, 12], ['.go', .74, 0]]; let y = T1; this.l = [];
    col.forEach(([s, k, m], i) => {
      const e = q(s); if (!e) return; const w = s === '.go' ? last.offsetLeft + last.offsetWidth - go.offsetLeft : s === '.chips' ? Math.max(...[...e.children].map(c => c.offsetLeft + c.offsetWidth)) - e.offsetLeft : s === 'h1' && e.scrollHeight > e.clientHeight + 4 ? e.clientWidth : larg(e), k1 = Math.min(k, w1 / w);
      this.l.push({ s, e, w, k1, x: e.offsetLeft, y: e.offsetTop, h: e.offsetHeight, y1: y, z: .4 - i * .04, a: i * 4, b: [125, 150, 175, 200, 225][i] / 286 }); y += e.offsetHeight * k1 + m - (s === 'h1' ? 5 * k1 : 0);
    });
    // L'etape arrive quand il reste, sous les boutons, a peu pres autant de place qu'en haut de page
    const S1 = this.S1 = clamp(this.S2 + B - y0 - y - 60, this.S2 * .5, this.S2 * .66); for (const r of this.l) r.b *= S1;
    const ban = q('.ban'), b = q('.tx b'), sm = q('.tx small'), g2 = q('.go2'), pl = q('.play'), io = $('.ic', pl); ban.style.top = T2 + 'px'; const tx = b.offsetParent === ban ? 0 : b.offsetParent.offsetLeft, ty = b.offsetParent === ban ? 0 : b.offsetParent.offsetTop;
    // ligne d'ecriture dans sa boite, d'apres les mesures de la police (DM Sans : .992 au-dessus, .31 au-dessous)
    const pied = e => { const c = getComputedStyle(e), f = px(c.fontSize), l = px(c.lineHeight); return (l - 1.302 * f) / 2 + .992 * f; }, fs = e => px(getComputedStyle(e).fontSize);
    const lien = (r, e) => { r.k2 = fs(e) / fs(r.e); r.pb = pied(r.e); r.ps = pied(e); r.to = e; r.tx = tx + e.offsetLeft; r.ty = T2 + ty + e.offsetTop; r.y2 = r.ty + r.ps - r.pb * r.k2; r.x2 = r.tx; };
    for (const r of this.l) if (r.s === 'h1') lien(r, b); else if (r.s === '.sta') lien(r, sm); else { r.k2 = r.k1 * .8; r.y2 = r.s === '.eyb' ? T2 - 6 : T2 + D - 14; }
    const G = this.l.find(r => r.s === '.go'); this.g = { r: G, p: pl, t: $('span', pl), w: pl.offsetWidth, h: pl.offsetHeight, i: io.offsetLeft + io.offsetWidth / 2, px: pl.offsetLeft, py: pl.offsetTop, o: [...go.children].filter(e => e !== pl).map(e => ({ e, x: e.offsetLeft, y: e.offsetTop })), x: g2.offsetLeft, y: T2 + g2.offsetTop, d: g2.offsetWidth }; this.ban = { e: ban, m: q('.mini'), g: g2 };
  },
  // Avance de 0 a 1 a vitesse constante, avec un depart et une arrivee en douceur (a et b : leur part du trajet)
  pas(t, a = .3, b = a) { if (t <= 0) return 0; if (t >= 1) return 1; const v = 1 / (1 - (a + b) / 2); return t < a ? v * t * t / (2 * a) : t <= 1 - b ? v * (t - a / 2) : 1 - v * (1 - t) * (1 - t) / (2 * b); },
  draw(top = $('#lib').scrollTop) {
    if (!this.on) return; const s = Math.min(this.S2, Math.max(0, top)); if (s === this.s) return; this.s = s;
    const { S1, S2, c, l, g, ban, pas } = this, mix = (a, b, t) => a + (b - a) * t, v = clamp((s - S1) / (S2 - S1), 0, 1), fin = s >= S2 - .5;
    const put = (e, x, y, k) => { e.style.transform = `translate3d(${x.toFixed(2)}px,${y.toFixed(2)}px,0) scale(${k.toFixed(4)})`; }, vis = (e, o) => { e.style.opacity = o >= 1 ? '' : o.toFixed(3); };
    const etapes = (a, b, c, d = .3, f = d) => s < S1 ? mix(a, b, pas(s / S1, d, f)) : mix(b, c, pas(v));
    const calme = this.calme, H = $('#hero').classList; H.toggle('bas', fin); H.toggle('pret', calme ? s > S2 - 35 : this.bas); // pret : le texte du bandeau repond, comme la jaquette
    if (calme) { // sans animation : la fiche defile normalement, le bandeau apparait quand elle est partie
      const o = pas((s - S2 + 70) / 70); for (const r of [{ e: c.e }, ...l]) { put(r.e, 0, -s, 1); vis(r.e, 1 - o); } for (const e of ban.e.querySelectorAll('.mini,b,small,.go2')) e.style.opacity = o; return;
    }
    // Jaquette : elle retrecit sans pause d'un bout a l'autre, rejoint la gauche, puis le haut
    const taille = s => { const d0 = (c.C1 - c.d) / S1, d1 = (c.D - c.C1) / (S2 - S1), m = (d0 + d1) / 2; return s < S1 ? c.d + d0 * s * (1 - s / S1) + (c.C1 - c.d) * (s / S1) ** 2 + (m - d0) * s * (s / S1 - 1) * .5 : (t => { const u = t * t, w = u * t, h = S2 - S1; return (2 * w - 3 * u + 1) * c.C1 + (w - 2 * u + t) * h * m + (3 * u - 2 * w) * c.D; })((s - S1) / (S2 - S1)); };
    const gauche = s => c.x * (1 - pas(s / (S2 * .36), .15, .45)), bord = s => gauche(s) + taille(s) + mix(c.gap, 12, pas((s - S1) / (S2 - S1))), d = taille(s), k = d / c.d;
    put(c.e, gauche(s) - c.x, (s < S1 ? mix(c.y, c.T1, pas(s / (S2 * .33), .2, .4)) : mix(c.T1, c.T2, pas(v))) - c.y, k);
    const ar = Math.round(etapes(15, 13, 10) / k / 2.5) * 2.5; if (ar !== this.ar) c.e.style.borderRadius = (this.ar = ar) + 'px'; // par paliers : chaque changement fait redessiner l'ombre
    if (this.l2) this.l2.style.color = `rgba(250,250,250,${(1 - pas((s - S1 * .9) / (S1 * .1 + (S2 - S1) * .2))).toFixed(3)})`;
    for (const r of l) {
      // Chaque ligne glisse vers la droite tant qu'elle est sous la jaquette, puis remonte a cote d'elle
      const X = r.x + (bord(Math.max(s, r.b, S2 * .35)) - r.x) * pas((s - r.a) / (r.b - r.a)), Y = etapes(r.y, r.y1, r.y2, r.z, .15), K = Math.min(etapes(1, r.k1, r.k2), (c.W - X) / r.w);
      if (r === g.r) { // boutons : le coeur et le menu s'effacent, « Jouer » se referme en rond et passe a droite
        const f = pas((v - .04) / .6), h2 = g.h / 2, kp = v > 0 ? etapes(1, r.k1, g.d / g.h) : K, yy = v > 0 ? mix(r.y1, g.y, pas((v - .1) / .9)) : Y, o = 1 - pas(v / .17);
        put(g.p, X + (g.x - X) * pas((v - .02) / .8, .25, .4) - (g.i - h2) * kp * f - g.px, yy - g.py, kp); vis(g.t, 1 - pas((f - .3) / .5));
        g.p.style.clipPath = f > 0 ? `inset(0 ${((g.w - g.i - h2) * f).toFixed(1)}px 0 ${((g.i - h2) * f).toFixed(1)}px round ${h2}px)` : ''; for (const { e, x, y } of g.o) { e.style.visibility = o < .05 ? 'hidden' : ''; if (o < .05) continue; put(e, X + (x - r.x) * K - x, yy - y, K); vis(e, o); }
        continue;
      }
      const vu = r.to ? 1 - pas((v - (r.s === 'h1' ? .7 : .48)) / .22) : 1 - pas(v / (r.s === '.eyb' ? .42 : .5)); vis(r.e, vu); if (vu > 0) put(r.e, X - r.x, Y - r.y, K); // rien a deplacer quand on ne le voit pas
      if (r.to) { // le petit texte apparait sur le grand, puis le grand s'efface ; la date d'abord, avant que le bouton n'arrive a sa hauteur
        const o = pas((v - (r.s === 'h1' ? .5 : .28)) / .22); r.to.style.opacity = o.toFixed(3); if (!o) continue; const ks = K / r.k2; put(r.to, X - r.tx, Y + r.pb * K - r.ps * ks - r.ty, ks); }
    }
    ban.m.style.opacity = ban.g.style.opacity = fin ? 1 : 0;
  },
  // Une fiche plus haute ou plus basse (titre long, jeu jamais lance) ne doit pas faire sauter la liste affichee dessous
  refresh() { const l = $('#lib'), a = this.on ? this.S2 : 0, t = l.scrollTop; this.measure(); if (a && this.on && t >= a && Math.abs(this.S2 - a) > .5) l.scrollTop = t + this.S2 - a; this.draw(); },
};
