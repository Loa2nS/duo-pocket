// ---------------------------------------------------------------- Synchronisation par un depot GitHub prive
// Un fichier par sauvegarde, un fichier de statistiques par appareil : deux appareils n'ecrivent jamais la meme ligne.
const REP = 'duo-pocket-sauvegardes', defOwner = () => bureau?.compte || (location.hostname.endsWith('.github.io') ? location.hostname.split('.')[0] : '');
const packf = (head, b) => { const j = new TextEncoder().encode(JSON.stringify(head) + '\n'), o = new Uint8Array(j.length + b.length); o.set(j); o.set(b, j.length); return o; };
const unpackf = b => { const i = b.indexOf(10); return [JSON.parse(new TextDecoder().decode(b.subarray(0, i))), b.slice(i + 1)]; };
class ApiErr extends Error { constructor(s, m) { super(m || 'HTTP ' + s); this.status = s; } }
const Sync = {
  on: false, c: null, state: 'off', err: '', dirty: new Set(), lock: Promise.resolve(), t: 0, base: 'https://api.github.com',
  devName(d) { return d === Dev.id ? Dev.name + ' (ici)' : this.c?.devs?.[d]?.name || 'Autre appareil'; },
  async init() { this.c = await DB.get('kv', 'sync') || null; this.on = !!(this.c && this.c.token); this.dirty = new Set(await DB.get('kv', 'dirty') || []); this.state = this.on ? 'idle' : 'off'; setInterval(() => this.beat(), 10000); if (this.on) { this.pull(true).then(() => this.push()); } },
  // Toutes les 10 s, app visible : recuperer, et reessayer ce qui n'a pas pu partir. En jeu, seulement les sauvegardes en attente.
  beat() { if (!this.on || document.hidden) return; if (Game.on) { if ([...this.dirty].some(k => k.startsWith('save') && k.slice(5) !== this.clash)) this.push(); } else this.pull().then(() => this.push()); },
  store() { return DB.put('kv', 'sync', this.c); },
  set(st, err = '') { this.state = st; this.err = err; Lib.icons(); Settings.live(); },
  async api(path, o = {}) {
    let r; try { r = await fetch(this.base + path, { method: o.method || 'GET', cache: 'no-store', headers: { Authorization: 'Bearer ' + this.c.token, Accept: o.raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(o.etag ? { 'If-None-Match': o.etag } : {}), ...(o.body ? { 'Content-Type': 'application/json' } : {}) }, body: o.body ? JSON.stringify(o.body) : undefined }); } catch { throw new ApiErr(0, 'hors ligne'); }
    if (r.status === 304) return null; if (!r.ok) { const e = new ApiErr(r.status, (await r.json().catch(() => ({}))).message); throw e; }
    if (o.raw) return new Uint8Array(await r.arrayBuffer()); const j = r.status === 204 ? {} : await r.json(); if (o.tag) o.tag(r.headers.get('ETag')); return j;
  },
  say(e) { return e.status === 401 ? 'Jeton refusé ou expiré' : e.status === 403 ? (/not accessible/i.test(e.message) ? 'Le jeton doit avoir « Contents : Read and write »' : 'Accès refusé par GitHub') : e.status === 404 ? 'Dépôt introuvable avec ce jeton' : e.status === 0 ? 'Hors ligne' : 'GitHub ne répond pas (' + e.status + ')'; },
  // --- liaison
  async link(repo, key) {
    key = key.trim(); if (key.startsWith('DUO1-')) { try { const j = JSON.parse(new TextDecoder().decode(unb64(key.slice(5)))); repo = j.r; key = j.t; } catch { throw new Error('Code de liaison illisible'); } } repo = repo.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\/+$/, ''); if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('Indique le dépôt sous la forme compte/dépôt'); if (!/^(github_pat_|gh[pousr]_)\w{20,}/.test(key)) throw new Error('Ce n’est pas un jeton GitHub. Copie le texte qui commence par github_pat_, affiché juste après « Generate token ».');
    const old = this.c; this.c = { repo, token: key, tree: {}, etag: {}, devs: {}, branch: 'main' }; let info; try { info = await this.api('/repos/' + repo); } catch (e) { this.c = old; throw new Error(e.status === 404 ? 'Ce jeton n’ouvre pas ' + repo + '. Vérifie le nom du dépôt, puis « Repository access » du jeton dans GitHub.' : this.say(e)); }
    if (!info.private) { this.c = old; throw new Error('Ce dépôt est public. Choisis un dépôt privé pour tes sauvegardes.'); } if (info.permissions && info.permissions.push === false) { this.c = old; throw new Error('Ce jeton ne permet pas d’écrire. Dans GitHub, mets « Contents » sur « Read and write ».'); }
    this.c.branch = info.default_branch || 'main'; this.on = true; await this.store(); for (const g of Lib.games.values()) { if (g.demo) continue; if (g.saveAt) this.dirty.add('save:' + g.id); if (g.coverAt) this.dirty.add('cover:' + g.id); if (g.stateAt) this.dirty.add('state:' + g.id); } this.dirty.add('meta'); await this.pull(true); await this.push(); if (this.state === 'err') { const m = this.err; await this.unlink(); throw new Error(m); }
  },
  async unlink() { this.on = false; this.c = null; this.dirty.clear(); await DB.del('kv', 'sync'); await DB.del('kv', 'dirty'); this.set('off'); },
  code() { return 'DUO1-' + b64(new TextEncoder().encode(JSON.stringify({ r: this.c.repo, t: this.c.token }))); },
  // --- file d'attente
  touch(k) {
    if (!this.on || k.includes('starfall')) return; this.dirty.add(k); DB.put('kv', 'dirty', [...this.dirty]).catch(() => { });
    const save = k.startsWith('save'); if (!save && Game.on && !Game.paused) return; // en pleine partie, seules les sauvegardes partent : le reste attend la pause
    const ms = save ? 250 : Game.on ? 4000 : 2000, due = Date.now() + ms; if (this.t && this.due <= due) return; clearTimeout(this.t); this.due = due; this.t = setTimeout(() => { this.t = 0; this.push(); }, ms);
  },
  run(f) { const p = this.lock.then(f, f); this.lock = p.catch(() => { }); return p; },
  path(k) { const [t, id] = k.split(':'); return t === 'meta' ? `appareils/${Dev.id}.json` : t === 'save' ? `sauvegardes/${id}.duo` : t === 'state' ? `reprises/${id}.duo` : `jaquettes/${id}.jpg`; },
  async make(k) { // contenu a envoyer, ou null s'il n'y a plus rien
    const [t, id] = k.split(':'), g = Lib.get(id);
    if (t === 'meta') { const o = {}; for (const x of Lib.games.values()) if (!x.demo) o[x.id] = { n: x.title, na: x.titleAt || 0, f: x.fav ? 1 : 0, fa: x.favAt || 0, c: x.code, m: x.maker, z: x.size, a: x.added, ca: x.coverAt || 0, x: x.gone || 0, h: x.here ? 1 : 0, s: x.st?.[Dev.id] || null }; return [new TextEncoder().encode(JSON.stringify({ duo: 1, appareil: Dev.name, vu: Date.now(), jours: Lib.daily[Dev.id] || {}, jeux: o }, null, 1)), `Statistiques de ${Dev.name}`]; }
    if (t === 'save') { const s = await DB.get('saves', id); if (!s) return null; return [packf({ duo: 1, at: s.at, hash: s.hash, dev: s.dev, root: s.root, nom: Dev.name, jeu: g?.title }, await gzip(s.bytes)), `${g?.title || 'Jeu'} : sauvegarde (${Dev.name})`, s.hash]; }
    if (t === 'state') { const s = await DB.get('states', id + '|auto'); if (!s || s.gz.length > 40e6) return null; return [packf({ duo: 1, at: s.at, hash: s.hash, eng: s.eng, dev: s.dev, shot: await DB.get('shots', id + '|auto') || '' }, s.gz), `${g?.title || 'Jeu'} : reprise (${Dev.name})`]; }
    const c = await DB.get('covers', id); return c ? [new Uint8Array(await c.arrayBuffer()), `${g?.title || 'Jeu'} : jaquette`] : this.c.tree[this.path(k)] ? [new Uint8Array(0), `${g?.title || 'Jeu'} : jaquette retirée`] : null;
  },
  push() {
    if (!this.on || !this.dirty.size) return Promise.resolve(); clearTimeout(this.t); this.t = 0;
    return this.run(async () => {
      if (!this.on) return; this.set('work'); const order = [...this.dirty].sort((a, b) => 'smcs'.indexOf(a[0] === 's' && a[1] === 't' ? 'z' : a[0]) - 'smcs'.indexOf(b[0] === 's' && b[1] === 't' ? 'z' : b[0])).sort((a, b) => a.startsWith('state') - b.startsWith('state'));
      try {
        for (const k of order) {
          this.dirty.delete(k); let done = false; const path = this.path(k), st = k.startsWith('state');
          for (let i = 0; i < 4 && !done; i++) {
            const m = await this.make(k); if (!m) { done = true; break; }
            try { if (st && !this.c.tree['@reprises']) await this.branch(); const r = await this.api(`/repos/${this.c.repo}/contents/${path}`, { method: 'PUT', body: { message: m[1], content: b64(m[0]), ...(st ? { branch: 'reprises' } : {}), ...(this.c.tree[path] ? { sha: this.c.tree[path] } : {}) } }); this.c.tree[path] = r.content.sha; if (k.startsWith('save')) await this.synced(k.slice(5), m[2]); done = true; }
            catch (e) { if (![409, 422, 404].includes(e.status)) { this.dirty.add(k); throw e; } const was = this.c.tree[path]; await sleep(200 + i * 500); await this.fetch(st ? 'reprises' : this.c.branch, true); if (Game.hold && k.endsWith(Game.hold) && this.c.tree[path] === was) { this.clash = Game.hold; break; } if (k.startsWith('save')) { const s = await DB.get('saves', k.slice(5)); if (s && s.base === s.hash) done = true; } }
          }
          if (!done) this.dirty.add(k); await DB.put('kv', 'dirty', [...this.dirty]); await this.store();
        }
        if ((this.c.np = (this.c.np || 0) + order.filter(k => k.startsWith('state')).length) > 40) await this.squash(); this.c.last = Date.now(); await this.store(); this.set('idle');
      } catch (e) { await DB.put('kv', 'dirty', [...this.dirty]).catch(() => { }); this.set(e.status === 0 ? 'idle' : 'err', this.say(e)); if (e.status === undefined) console.error(e); }
    });
  },
  async synced(id, hash) { const s = await DB.get('saves', id); if (s && s.hash === hash) { s.base = hash; await DB.put('saves', id, s); } else if (s) { s.base = hash; await DB.put('saves', id, s); this.dirty.add('save:' + id); } },
  // Branche a part pour les points de reprise, volumineux : son historique est aplati de temps en temps.
  async branch() { const R = `/repos/${this.c.repo}/git`; try { await this.api(R + '/ref/heads/reprises'); } catch (e) { if (e.status !== 404) throw e; const m = await this.api(`${R}/ref/heads/${this.c.branch}`); const t = await this.api(R + '/trees', { method: 'POST', body: { tree: [{ path: 'LISEZ-MOI.md', mode: '100644', type: 'blob', content: 'Points de reprise de Duo Pocket.\n' }] } }); const c = await this.api(R + '/commits', { method: 'POST', body: { message: 'Points de reprise', tree: t.sha, parents: [] } }).catch(() => ({ sha: m.object.sha })); await this.api(R + '/refs', { method: 'POST', body: { ref: 'refs/heads/reprises', sha: c.sha } }); } this.c.tree['@reprises'] = 1; },
  async squash() { const R = `/repos/${this.c.repo}/git`; try { const h = await this.api(R + '/ref/heads/reprises'), c = await this.api(R + '/commits/' + h.object.sha), n = await this.api(R + '/commits', { method: 'POST', body: { message: 'Points de reprise (historique aplati)', tree: c.tree.sha, parents: [] } }); await this.api(R + '/refs/heads/reprises', { method: 'PATCH', body: { sha: n.sha, force: true } }); this.c.np = 0; } catch { } },
  pull(force) { if (!this.on) return Promise.resolve(); if (!Game.hold) this.clash = null; return this.run(async () => { if (!this.on) return; try { const a = await this.fetch(this.c.branch, force), b = await this.fetch('reprises', force); this.c.last = Date.now(); await this.store(); if (this.state !== 'work') this.set('idle'); if (a || b) Lib.refresh(); } catch (e) { this.set(e.status === 0 ? 'idle' : 'err', this.say(e)); if (e.status === undefined) console.error(e); } }); },
  async fetch(branch, force) {
    let r, et = null; try { r = await this.api(`/repos/${this.c.repo}/git/trees/${branch}?recursive=1`, { etag: force ? null : this.c.etag[branch], tag: e => { et = e; } }); } catch (e) { if (e.status === 404 || e.status === 409) return false; throw e; }
    if (!r) return false; const T = this.c.tree; let ch = false, wait = false; if (branch === 'reprises') T['@reprises'] = 1;
    for (const f of r.tree) {
      if (f.type !== 'blob' || T[f.path] === f.sha || !/^(appareils|sauvegardes|reprises|jaquettes)\//.test(f.path)) continue; if ((branch === 'reprises') !== f.path.startsWith('reprises/')) continue;
      if (f.path === `appareils/${Dev.id}.json`) { T[f.path] = f.sha; continue; } const id = f.path.split('/')[1].split('.')[0]; if (Game.hold === id) { wait = true; continue; } // partie en cours : on fusionnera a la fin
      if (f.path.startsWith('reprises/') && !Lib.get(id)?.here) continue; // inutile tant que le jeu n'est pas sur cet appareil
      const b = await this.api(`/repos/${this.c.repo}/git/blobs/${f.sha}`, { raw: true }); if (Game.hold === id) { wait = true; continue; } try { await this.merge(f.path, id, b); ch = true; } catch (e) { if (e === 'hold') { wait = true; continue; } console.error(f.path, e); } T[f.path] = f.sha;
    }
    this.c.etag[branch] = wait ? null : et; await this.store(); return ch;
  },
  async merge(path, id, b) {
    if (path.startsWith('appareils/')) {
      const j = JSON.parse(new TextDecoder().decode(b)); (this.c.devs ||= {})[id] = { name: j.appareil, vu: j.vu }; Lib.daily[id] = j.jours || {}; await DB.put('kv', 'daily', Lib.daily);
      for (const [gid, m] of Object.entries(j.jeux || {})) {
        if (!/^[0-9a-f]{64}$/.test(gid)) continue; let g = Lib.get(gid); if (m.x && !g) continue; if (m.x && !g.here && m.x > lastOf(g)) { Lib.games.delete(gid); await DB.del('games', gid); continue; }
        if (!g) g = { id: gid, title: m.n, code: m.c, maker: m.m, size: m.z, added: m.a, here: false, st: {}, titleAt: 0, favAt: 0 }; if ((m.na || 0) > (g.titleAt || 0)) { g.title = m.n; g.titleAt = m.na; Covers.url.delete('gen:' + gid); } if ((m.fa || 0) > (g.favAt || 0)) { g.fav = !!m.f; g.favAt = m.fa; } if (m.s) (g.st ||= {})[id] = m.s; await Lib.put(g, false);
      }
    } else if (path.startsWith('sauvegardes/')) {
      const [m, z] = unpackf(b), bytes = await gunzip(z), L = await DB.get('saves', id); if (Game.hold === id) throw 'hold';
      const R = { bytes, hash: m.hash, at: m.at, dev: m.dev, base: m.hash, root: m.root }, g = Lib.get(id) || { id, title: m.jeu || 'Jeu DS', here: false, st: {}, added: 0 };
      if (!L || L.hash === R.hash || L.hash === L.base) { if (L && L.hash !== R.hash && L.root !== R.root) await backup(id, L); await DB.put('saves', id, R); } // autre lignee : l'ancienne partie reste dans la fiche
      else if (R.at > L.at) { await backup(id, L); await DB.put('saves', id, R); this.dirty.delete('save:' + id); toast(`${g.title} : deux progressions trouvées. La plus récente est active, l’autre est dans sa fiche.`, { ms: 8000 }); }
      else { await backup(id, R); L.base = R.hash; await DB.put('saves', id, L); this.dirty.add('save:' + id); toast(`${g.title} : deux progressions trouvées. Celle d’ici, plus récente, reste active ; l’autre est dans sa fiche.`, { ms: 8000 }); }
      const n = await DB.get('saves', id); g.saveAt = n.at; await Lib.put(g, false);
    } else if (path.startsWith('reprises/')) {
      const [m, z] = unpackf(b), L = await DB.get('states', id + '|auto'); if (Game.hold === id) throw 'hold'; if (m.eng !== ENGINE_ID || (L && L.at >= m.at)) return; await DB.put('states', id + '|auto', { gz: z, at: m.at, hash: m.hash, eng: m.eng, dev: m.dev }); if (/^data:image\/(jpeg|webp|png);base64,/.test(m.shot || '')) await DB.put('shots', id + '|auto', m.shot); const g = Lib.get(id); if (g) { g.stateAt = m.at; await Lib.put(g, false); }
    } else if (path.startsWith('jaquettes/')) { if (this.dirty.has('cover:' + id)) return; if (!b.length) { await DB.del('covers', id); if (Covers.url.has(id)) { URL.revokeObjectURL(Covers.url.get(id)); Covers.url.delete(id); } const g = Lib.get(id); if (g) { g.coverAt = 0; Lib.tiles.delete(id); await Lib.put(g, false); } return; } const o = new Blob([b], { type: 'image/jpeg' }); await DB.put('covers', id, o); Covers.url.set(id, URL.createObjectURL(o)); const g = Lib.get(id); if (g) { g.coverAt = Date.now(); Lib.tiles.delete(id); await Lib.put(g, false); } }
  },
};
// ---------------------------------------------------------------- Copie complete (JSON) et statistiques (CSV)
const Data = {
  async export() {
    const o = { app: 'Duo Pocket', schemaVersion: 1, version: VERSION, date: new Date().toISOString(), appareil: Dev.name, reglages: S, jours: Lib.daily, jeux: [], sauvegardes: {} };
    for (const g of Lib.games.values()) if (!g.demo) o.jeux.push({ ...g, px: g.px ? b64(new Uint8Array(g.px)) : null, here: undefined, file: undefined }); for (const k of await DB.keys('saves')) if (!k.includes('|')) { const s = await DB.get('saves', k); o.sauvegardes[k] = { at: s.at, hash: s.hash, dev: s.dev, root: s.root, gz: b64(await gzip(s.bytes)) }; }
    if (await give(`Duo Pocket ${dayKey()}.json`, new Blob([JSON.stringify(o)], { type: 'application/json' }))) toast('Copie enregistrée, sans les ROM');
  },
  async import() {
    const [f] = await pick({ accept: '.json,application/json' }); if (!f) return; let j; try { j = JSON.parse(await f.text()); } catch { return toast('Fichier illisible'); } if (j.app !== 'Duo Pocket' || !(j.schemaVersion <= 1)) return toast('Ce fichier ne vient pas de cette version de Duo Pocket'); if (!await ask('Restaurer cette copie ?', `${plural((j.jeux || []).length, 'jeu', 'jeux')}, enregistrés le ${new Date(j.date).toLocaleDateString('fr-FR')}. Pour chaque jeu, la sauvegarde la plus récente est gardée.`, 'Restaurer')) return;
    for (const [d, m] of Object.entries(j.jours || {})) Lib.daily[d] = { ...m, ...(Lib.daily[d] || {}) }; await DB.put('kv', 'daily', Lib.daily);
    for (const x of j.jeux || []) { if (!/^[0-9a-f]{64}$/.test(x.id)) continue; const g = Lib.get(x.id) || { ...x, here: false, file: null, px: x.px ? new Uint8ClampedArray(unb64(x.px)) : null }; g.st = { ...(x.st || {}), ...(g.st || {}) }; if ((x.favAt || 0) > (g.favAt || 0)) { g.fav = x.fav; g.favAt = x.favAt; } await Lib.put(g); }
    for (const [id, s] of Object.entries(j.sauvegardes || {})) { const L = await DB.get('saves', id); if (L && L.at >= s.at) continue; if (L) await backup(id); const bytes = await gunzip(unb64(s.gz)); await DB.put('saves', id, { bytes, hash: s.hash, at: s.at, dev: s.dev, base: L ? L.base : null, root: s.root }); const g = Lib.get(id); if (g) { g.saveAt = s.at; await Lib.put(g); } Sync.touch('save:' + id); }
    Lib.tiles.clear(); Lib.refresh(); toast('Copie restaurée');
  },
  csv() { const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`, d = t => (t ? new Date(t).toLocaleString('fr-FR') : ''), l = [['Jeu', 'Éditeur', 'Favori', 'Parties', 'Minutes de jeu', 'Première partie', 'Dernière partie', 'Sauvegarde du jeu', 'Sur cet appareil']]; for (const g of Lib.list('all', 'name').concat([...Lib.games.values()].filter(g => !g.here))) if (!g.demo) l.push([g.title, g.maker, g.fav ? 'oui' : 'non', tot(g, 'l'), Math.round(tot(g, 's') / 60), d(firstOf(g)), d(lastOf(g)), d(g.saveAt), g.here ? 'oui' : 'non']); give(`Duo Pocket statistiques ${dayKey()}.csv`, new Blob(['\ufeff' + l.map(r => r.map(q).join(';')).join('\r\n')], { type: 'text/csv' })); },
};
