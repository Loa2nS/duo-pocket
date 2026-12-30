// ---------------------------------------------------------------- Appareil
const Dev = { id: '', name: '', async init() { const d = await DB.get('kv', 'device'); if (d) { this.id = d.id; this.name = d.name; return; } this.id = Math.random().toString(36).slice(2, 10); this.name = (bureau ? 'App ' : '') + (/iPhone/.test(ua) ? 'iPhone' : isIOS ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'PC Windows' : 'Ordinateur'); await this.save(); }, save() { return DB.put('kv', 'device', { id: this.id, name: this.name }); } };
// ---------------------------------------------------------------- Jaquettes
const Covers = { url: new Map(), wave: null };
const coverOf = g => Covers.url.get(g.id) || (g.demo ? assetUrl('starcov', 'image/webp') : tileArt(g));
function tileArt(g) { // Vague teintee + icone du jeu agrandie en pixels nets
  const key = 'gen:' + g.id; if (Covers.url.has(key)) return Covers.url.get(key); const c = document.createElement('canvas'); c.width = c.height = 320; const x = c.getContext('2d'), [r, gg, b] = g.color || [110, 120, 130];
  const mix = (k, a) => `rgb(${Math.round(12 + (r - 12) * k)},${Math.round(13 + (gg - 13) * k)},${Math.round(15 + (b - 15) * k)}${a != null ? ',' + a : ''})`; const q = x.createLinearGradient(0, 0, 320, 320); q.addColorStop(0, mix(.34)); q.addColorStop(1, mix(.06)); x.fillStyle = q; x.fillRect(0, 0, 320, 320);
  if (Covers.wave) { x.globalCompositeOperation = 'screen'; x.globalAlpha = .55; const w = Covers.wave, [k, f, y] = w.width / w.height > 2 ? [1.15, .93, 20] : [1.36, .967, 41], s = 320 / w.height * k; x.drawImage(w, 320 - w.width * s * f, -y, w.width * s, w.height * s); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; }
  if (g.px) { const t = document.createElement('canvas'); t.width = t.height = 32; t.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(g.px), 32, 32), 0, 0); x.imageSmoothingEnabled = false; x.shadowColor = 'rgba(0,0,0,.55)'; x.shadowBlur = 22; x.shadowOffsetY = 8; x.drawImage(t, 80, 80, 160, 160); x.shadowColor = 'transparent'; }
  else { x.fillStyle = '#fff'; x.font = '700 110px "Space Grotesk",sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(g.title.slice(0, 1).toUpperCase(), 160, 168); }
  const u = c.toDataURL('image/webp', .86); Covers.url.set(key, u); return u;
}
function tone(px) { // couleur dominante, plutot vive
  const m = new Map(); for (let i = 0; i < px.length; i += 4) { if (!px[i + 3]) continue; const r = px[i], g = px[i + 1], b = px[i + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b), k = (r >> 5) << 10 | (g >> 5) << 5 | b >> 5, e = m.get(k) || [0, 0, 0, 0, 0]; const w = 1 + (mx - mn) / 40; e[0] += r; e[1] += g; e[2] += b; e[3]++; e[4] += w; m.set(k, e); }
  const e = [...m.values()].sort((a, b) => b[4] - a[4])[0]; return e ? [e[0] / e[3], e[1] / e[3], e[2] / e[3]].map(Math.round) : [110, 120, 130];
}
// ---------------------------------------------------------------- Statistiques (une ligne par appareil : rien ne s'ecrase a la synchro)
const tot = (g, k) => Object.values(g.st || {}).reduce((a, s) => a + (s[k] || 0), 0), lastOf = g => Math.max(0, ...Object.values(g.st || {}).map(s => s.t || 0)), firstOf = g => { const l = Object.values(g.st || {}).map(s => s.f).filter(Boolean); return l.length ? Math.min(...l) : 0; };
const SORTS = [['recent', 'Joués récemment'], ['name', 'Nom, de A à Z'], ['fav', 'Favoris d’abord'], ['time', 'Temps de jeu'], ['added', 'Ajoutés récemment'], ['never', 'Jamais lancés d’abord']];
const TABS = [['all', 'Tous les jeux'], ['recent', 'Récents'], ['fav', 'Favoris'], ['never', 'Jamais lancés']];
// ---------------------------------------------------------------- Bibliotheque
const Lib = {
  games: new Map(), id: null, tab: 'all', q: '', tiles: new Map(), daily: {},
  get: id => Lib.games.get(id), sel() { return this.games.get(this.id) || null; },
  async init() {
    this.daily = await DB.get('kv', 'daily') || {}; for (const g of await DB.all('games')) this.games.set(g.id, g);
    if (S.demo && !this.games.has('starfall')) this.games.set('starfall', { id: 'starfall', title: 'Starfall', code: '', maker: 'Luis Montes', demo: true, here: true, added: 1, st: {}, color: [224, 138, 62] });
    for (const k of await DB.keys('covers')) { const b = await DB.get('covers', k); if (b) Covers.url.set(k, URL.createObjectURL(b)); }
    this.id = await DB.get('kv', 'sel') || null; if (!this.sel() || !this.sel().here) this.id = this.list('all', 'recent')[0]?.id || null;
  },
  async put(g, sync = true) { this.games.set(g.id, g); await DB.put('games', g.id, g); if (sync) Sync.touch('meta'); },
  here() { return [...this.games.values()].filter(g => g.here); },
  list(tab = this.tab, sort = S.sort) {
    let l = this.here(); if (tab === 'recent') { l = l.filter(lastOf); sort = 'recent'; } else if (tab === 'fav') l = l.filter(g => g.fav); else if (tab === 'never') l = l.filter(g => !tot(g, 'l'));
    if (this.q) { const w = fold(this.q).split(/\s+/); l = l.filter(g => { const t = fold(g.title + ' ' + (g.maker || '')); return w.every(x => t.includes(x)); }); }
    const N = (a, b) => a.title.localeCompare(b.title, 'fr', { numeric: true, sensitivity: 'base' }), F = { name: N, recent: (a, b) => lastOf(b) - lastOf(a) || (b.added || 0) - (a.added || 0) || N(a, b), fav: (a, b) => !!b.fav - !!a.fav || N(a, b), time: (a, b) => tot(b, 's') - tot(a, 's') || N(a, b), added: (a, b) => (b.added || 0) - (a.added || 0) || N(a, b), never: (a, b) => !!tot(a, 'l') - !!tot(b, 'l') || N(a, b) }; return l.sort((a, b) => !!a.demo - !!b.demo && sort !== 'recent' ? !!a.demo - !!b.demo : (F[sort] || N)(a, b));
  },
  count(n) { return plural(n, 'jeu', 'jeux'); },
  // --- affichage
  refresh() { this.bar(); this.grid(); this.hero(); this.away(); this.hints(); this.icons(); },
  icons() {
    const n = $('.top nav'); if (!n) return; const st = Sync.on ? (Sync.state === 'work' ? 'work' : Sync.state === 'err' ? 'warn' : 'ok') : '', inst = standalone || isLocal;
    n.replaceChildren(...[bureau ? null : !inst || !Pwa.ready ? h('button.' + (inst && !Pwa.ready ? 'x' : 'y'), { 'aria-label': 'Installer l’application', onclick: () => Settings.install() }, ic('phoneadd', 24)) : h('button', { 'aria-label': 'Application installée, prête hors ligne', onclick: () => Settings.install() }, ic('phone', 24)), h('button' + (st ? '.' + st : ''), { 'aria-label': 'Synchronisation', onclick: () => Settings.sync() }, ic('sync', 24)), h('button.lb.desk.keep', { onclick: () => this.tv() }, ic('tv', 21), document.body.classList.contains('tv') ? 'Quitter le mode TV' : 'Mode TV'), h('button.lb.desk', { onclick: () => this.import() }, ic('plus', 21), 'Importer'), h('button' + (Pads.id ? '.ok' : ''), { 'aria-label': 'Manette', onclick: () => Settings.pads() }, ic('pad', 26)), h('button.keep', { 'aria-label': 'Réglages', onclick: () => Settings.open() }, ic('gear', 25))].filter(Boolean));
  },
  bar() {
    const b = $('.bar'); if (!b.dataset.ok) {
      b.dataset.ok = 1; b.append(h('div.tabs', { role: 'tablist' }), h('div.find.desk', null, ic('search', 18), h('input', { type: 'search', placeholder: 'Rechercher un jeu', 'aria-label': 'Rechercher un jeu', oninput: e => this.search(e.target.value, true) }), h('button', { 'aria-label': 'Effacer', onclick: () => this.search('') }, ic('x', 16))), h('div.tools', null, h('button.mob', { 'aria-label': 'Rechercher', onclick: () => this.openSearch() }, ic('search', 23)), h('button.mob', { 'aria-label': 'Trier', onclick: () => this.sortSheet() }, ic('sort', 23)), h('button.mob', { 'aria-label': 'Importer des jeux', onclick: () => this.import() }, ic('plus', 25)), h('button.srt.desk', { onclick: () => this.sortSheet() }, ic('sort', 18), h('span')), h('div.desk.dens', { style: 'align-items:center;gap:.5rem;color:var(--mut)' }, ic('grid', 18), h('input', { type: 'range', min: 0, max: 4, step: 1, value: S.dens, 'aria-label': 'Taille des vignettes', oninput: e => { S.dens = +e.target.value; e.target.style.setProperty('--p', S.dens * 25 + '%'); this.density(); saveS(); } }))));
      $('.dens input').style.setProperty('--p', S.dens * 25 + '%'); this.density();
    }
    $('.tabs').replaceChildren(...TABS.map(([k, l]) => h('button', { role: 'tab', 'aria-selected': String(k === this.tab), onclick: () => this.setTab(k) }, l, h('b', null, String(k === 'all' ? this.here().length : this.countTab(k)))))); $('.srt span').textContent = SORTS.find(s => s[0] === S.sort)[1];
    const l = this.list(), sl = $('.sline'), pos = l.findIndex(g => g.id === this.id); sl.replaceChildren(h('button', { onclick: () => this.stats() }, h('span', null, h('b', null, this.q || this.tab !== 'all' ? `${l.length}` : `${this.here().length}`), this.q || this.tab !== 'all' ? ` sur ${this.count(this.here().length)}` : this.here().length > 1 ? ' jeux' : ' jeu'), ic('chart', 17)), h('button', { onclick: () => this.sortSheet() }, SORTS.find(s => s[0] === (this.tab === 'recent' ? 'recent' : S.sort))[1]));
  },
  countTab(k) { const q = this.q; this.q = ''; const n = this.list(k).length; this.q = q; return n; },
  density() {
    const g = $('#grid'); document.documentElement.style.setProperty('--tw', [6, 7.2, 8.6, 11, 14][S.dens] + 'rem'); let c = '';
    if (document.body.classList.contains('tv') && innerWidth >= 760 && g.clientHeight) { // television : assez de colonnes pour voir deux rangees entieres
      const s = getComputedStyle(g), n = k => parseFloat(s[k]) || 0, t = $('.tile', g), lab = t ? t.offsetHeight - t.offsetWidth : 70, w = (g.clientHeight - n('paddingTop') - n('rowGap') * 1.5) / 2 - lab;
      c = `repeat(${clamp(Math.ceil((g.clientWidth - n('paddingLeft') * 2 + n('columnGap')) / (Math.max(60, w) + n('columnGap'))), 5, 11)}, minmax(0, 1fr))`;
    }
    g.style.gridTemplateColumns = c;
  },
  setTab(k) { this.tab = k; this.bar(); this.grid(); if (Nav.pad) { const t = $('.tile'); if (t) Nav.focus(t); } },
  tabStep(d) { const i = TABS.findIndex(t => t[0] === this.tab); this.setTab(TABS[(i + d + TABS.length) % TABS.length][0]); },
  line(g) { const t = lastOf(g); if (!t) return h('span.d.new', null, 'Jamais lancé'); return h('span.d', null, g.saveAt || g.stateAt ? h('i.dot', { title: g.saveAt ? 'Sauvegarde présente' : 'Point de reprise présent' }) : null, h('span', null, `${when(t, true)} · ${dur(tot(g, 's')).replace(/^(\d\d+ h) \d\d$/, '$1')}`)); },
  grid() {
    const l = this.list(), box = $('#grid'), out = [], old = document.activeElement?.dataset?.id;
    for (const g of l) {
      const sig = [g.title, g.fav, g.saveAt, g.stateAt, lastOf(g), Math.floor(tot(g, 's') / 60), g.coverAt, dayKey()].join('|'); let t = this.tiles.get(g.id);
      if (!t || t.sig !== sig) { const e = h('button.tile', { 'data-id': g.id, 'aria-label': `${g.title}, ${lastOf(g) ? 'dernière partie ' + when(lastOf(g)) : 'jamais lancé'}` }, h('span.pic', null, h('img', { src: coverOf(g), alt: '', loading: 'lazy', decoding: 'async' }), g.fav ? h('span.hrt', null, ic('heart', 15)) : null), h('span.n', null, g.title), this.line(g)); e.addEventListener('click', ev => this.tap(g.id, ev)); e.addEventListener('contextmenu', ev => { ev.preventDefault(); this.card(g.id); }); t = { e, sig }; this.tiles.set(g.id, t); }
      t.e.classList.toggle('sel', g.id === this.id); out.push(t.e);
    }
    if (!l.length && (this.q || this.tab !== 'all')) out.push(h('div.empty', null, h('h3', null, this.q ? 'Aucun résultat' : this.tab === 'fav' ? 'Aucun favori' : this.tab === 'never' ? 'Tu as lancé tous tes jeux' : 'Aucune partie récente'), this.q ? `Rien ne correspond à « ${this.q} ».` : this.tab === 'fav' ? 'Touche le cœur d’un jeu pour le retrouver ici.' : ''));
    else if (!this.q && this.tab === 'all') out.push(h('button.tile.add', { onclick: () => this.import() }, h('span.pic', null, ic('plus', 40, 1.5)), h('span.n', null, 'Importer des ROM'), h('span.d', null, '.nds, .zip, .rar ou .7z')));
    box.replaceChildren(...out); if (old) this.tiles.get(old)?.e.focus({ preventScroll: true });
  },
  tap(id, ev) { const g = this.get(id); if (innerWidth < 760 || (coarse() && !Nav.pad)) { this.select(id); this.card(id); } else if (this.id === id && ev && ev.detail !== 0) { if (ev.detail > 1 || Date.now() - (this.selAt || 0) > 350) this.play(id); } else this.select(id); if (g) this.selAt = Date.now(); },
  select(id) { if (this.id === id || !this.get(id)) return; const a = this.tiles.get(this.id); if (a) a.e.classList.remove('sel'); this.id = id; const b = this.tiles.get(id); if (b) b.e.classList.add('sel'); clearTimeout(this.ht); this.ht = setTimeout(() => { this.hero(); this.hints(); }, 60); DB.put('kv', 'sel', id).catch(() => { }); },
  hero() {
    const box = $('#hero'), g = this.sel(); Theme.tint(g); if (!g) { box.replaceChildren(h('div.inf', null, h('div.eyb', null, ic('ds', 16), 'Nintendo DS'), h('h1', null, 'Ajoute ton premier jeu'), h('p.sta', null, 'Importe tes ROM : .nds, .zip, .rar ou .7z.'), h('div.go', null, h('button.play', { onclick: () => this.import() }, ic('plus', 22), 'Importer')))); return; }
    const t = lastOf(g), l = tot(g, 'l'), res = this.canResume(g);
    box.replaceChildren(h('button.cov', { tabindex: -1, 'aria-label': 'Fiche du jeu', onclick: () => this.card(g.id) }, h('img', { src: coverOf(g), alt: '' })), h('div.inf', null, h('div.eyb', null, ic('ds', 16), g.demo ? 'Démo · Nintendo DS' : 'Nintendo DS'), h('h1', null, g.title), h('p.sta', null, t ? `Dernière partie ${when(t)}` : 'Jamais lancé'),
      !l ? null : h('div.chips', null, h('span.chip', null, ic('clock', 15), dur(tot(g, 's'))), l ? h('span.chip', null, plural(l, 'partie', 'parties')) : null, g.saveAt ? h('span.chip.on', null, ic('save', 15), `Sauvegarde ${when(g.saveAt, true)}`) : l ? h('span.chip.off', null, 'Pas de sauvegarde dans le jeu') : null),
      h('div.go', null, h('button.play', { onclick: () => this.play(g.id) }, ic('play', 22), res ? 'Reprendre' : 'Jouer'), h('button.round' + (g.fav ? '.fav' : ''), { 'aria-label': g.fav ? 'Retirer des favoris' : 'Ajouter aux favoris', 'aria-pressed': String(!!g.fav), onclick: () => this.fav(g.id) }, ic('heart', 23)), h('button.round', { 'aria-label': 'Fiche et options', onclick: () => this.card(g.id) }, ic('dots', 24)))));
  },
  away() { const l = [...this.games.values()].filter(g => !g.here && !g.gone && !g.demo).sort((a, b) => a.title.localeCompare(b.title, 'fr')), b = $('#away'); b.hidden = !l.length || !!this.q; if (l.length) b.replaceChildren(h('h3', null, `${this.count(l.length)} à importer sur cet appareil`), h('p', null, 'Leur progression est déjà synchronisée. Ajoute le fichier du jeu et tu reprends où tu en étais.'), ...l.map(g => h('button.aw', { onclick: () => this.card(g.id) }, h('span', null, g.title), h('small', null, lastOf(g) ? `${when(lastOf(g), true)} · ${dur(tot(g, 's'))}` : 'jamais lancé')))); },
  hints() { const e = $('#hints'), g = this.sel(), l = this.list(), i = l.findIndex(x => x.id === this.id), H = (k, t, f) => h('button', { tabindex: -1, onclick: f }, h('b', null, k), t), play = () => g && this.play(g.id), card = () => g && this.card(g.id), pad = Pads.id && Nav.pad; e.replaceChildren(h('span.l' + (Pads.id ? '.on' : ''), null, ic(Pads.id ? 'pad' : 'ds', 19), Pads.id ? Pads.name : 'Clavier et souris', h('span', { style: 'color:var(--mut);margin-left:.8rem' }, l.length ? `${Math.max(0, i) + 1} / ${l.length}` : '')), h('span.r', null, ...(pad ? [H('✕', 'Jouer', play), H('△', 'Fiche', card), H('□', g && g.fav ? 'Retirer des favoris' : 'Favori', () => g && this.fav(g.id)), H('L1 R1', 'Onglets', () => this.tabStep(1)), H('PS', 'Réglages', () => Settings.open())] : [H('↵', 'Jouer', play), H('I', 'Fiche', card), H('T', document.body.classList.contains('tv') ? 'Quitter le mode TV' : 'Mode TV', () => this.tv()), H('F', 'Plein écran', () => fullscreen()), H('/', 'Rechercher', () => this.openSearch())]))); },
  // --- actions
  canResume: g => !!(g.stateAt || (g.saveAt && tot(g, 'l'))),
  play(id) { const g = this.get(id); if (!g) return; this.select(id); if (!g.here) return this.card(id); Game.start(g, 'resume'); },
  launched(g) { const s = (g.st ||= {})[Dev.id] ||= { l: 0, s: 0 }; s.l++; s.t = Date.now(); s.f ||= s.t; this.put(g); },
  time(g, n) { const s = (g.st ||= {})[Dev.id] ||= { l: 1, s: 0, f: Date.now() }; s.s += n; s.t = Date.now(); const d = this.daily[Dev.id] ||= {}, k = dayKey(); d[k] = (d[k] || 0) + n; DB.put('kv', 'daily', this.daily).catch(() => { }); this.put(g); },
  saved(g, at) { g.saveAt = at; this.put(g); Sync.touch('save:' + g.id); }, stated(g, m) { if (m.key.endsWith('|auto')) { g.stateAt = m.at; this.put(g, false); if (Game.paused) Sync.touch('state:' + g.id); } },
  fav(id) { const g = this.get(id); g.fav = !g.fav; g.favAt = Date.now(); this.put(g); this.refresh(); toast(g.fav ? 'Ajouté aux favoris' : 'Retiré des favoris'); },
  search(v, live) { this.q = v; if (!live) { $$('.find input').forEach(i => { i.value = v; }); if (!v) $('.find.mob')?.remove(); } this.bar(); this.grid(); this.away(); },
  openSearch() { const d = $('.find.desk input'); if (d.offsetParent) { d.focus(); d.select(); return; } if ($('.find.mob')) return $('.find.mob input').focus(); const f = h('div.find.mob', null, ic('search', 18), h('input', { type: 'search', placeholder: 'Rechercher un jeu', 'aria-label': 'Rechercher un jeu', enterkeyhint: 'search', autocomplete: 'off', oninput: e => this.search(e.target.value, true) }), h('button', { 'aria-label': 'Fermer la recherche', onclick: () => this.search('') }, ic('x', 18))); $('.sline').before(f); $('input', f).focus(); },
  sortSheet() { const s = Sheets.open({ title: 'Trier la bibliothèque', body: SORTS.map(([k, l]) => item(k === S.sort ? 'check' : 'sort', l, () => { S.sort = k; saveS(); Sheets.close(s); if (this.tab === 'recent') this.tab = 'all'; this.bar(); this.grid(); })) }); const c = $$('.item', s.body)[SORTS.findIndex(x => x[0] === S.sort)]; $$('.item .ic', s.body).forEach(i => { if (!c.contains(i)) i.style.opacity = 0; }); if (Nav.pad) c.focus(); },
  tv(v) { const b = document.body, on = v ?? !b.classList.contains('tv'); if (innerWidth < 760) return toast('Le mode TV est prévu pour un grand écran'); b.classList.toggle('tv', on); tvScale(on); S.tv = on; saveS(); this.icons(); this.hints(); if (on && !document.fullscreenElement) document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => { }); else if (!on && document.fullscreenElement) document.exitFullscreen(); if (on) { Nav.pad = Nav.pad || !!Pads.id; const t = $('.tile.sel') || $('.tile'); if (t) { b.classList.add('pad'); Nav.focus(t); } toast('Mode TV · T ou Création pour quitter'); } if (Game.on) layout(); },
  // --- fiche d'un jeu
  async card(id) {
    const g = this.get(id); if (!g) return; const l = tot(g, 'l'), bak = (await DB.prefix('saves', id + '|bak|')).sort().reverse(), size = g.here && !g.demo ? octets(g.size || 0) : ''; if (Game.busy || (Game.on && !Game.paused)) return; const st = (a, b, c) => h('div.stat', null, h('small', null, a), h('b' + (c ? '.a' : ''), null, b));
    const pts = h('div.pts'), again = () => { Sheets.close(s); this.refresh(); setTimeout(() => this.card(id), 40); }; const dv = Object.entries(g.st || {}).filter(([, x]) => x.l);
    const s = Sheets.open({ title: g.title, head: h('div.gs', null, h('img', { src: coverOf(g), alt: '' }), h('div', null, h('h2', null, g.title), h('p', null, [g.maker, size].filter(Boolean).join(' · ') || 'Nintendo DS'))), cls: 'card', focus: '.play', body: [
      g.here ? h('button.play.full', { onclick: () => { Sheets.closeAll(); this.play(id); } }, ic('play', 22), this.canResume(g) ? 'Reprendre' : 'Jouer') : h('button.play.full', { onclick: () => { Sheets.closeAll(); this.import(); } }, ic('plus', 22), 'Importer ce jeu ici'),
      h('div.stats', null, st('Dernière partie', lastOf(g) ? cap(when(lastOf(g)).replace(/^le /, '')) : 'Jamais lancé'), st('Temps de jeu', l ? dur(tot(g, 's')) : '—'), st('Sauvegarde du jeu', g.saveAt ? cap(when(g.saveAt).replace(/^le /, '')) : 'Aucune', !!g.saveAt), st('Point de reprise', g.stateAt ? cap(when(g.stateAt).replace(/^le /, '')) : 'Aucun', !!g.stateAt), st('Parties lancées', String(l)), st('Première partie', firstOf(g) ? new Date(firstOf(g)).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : '—')),
      dv.length > 1 ? h('p.note', { style: 'margin-bottom:10px' }, dv.map(([d, x]) => `${Sync.devName(d)} : ${dur(x.s)}`).join(' · ')) : null,
      g.here ? [h('h3.sec', null, 'Points de sauvegarde'), pts] : null, h('div.hr'),
      item('heart', g.fav ? 'Retirer des favoris' : 'Ajouter aux favoris', () => { this.fav(id); again(); }),
      g.here && this.canResume(g) ? item('restart', 'Démarrer depuis la cartouche', async () => { if (!g.stateAt || await ask('Démarrer depuis la cartouche ?', 'Le jeu s’ouvre sur son écran titre avec la sauvegarde faite dans le jeu. Le point de reprise actuel sera remplacé quand tu quitteras.', 'Démarrer')) { Sheets.closeAll(); this.select(id); Game.start(g, 'cart'); } }) : null,
      item('image', 'Changer la jaquette', async () => { const [f] = await pick({ accept: 'image/*', force: true }); if (f && await this.setCover(g, f)) again(); }), Covers.url.has(id) ? item('image', 'Revenir à l’icône du jeu', async () => { await DB.del('covers', id); URL.revokeObjectURL(Covers.url.get(id)); Covers.url.delete(id); g.coverAt = Date.now(); await this.put(g); Sync.touch('cover:' + id); again(); }) : null,
      g.demo ? null : item('pen', 'Renommer', () => this.rename(g, again)),
      g.demo ? null : item('up', 'Exporter la sauvegarde', async () => { const x = await DB.get('saves', id); if (!x || !x.bytes.length) return toast('Ce jeu n’a pas encore de sauvegarde'); await give(g.title.replace(/[^\p{L}\p{N} _.-]/gu, '').trim() + '.sav', new Blob([rawSav(x.bytes)])); }, { sub: 'Fichier .sav standard', off: !g.saveAt }),
      g.demo ? null : item('save', 'Remplacer la sauvegarde', async () => { const [f] = await pick(); if (f) { if (await this.setSave(g, f)) again(); } }, { sub: 'Depuis un fichier .sav ou .dsv' }),
      bak.length ? item('clock', 'Versions précédentes', () => this.backups(g, bak, again), { val: String(bak.length), go: true }) : null,
      item('trash', g.here ? 'Retirer de cet appareil' : 'Effacer de la bibliothèque', () => this.remove(g, s), { danger: true }),
    ] });
    if (g.here) drawPoints(pts, g, { load: k => { Sheets.closeAll(); this.select(id); Game.start(g, k); } });
  },
  rename(g, done) { const i = h('input.fld', { value: g.title, maxlength: 80, 'aria-label': 'Nom du jeu', onkeydown: e => { if (e.key === 'Enter') ok(); } }), ok = async () => { const v = i.value.trim(); if (!v) return; g.title = v; g.titleAt = Date.now(); Covers.url.delete('gen:' + g.id); await this.put(g); Sheets.close(s); done(); }, s = Sheets.open({ cls: 'ask', title: 'Renommer', body: [i, h('div.acts', null, h('button.btn.main', { onclick: ok }, 'Enregistrer'), g.orig && g.orig !== g.title ? h('button.btn', { onclick: () => { i.value = g.orig; } }, 'Nom d’origine') : null)], focus: 'input' }); i.select(); },
  async setCover(g, f) {
    try { const b = await createImageBitmap(f), k = Math.min(b.width, b.height), c = document.createElement('canvas'); c.width = c.height = 480; const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(b, (b.width - k) / 2, (b.height - k) / 2, k, k, 0, 0, 480, 480); const o = await new Promise(r => c.toBlob(r, 'image/jpeg', .84)); await DB.put('covers', g.id, o); Covers.url.set(g.id, URL.createObjectURL(o)); g.coverAt = Date.now(); await this.put(g); Sync.touch('cover:' + g.id); return true; } catch { toast('Image illisible. Essaie un JPEG ou un PNG.'); return false; }
  },
  async setSave(g, f) {
    const b = new Uint8Array(await f.arrayBuffer()), n = rawSav(b).length; if (n < 512 || n > 67108864) { toast('Ce fichier n’est pas une sauvegarde DS'); return false; }
    if (n & (n - 1) && !await ask('Taille inhabituelle', `Ce fichier fait ${octets(n)}, ce qui ne correspond pas à une cartouche DS standard. Continuer quand même ?`, 'Continuer')) return false;
    if (g.saveAt && !await ask('Remplacer la sauvegarde ?', 'L’actuelle est conservée dans « Versions précédentes ».', 'Remplacer')) return false; await backup(g.id); const old = await DB.get('saves', g.id);
    await DB.put('saves', g.id, { bytes: b, hash: (await sha256(b)).slice(0, 20), at: Date.now(), dev: Dev.id, base: old ? old.base : null, root: lineage() }); await DB.del('states', g.id + '|auto'); g.stateAt = 0; g.saveAt = Date.now(); await this.put(g); Sync.touch('save:' + g.id); toast('Sauvegarde remplacée'); return true;
  },
  backups(g, l, done) { Promise.all(l.map(k => DB.get('saves', k))).then(a => { const s = Sheets.open({ title: 'Versions précédentes', sub: g.title, body: [h('p.note', null, 'Copies gardées quand tu charges un ancien point, quand tu remplaces une sauvegarde, ou quand deux appareils ont avancé chacun de leur côté.'), ...a.map((x, i) => item('save', cap(when(x.at)), async () => { if (!await ask('Revenir à cette version ?', 'La sauvegarde actuelle rejoint les versions précédentes.', 'Restaurer')) return; await backup(g.id); const old = await DB.get('saves', g.id); await DB.put('saves', g.id, { ...x, at: Date.now(), base: old ? old.base : null }); await DB.del('saves', l[i]); await DB.del('states', g.id + '|auto'); g.stateAt = 0; g.saveAt = Date.now(); await this.put(g); Sync.touch('save:' + g.id); Sheets.close(s); toast('Version restaurée'); done(); }, { sub: `${Sync.devName(x.dev)} · ${octets(rawSav(x.bytes).length)}` }))] }); }); },
  async remove(g, sheet) {
    if (g.demo) { if (!await ask('Retirer Starfall ?', 'Tu pourras la remettre depuis les réglages.', 'Retirer', { danger: true })) return; S.demo = false; saveS(); this.games.delete(g.id); await DB.del('games', g.id); }
    else {
      const r = g.here ? await ask('Retirer de cet appareil ?', 'Le fichier du jeu est supprimé d’ici. Sa sauvegarde et ses statistiques restent, au cas où tu le réimportes.', 'Retirer le jeu', { alt: 'Tout effacer' }) : 'alt'; if (!r) return;
      if (r === 'alt' && !await ask('Tout effacer ?', `La sauvegarde, les points de reprise et les statistiques de « ${g.title} » seront supprimés de cet appareil${Sync.on ? '. Les copies déjà envoyées restent dans ton dépôt GitHub' : ''}. C’est définitif.`, 'Tout effacer', { danger: true })) return;
      if (g.file) try { await (await romDir()).removeEntry(g.file); } catch { } await DB.del('roms', g.id); g.here = false; g.file = null;
      if (r === 'alt') { for (const st of ['states', 'shots']) for (const k of await DB.prefix(st, g.id + '|')) await DB.del(st, k); for (const k of await DB.prefix('saves', g.id)) await DB.del('saves', k); await DB.del('covers', g.id); g.gone = Date.now(); g.saveAt = g.stateAt = 0; g.st = {}; await this.put(g); } else await this.put(g);
    }
    this.tiles.delete(g.id); if (this.id === g.id) this.id = this.list('all')[0]?.id || null; Sheets.closeAll(); this.refresh(); toast('Jeu retiré');
  },
  // --- import
  async import(files) {
    if (this.importing) return toast('Un import est déjà en cours'); if (DB.mem) return toast('Import impossible dans cet aperçu. Ouvre l’app dans ton navigateur.'); if (!files) files = await pick({ many: true, accept: '.nds,.zip,.rar,.7z' }); if (!files.length) return;
    this.importing = true; navigator.storage?.persist?.().catch(() => { }); const nm = h('b', null, ''), pr = h('input', { type: 'range', min: 0, max: 100, value: 0, disabled: true, tabindex: -1, style: 'pointer-events:none', 'aria-hidden': 'true' }), tx = h('p.note', null, 'Garde l’app ouverte jusqu’à la fin.'), css = pr.style; css.setProperty('--p', '0%');
    const s = Sheets.open({ cls: 'ask imp', title: files.length > 1 ? `Import de ${files.length} fichiers` : 'Import en cours', sticky: true, body: [nm, pr, tx] }); $('.close', s.box).remove(); const w = workerOf('import'), added = [], dup = [], bad = [], pend = []; let k = 0;
    w.postMessage({ files, wasm: await wasmOf('unpack').catch(() => null) });
    await new Promise(ok => { w.onerror = () => { bad.push({ name: '', why: 'illisible' }); ok(); }; w.onmessage = e => { const m = e.data; if (m.t === 'file') { k = m.k; nm.textContent = m.name; css.setProperty('--p', (m.k - 1) / m.n * 100 + '%'); } else if (m.t === 'progress') css.setProperty('--p', (k - 1 + m.f) / files.length * 100 + '%'); else if (m.t === 'item') { if (m.status === 'new') pend.push(this.adopt(m, added)); else (m.status === 'dup' ? dup : bad).push(m); } else if (m.t === 'done') ok(); }; });
    await Promise.all(pend); w.terminate(); this.importing = false; Sheets.close(s); if (added.length) { this.q = ''; this.tab = 'all'; this.id = added[0].id; DB.put('kv', 'sel', this.id).catch(() => { }); } this.refresh(); if (added.length) Sync.pull(true).then(() => Sync.push()); // points de reprise de ces jeux, deja faits ailleurs
    const why = { taille: 'taille non prise en charge (512 Mo maximum)', dsi: 'jeu réservé à la DSi', illisible: 'ce n’est pas une ROM DS', archive: 'archive endommagée ou incomplète', vide: 'aucun jeu .nds dans l’archive', mdp: 'archive protégée par un mot de passe', place: 'plus assez d’espace sur l’appareil', refus: 'le navigateur a refusé de l’enregistrer (navigation privée ?)', sav: 'une sauvegarde s’importe depuis la fiche du jeu' }, msg = [added.length ? plural(added.length, 'jeu ajouté', 'jeux ajoutés') : '', dup.length ? plural(dup.length, 'déjà présent', 'déjà présents') : '', bad.length ? plural(bad.length, 'refusé', 'refusés') : ''].filter(Boolean).join(' · ');
    if (bad.length) Sheets.open({ title: msg, body: bad.map(b => h('div.aw', null, h('span', null, b.name || 'Fichier'), h('small', { style: 'white-space:normal;text-align:right' }, why[b.why] || b.why))) }); else if (added.length === 1 && files.length === 1) { this.card(added[0].id); toast(msg); } else toast(msg || 'Rien à importer');
  },
  async adopt(m, added) {
    const x = m.game, old = this.games.get(x.id), g = { st: {}, ...(old || {}), id: x.id, file: x.file, size: x.size, code: x.code, maker: x.maker || old?.maker || '', orig: x.title, here: true, added: Date.now(), gone: 0 }; if (!old || !old.titleAt) g.title = x.title; if (m.icon) { g.px = m.icon; g.color = tone(m.icon); }
    Covers.url.delete('gen:' + g.id); const sv = await DB.get('saves', g.id); if (sv) g.saveAt = sv.at; const au = await DB.get('states', g.id + '|auto'); if (au) g.stateAt = au.at; await this.put(g); added.push(g);
  },
  // --- statistiques
  stats() {
    const a = this.here().filter(g => !g.demo), pl = a.filter(g => tot(g, 'l')), T = [...this.games.values()].reduce((x, g) => x + tot(g, 's'), 0), top = [...this.games.values()].filter(g => tot(g, 's') > 0).sort((x, y) => tot(y, 's') - tot(x, 's')).slice(0, 8), days = [...Array(7)].map((_, i) => { const d = new Date(); d.setDate(d.getDate() - 6 + i); const k = dayKey(d.getTime()); return { l: i === 6 ? 'auj.' : d.toLocaleDateString('fr-FR', { weekday: 'short' }).replace('.', ''), s: Object.values(this.daily).reduce((t, m) => t + (m[k] || 0), 0) }; }), mx = Math.max(60, ...days.map(d => d.s)), st = (a, b, c) => h('div.stat', null, h('small', null, a), h('b' + (c ? '.a' : ''), null, b));
    Sheets.open({ title: 'Statistiques', sub: Sync.on ? 'Tous tes appareils réunis' : 'Sur cet appareil', cls: 'wide', body: [h('div.stats', null, st('Dans la bibliothèque', this.count(a.length)), st('Temps de jeu total', dur(T), true), st('Déjà lancés', `${pl.length} sur ${a.length}`), st('Avec une sauvegarde', String(a.filter(g => g.saveAt).length))), a.length - pl.length ? h('button.btn.full', { onclick: () => { Sheets.closeAll(); this.setTab('never'); $('.bar').scrollIntoView({ behavior: 'smooth' }); } }, `Voir ${a.length - pl.length > 1 ? 'les ' + (a.length - pl.length) + ' jeux jamais lancés' : 'le jeu jamais lancé'}`) : null, h('h3.sec', null, 'Ces 7 derniers jours'), h('div.bars', null, days.map(d => h('div' + (d.s ? '' : '.z'), null, h('em', null, d.s ? dur(d.s) : ''), h('i', { style: { height: Math.max(3, d.s / mx * 78) + '%' } }), d.l))), top.length ? [h('h3.sec', null, 'Les plus joués'), top.map(g => h('button.rank', { onclick: () => { Sheets.closeAll(); this.select(g.id); this.card(g.id); } }, h('img', { src: coverOf(g), alt: '' }), h('span', null, g.title), h('b', null, dur(tot(g, 's')))))] : null, h('div.acts', null, h('button.btn.s', { onclick: () => Data.csv() }, ic('file', 18), 'Exporter en CSV'))] });
  },
};
function tvScale(on) { const r = document.documentElement; r.style.fontSize = on ? 'clamp(18px,1.4vw,38px)' : ''; r.style.setProperty('--z', on ? (parseFloat(getComputedStyle(r).fontSize) / 16 * .98).toFixed(3) : 1); $('#lib').scrollTop = 0; Lib.density(); Wall.slide(); }
// Sauvegarde sans le pied de page du moteur, completee a la taille de la puce : c'est le format .sav standard.
// Le moteur ne garde que ce que le jeu a ecrit ; une puce adressee sur 2 octets fait au moins 8 Ko, sur 3 octets au moins 256 Ko.
const rawSav = b => {
  const n = b.length; if (n < 122 || String.fromCharCode(...b.subarray(n - 16)) !== '|-DESMUME SAVE-|') return b;
  const r = b.slice(0, n - 122), a = b[n - 28], min = a === 2 ? 8192 : a === 3 ? 262144 : 512; if (r.length >= min) return r; const o = new Uint8Array(min).fill(255); o.set(r); return o;
};
async function backup(id, c) { c ||= await DB.get('saves', id); if (!c || !c.bytes || !c.bytes.length) return; await DB.put('saves', `${id}|bak|${c.at}`, c); const l = (await DB.prefix('saves', id + '|bak|')).sort(); while (l.length > 6) await DB.del('saves', l.shift()); }
// ---------------------------------------------------------------- Fond d'ecran et couleurs
const WAVES = [['soie', 'Soie'], ['maree', 'Marée'], ['voile', 'Voile'], ['echo', 'Écho']];
const COLORS = [['argent', 'Argent', '#ffffff', '#a6f1d4'], ['menthe', 'Menthe', '#6fe0b8', '#a6f1d4'], ['ocean', 'Océan', '#5aa9ff', '#a9d2ff'], ['violet', 'Violet', '#a67dff', '#d3bfff'], ['rubis', 'Rubis', '#ff5f78', '#ffb4c0'], ['braise', 'Braise', '#ff8648', '#ffc3a3'], ['or', 'Or', '#f0bd47', '#f8dd96'], ['jeu', 'Couleur du jeu', '', '#a6f1d4']];
const Theme = {
  async apply() { const u = assetUrl('wave-' + S.wave, 'image/webp'), i = new Image(), r = document.documentElement.style; i.src = u; try { await i.decode(); } catch { } r.setProperty('--wave', `url(${u})`); if (i.naturalWidth) r.setProperty('--r', (i.naturalWidth / i.naturalHeight).toFixed(4)); $('#bg').classList.toggle('soie', S.wave === 'soie'); Covers.wave = i.naturalWidth ? i : null; for (const k of [...Covers.url.keys()]) if (k.startsWith('gen:')) Covers.url.delete(k); Lib.tiles.clear(); this.tint(Lib.sel()); Wall.sync(); },
  tint(g) { const c = COLORS.find(c => c[0] === S.color) || COLORS[0], r = document.documentElement.style; let t = c[2], a = c[3]; if (S.color === 'jeu') { const p = g && g.color || [200, 205, 210], m = Math.max(...p, 1), k = 255 / m; t = `rgb(${p.map(v => Math.round(v * k * .9 + 25)).map(v => Math.min(255, v)).join()})`; a = `rgb(${p.map(v => Math.round(v * k * .55 + 115)).map(v => Math.min(255, v)).join()})`; } r.setProperty('--tint', t); r.setProperty('--acc', a); Wall.hue(t); },
};
// ---------------------------------------------------------------- Fond anime
// La boucle « Soie » couvre l'image fixe, qui reste prete dessous : premiere image, et secours si la video est refusee (economie d'energie sur iPhone).
// Deux fichiers : l'image entiere (ordinateur, TV) et, pour un telephone tenu droit, un ruban de trois passages de la vague, celui du milieu en miroir.
const FULL = [3840, 2160], CUT = { large: [0, 3840, 2160], haut: [1400, 2000, 4000] }; // image d'origine, puis debut, largeur et hauteur de la partie couverte
const Wall = {
  kind: '', plain: true, hueTo: [1, 1, 1], hueNow: [1, 1, 1], gl: null, turn: 0, wait: false, again: false, fail: 0,
  get cl() { return $('#bg').classList; }, get v() { return $('#bg video'); },
  // Choix de l'utilisateur, sinon le reglage « Reduire les animations » de l'appareil
  get vif() { return S.anim ?? !matchMedia('(prefers-reduced-motion: reduce)').matches; },
  wanted() { return S.wave === 'soie' && this.vif && (this.plain || this.init()); },
  idle() { return !Game.on && !Game.busy && !document.hidden; },
  // Distance : la liste passe devant, l'image la suit sept fois moins vite puis se pose au bout de sa reserve. Le voile avance avec la liste. En mode TV, seule la grille defile et la fiche reste en haut.
  slide() {
    const b = $('#bg'), m = $('.m', b), s = $('.s', b), H = b.clientHeight, tv = innerWidth >= 760 && document.body.classList.contains('tv'), y = Math.max(0, $(tv ? '#grid' : '#lib').scrollTop), M = Math.min(m.clientHeight - H, H * .22);
    m.style.transform = this.vif && M > 0 ? `translate3d(0,${(-M * (1 - Math.exp(-y * .14 / M))).toFixed(2)}px,0)` : ''; s.style.transform = `translate3d(0,${-Math.min(tv ? 0 : y, s.clientHeight - H)}px,0)`;
  },
  // Meme cadrage que l'image fixe : on lit ses mesures dans la page
  geo() {
    const b = $('#bg .w'), W = b.clientWidth, H = b.clientHeight, p = b.firstElementChild.clientHeight; if (p) { const s = p / FULL[1]; return { W, H, s, x: .74 * (W - FULL[0] * s), y: 0, ruban: true }; }
    const c = getComputedStyle(b), s = Math.max(W / FULL[0], H / FULL[1]); return { W, H, s, x: (parseFloat(c.backgroundPositionX) / 100 || 0) * (W - FULL[0] * s), y: (parseFloat(c.backgroundPositionY) / 100 || 0) * (H - FULL[1] * s) };
  },
  pick(g) { const k = g.ruban ? 'haut' : coarse() && innerHeight < 548 ? '' : 'large'; return FOND[k] || document.getElementById('a-fond-' + k) ? k : ''; },
  // Le fichier est telecharge une seule fois, puis garde sur l'appareil : il marche aussi hors ligne. Lu depuis la memoire, et par son adresse si le navigateur n'y arrive pas.
  async file(kind) {
    if (document.getElementById('a-fond-' + kind)) return new Blob([asset('fond-' + kind)], { type: 'video/mp4' });
    const u = FOND[kind]; let c = null; if (!isLocal) try { c = await caches.open('duo-fond'); const hit = await c.match(u); if (hit) return hit.blob(); } catch { } if (S.anim !== true && navigator.connection?.saveData) return null;
    const r = await fetch(u).catch(() => null); if (!r || !r.ok) return null; const b = await r.blob();
    if (c) try { await c.put(u, new Response(b, { headers: { 'Content-Type': 'video/mp4' } })); for (const k of await c.keys()) if (!Object.values(FOND).some(f => k.url.endsWith(f))) await c.delete(k); } catch { } return b;
  },
  stop(off) { this.turn++; if (!this.v.paused) this.v.pause(); if (off) this.cl.remove('anime'); },
  // Libere le decodeur video : pendant une partie sur iPhone, toute la puissance va au jeu.
  free() { this.stop(true); if (this.kind) { this.kind = ''; const v = this.v, u = v.src; v.removeAttribute('src'); v.load(); URL.revokeObjectURL(u); } },
  async sync() {
    this.slide(); if (this.wait) { this.again = true; return; }
    if (!this.wanted()) return this.free(); if (!this.idle()) return isIOS && (Game.on || Game.busy) ? this.free() : this.stop(); if (this.fail > 2) return;
    const kind = this.pick(this.geo()), v = this.v; if (!kind) return this.free(); this.wait = true;
    try {
      if (kind !== this.kind) { const b = await this.file(kind); if (!b) return; const u = v.src; this.kind = kind; v.muted = true; v.src = this.fail === 1 && FOND[kind] ? FOND[kind] : URL.createObjectURL(b); if (u) URL.revokeObjectURL(u); }
      this.place(); if (!this.idle() || !this.wanted()) { this.again = true; return; }
      await Promise.race([v.play(), new Promise((_, no) => setTimeout(() => no(new Error('delai')), 6000))]); if (v.requestVideoFrameCallback) await new Promise(ok => { v.requestVideoFrameCallback(ok); setTimeout(ok, 1500); });
      if (v.paused) return; this.cl.toggle('teinte', !this.plain); this.hueNow = [...this.hueTo]; this.paint(++this.turn); this.cl.add('anime'); this.fail = 0;
    } catch (e) { this.why = e.name + ' : ' + e.message; this.cl.remove('anime'); if (e.name !== 'NotAllowedError' && e.name !== 'AbortError' && this.idle()) { this.fail++; this.kind = ''; v.removeAttribute('src'); v.load(); this.again = this.fail < 3; } } finally { this.wait = false; if (this.again) { this.again = false; this.sync(); } }
  },
  place() { if (!this.kind) return; const g = this.g = this.geo(), [a, w, h] = CUT[this.kind]; Object.assign(this.v.style, { left: g.x + a * g.s + 'px', top: g.y + 'px', width: w * g.s + 'px', height: h * g.s + 'px' }); },
  hue(css) {
    const m = css[0] === '#' ? [1, 3, 5].map(i => parseInt(css.slice(i, i + 2), 16)) : css.match(/\d+/g).slice(0, 3).map(Number), was = this.plain, live = this.cl.contains('anime') && !this.v.paused; this.hueTo = m.map(x => x / 255); this.plain = this.hueTo.every(x => x > .99);
    if (!this.plain && live && this.init() && !this.cl.contains('teinte')) { this.hueNow = [1, 1, 1]; this.paint(++this.turn); this.cl.add('teinte'); } if (was !== this.plain && !live) this.sync();
  },
  // Couleur appliquee par la carte graphique : les melanges CSS par-dessus une video ne sont pas fiables dans Safari.
  init() {
    if (this.gl) return true; const c = $('#bg canvas'), gl = c.getContext('webgl', { alpha: false, antialias: false, depth: false, powerPreference: 'low-power' }); if (!gl || gl.isContextLost()) return false;
    const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); return o; }, p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, 'attribute vec2 a;uniform vec4 r;varying vec2 u;void main(){u=r.xy+a*r.zw;gl_Position=vec4(a.x*2.-1.,1.-a.y*2.,0.,1.);}')); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, 'precision mediump float;uniform sampler2D t;uniform vec3 c;varying vec2 u;void main(){gl_FragColor=vec4(texture2D(t,u).rgb*c,1.);}'));
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return false; gl.useProgram(p); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW); const a = gl.getAttribLocation(p, 'a'); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    if (!this.ears) { this.ears = true; c.addEventListener('webglcontextlost', e => { e.preventDefault(); this.gl = null; if (!this.plain) this.stop(true); }); c.addEventListener('webglcontextrestored', () => this.sync()); } this.gl = gl; this.ur = gl.getUniformLocation(p, 'r'); this.uc = gl.getUniformLocation(p, 'c'); return true;
  },
  paint(turn) {
    const v = this.v, gl = this.gl, g = this.g; if (turn !== this.turn || !gl || !g || v.paused || !this.kind) return;
    if (this.plain && this.hueNow.every(x => x > .985)) return this.cl.remove('teinte');
    if (v.readyState >= 2 && v.videoWidth) {
      const c = gl.canvas, d = Math.min(devicePixelRatio || 1, 2), W = Math.round(g.W * d), H = Math.round(g.H * d), [a, w, h] = CUT[this.kind]; if (c.width !== W || c.height !== H) { c.width = W; c.height = H; gl.viewport(0, 0, W, H); }
      const n = performance.now(), k = 1 - Math.exp(-(n - (this.at || n)) / 170); this.at = n; this.hueNow = this.hueNow.map((x, i) => x + (this.hueTo[i] - x) * k); gl.uniform3fv(this.uc, this.hueNow); gl.uniform4f(this.ur, -(g.x + a * g.s) / (w * g.s), -g.y / (h * g.s), g.W / (w * g.s), g.H / (h * g.s));
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, v); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    const next = () => this.paint(turn); v.requestVideoFrameCallback ? v.requestVideoFrameCallback(next) : setTimeout(next, 33);
  },
};
