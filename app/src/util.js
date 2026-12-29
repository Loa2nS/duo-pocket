// Outils communs de l'interface
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const ua = navigator.userAgent, isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches || navigator.standalone === true;
const bureau = window.duoBureau || null; // application Mac ou Windows (dossier desktop/)
const isLocal = location.protocol === 'file:' || !!bureau, coarse = () => matchMedia('(pointer: coarse)').matches;
const sleep = ms => new Promise(r => setTimeout(r, ms)), clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const plural = (n, a, b) => `${n.toLocaleString('fr-FR')} ${n > 1 ? b : a}`;
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
// Espaces insecables de la typographie francaise
const fr = s => s.replace(/« /g, '«\u00a0').replace(/ ([»:;?!])/g, '\u00a0$1');
function h(tag, at, ...kids) {
  const [t, ...cls] = tag.split('.'), e = document.createElement(t || 'div'); if (cls.length) e.className = cls.join(' ');
  for (const k in at || {}) { const v = at[k]; if (v == null || v === false) continue; if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'html') e.innerHTML = v; else if (k === 'style' && typeof v === 'object') for (const p in v) e.style.setProperty(p, v[p]); else if (k in e && k !== 'list' && typeof v !== 'string') e[k] = v; else e.setAttribute(k, v === true ? '' : v); }
  for (const c of kids.flat(9)) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(typeof c === 'string' ? fr(c) : c));
  return e;
}
const ICONS = {
  gear: '<path d="M10.29 5.16 10.47 2.83 13.53 2.83 13.71 5.16 15.63 5.95 17.41 4.43 19.57 6.59 18.05 8.37 18.84 10.29 21.17 10.47 21.17 13.53 18.84 13.71 18.05 15.63 19.57 17.41 17.41 19.57 15.63 18.05 13.71 18.84 13.53 21.17 10.47 21.17 10.29 18.84 8.37 18.05 6.59 19.57 4.43 17.41 5.95 15.63 5.16 13.71 2.83 13.53 2.83 10.47 5.16 10.29 5.95 8.37 4.43 6.59 6.59 4.43 8.37 5.95Z"/><circle cx="12" cy="12" r="3.1"/>',
  pad: '<path d="M7.200 6.500h9.600c2.500 0 4 1.500 4.500 4l.9 5c.3 1.900-.6 3.200-2.100 3.200-1.200 0-1.900-.6-2.700-1.700l-1-1.300H7.600l-1 1.300c-.8 1.100-1.500 1.700-2.700 1.700-1.500 0-2.400-1.300-2.100-3.200l.9-5c.5-2.500 2-4 4.500-4Z"/><path d="M8.300 9.300v3.400M6.600 11H10"/><circle cx="15.200" cy="12.300" r=".5" fill="currentColor"/><circle cx="17.200" cy="10.200" r=".5" fill="currentColor"/>',
  phone: '<rect x="6.500" y="3" width="11" height="18" rx="2.600"/><path d="m9.700 10.600 1.700 1.700 3-3.300M10.800 18.200h2.400"/>',
  phoneadd: '<rect x="6.500" y="3" width="11" height="18" rx="2.600"/><path d="M12 8.200v5.600m0 0-2.300-2.300m2.300 2.300 2.300-2.300M10.800 18.200h2.400"/>',
  sync: '<path d="M20 11.500A8 8 0 0 0 6 6.700L4 8.700M4 4.500v4.200h4.200M4 12.500a8 8 0 0 0 14 4.800l2-2M20 19.500v-4.200h-4.200"/>',
  tv: '<rect x="3" y="5" width="18" height="12" rx="2.200"/><path d="M8.500 20.500h7"/>',
  heart: '<path d="M12 20s-7.500-4.600-7.500-10.200C4.500 7 6.500 5 8.800 5c1.400 0 2.500.7 3.200 1.800C12.700 5.700 13.800 5 15.200 5c2.300 0 4.300 2 4.300 4.800C19.500 15.400 12 20 12 20Z"/>',
  dots: '<g fill="currentColor" stroke="none"><circle cx="5.500" cy="12" r="1.700"/><circle cx="12" cy="12" r="1.700"/><circle cx="18.500" cy="12" r="1.700"/></g>',
  play: '<path d="M8 5.700v12.600c0 .6.700 1 1.200.7l9.600-6.300c.5-.3.500-1 0-1.400L9.200 5c-.5-.3-1.200 0-1.200.7Z" fill="currentColor" stroke="none"/>',
  search: '<circle cx="10.800" cy="10.800" r="6.300"/><path d="m15.500 15.500 5 5"/>', sort: '<path d="M4 6.500h16M4 12h11M4 17.500h6"/>', plus: '<path d="M12 5v14M5 12h14"/>', x: '<path d="m6 6 12 12M18 6 6 18"/>',
  back: '<path d="M14.500 5.500 8 12l6.500 6.500"/>', next: '<path d="m9.500 5.500 6.500 6.500-6.500 6.500"/>', check: '<path d="m5 12.500 4.500 4.500L19 7.500"/>',
  save: '<path d="M12 4v10m0 0-3.500-3.500M12 14l3.500-3.500M5 15.500V18a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-2.500"/>', up: '<path d="M12 14V4m0 0L8.500 7.500M12 4l3.500 3.500M5 15.500V18a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-2.500"/>',
  fast: '<g fill="currentColor" stroke="none"><path d="M4 6.700v10.600c0 .6.600.9 1 .6l7-5.300c.4-.3.400-.9 0-1.200L5 6.100c-.4-.3-1 0-1 .6Z"/><path d="M12.500 6.700v10.600c0 .6.600.9 1 .6l7-5.300c.4-.3.400-.9 0-1.200l-7-5.300c-.4-.3-1 0-1 .6Z"/></g>',
  swap: '<path d="M8 4v15m0 0-3.500-3.500M8 19l3.500-3.500M16 20V5m0 0-3.500 3.500M16 5l3.500 3.500"/>', sound: '<path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM15.500 9a4 4 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11"/>', mute: '<path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM16 9.500l5 5M21 9.500l-5 5"/>',
  full: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>', grid: '<rect x="4" y="4" width="6.500" height="6.500" rx="1.500"/><rect x="13.500" y="4" width="6.500" height="6.500" rx="1.500"/><rect x="4" y="13.500" width="6.500" height="6.500" rx="1.500"/><rect x="13.500" y="13.500" width="6.500" height="6.500" rx="1.500"/>',
  image: '<rect x="3.500" y="5" width="17" height="14" rx="2.500"/><circle cx="9" cy="10" r="1.500"/><path d="m4 17 5-4.500 3.500 3 3-2.500 5 4"/>', camera: '<path d="M4 8.500h3.500L9 6h6l1.500 2.500H20V19H4z"/><circle cx="12" cy="13.300" r="3.200"/>',
  trash: '<path d="M4.500 7h15M9.500 7V4.500h5V7M6.500 7l1 13h9l1-13M10.500 11v5.500M13.500 11v5.500"/>', pen: '<path d="M4 20l1-4L16 5l3 3L8 19zM14 7l3 3"/>', restart: '<path d="M5 5v5h5M5.500 10a7.500 7.500 0 1 1-1 4.500"/>', mark: '<path d="M7 4h10v16l-5-4-5 4z"/>', chart: '<path d="M4 20h16M7 16v-4M12 16V6M17 16v-7"/>',
  wave: '<path d="M3 9c3-4 6-4 9 0s6 4 9 0M3 15.500c3-4 6-4 9 0s6 4 9 0"/>', info: '<circle cx="12" cy="12" r="8.500"/><path d="M12 11v5M12 8v.1"/>', link: '<path d="M10 14a4 4 0 0 0 6 .5l3-3a4 4 0 0 0-5.700-5.700l-1 1M14 10a4 4 0 0 0-6-.5l-3 3a4 4 0 0 0 5.700 5.700l1-1"/>', file: '<path d="M6 3.500h8l4.500 4.500v12.500H6zM13.500 3.500V8.500h5"/>',
  layout: '<rect x="4" y="4" width="16" height="16" rx="2.500"/><path d="M4 12h16"/>', ds: '<rect x="6" y="3" width="12" height="8.500" rx="1.600"/><rect x="6" y="12.500" width="12" height="8.500" rx="1.600"/>', wind: '<path d="M3 9h11a2.500 2.500 0 1 0-2.500-2.500M3 13h15a2.500 2.500 0 1 1-2.500 2.500M3 17h7"/>', menu: '<path d="M5 8h14M5 12h14M5 16h14"/>', clock: '<circle cx="12" cy="12" r="8.500"/><path d="M12 7v5l3.500 2"/>',
};
const ic = (n, s = 24, w = 1.8) => { const e = document.createElement('i'); e.className = 'ic'; e.setAttribute('aria-hidden', 'true'); e.innerHTML = `<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round">${ICONS[n] || ''}</svg>`; return e; };
const LOGO = '<svg viewBox="0 0 160 160" aria-hidden="true"><path fill="currentColor" d="M42 23H108C138 23 157.6 43 157.6 71C157.6 108 126 137 84 137H38.5L64.5 53.3H91L72.8 110.4H90C113 110.4 131 93 131 71C131 55 121 45.9 106 45.9H35ZM30.3 57H53L28.7 137H4.2Z"/></svg>';
// Dates et durees
const day0 = t => new Date(t).setHours(0, 0, 0, 0), dayKey = (t = Date.now()) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
function when(t, short) {
  if (!t) return ''; const d = new Date(t), n = Math.round((day0(Date.now()) - day0(t)) / 864e5), hm = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  if (n === 0) return short ? hm : `aujourd’hui à ${hm}`; if (n === 1) return short ? 'hier' : `hier à ${hm}`;
  const s = d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) }); return short ? s : `le ${s} à ${hm}`;
}
function ago(t) { const s = (Date.now() - t) / 1000; return s < 60 ? 'à l’instant' : s < 3600 ? `il y a ${Math.floor(s / 60)} min` : when(t); }
const dur = s => (s < 60 ? (s > 0 ? '< 1 min' : '0 min') : s < 3600 ? `${Math.floor(s / 60)} min` : `${Math.floor(s / 3600)} h ${String(Math.floor(s % 3600 / 60)).padStart(2, '0')}`);
const octets = n => (n >= 1e9 ? `${(n / 1e9).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Go` : n >= 1e6 ? `${Math.round(n / 1e6)} Mo` : `${Math.max(1, Math.round(n / 1e3))} Ko`);
const fold = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const b64 = b => { let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode.apply(null, b.subarray(i, i + 32768)); return btoa(s); };
const unb64 = s => { const t = atob(s.replace(/\s+/g, '')), b = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) b[i] = t.charCodeAt(i); return b; };
// Ressources integrees au fichier (compressees)
const asset = id => unb64(document.getElementById('a-' + id).textContent);
const assetUrl = (id, type) => (assetUrl[id] ||= URL.createObjectURL(new Blob([asset(id)], { type })));
const wasmOf = id => (wasmOf[id] ||= gunzip(asset(id)).then(b => WebAssembly.compile(b)));
const workerOf = id => new Worker(assetUrl[`w-${id}`] ||= URL.createObjectURL(new Blob([document.getElementById('w-db').textContent, '\n', document.getElementById('w-' + id).textContent], { type: 'text/javascript' })));
// Messages courts
let toastT; function toast(msg, o = {}) {
  const t = $('#toast'); clearTimeout(toastT); t.replaceChildren(h('span', null, msg), o.act ? h('button', { onclick: () => { t.classList.remove('on'); o.act[1](); } }, o.act[0]) : ''); t.classList.add('on'); toastT = setTimeout(() => t.classList.remove('on'), o.ms || (o.act ? 9000 : 3200));
}
// Feuilles et fenetres : une pile, fermeture par Echap, retour manette, glissement vers le bas
const Sheets = {
  st: [], top() { return this.st[this.st.length - 1] || null; },
  open(o) {
    const prev = document.activeElement, box = h('div.sheet' + (o.cls ? '.' + o.cls.split(' ').join('.') : ''), { role: 'dialog', 'aria-modal': 'true', 'aria-label': o.title || 'Panneau' });
    const el = h('div.veil', { onpointerdown: e => { if (e.target === el && !o.sticky) { e.preventDefault(); this.close(s); } } }, box), s = { el, box, o, prev };
    if (o.title != null) { s.head = h('header', null, h('div.grab'), o.head || h('div.tt', null, h('h2', null, o.title), o.sub ? h('p', null, o.sub) : null), h('button.round.close', { 'aria-label': 'Fermer', onclick: () => this.close(s) }, ic('x', 20))); box.append(s.head); this.drag(s); }
    s.body = h('div.body'); box.append(s.body); if (o.body) s.body.append(...[o.body].flat(9).filter(Boolean));
    $('#sheets').append(el); this.st.push(s); document.body.classList.add('modal'); requestAnimationFrame(() => el.classList.add('on'));
    const f = o.focus ? $(o.focus, box) : $('.body button:not(:disabled), .body select, .body input[type=range]', box) || $('.close', box); if (f && (Nav.pad || !coarse())) f.focus({ preventScroll: true }); return s;
  },
  close(s = this.top()) {
    if (!s || s.gone) return; s.gone = true; this.st = this.st.filter(x => x !== s); s.el.classList.remove('on'); setTimeout(() => s.el.remove(), 230);
    if (!this.st.length) document.body.classList.remove('modal'); if (s.o.onclose) s.o.onclose(); if (s.prev && s.prev.isConnected && !coarse()) s.prev.focus({ preventScroll: true });
  },
  closeAll() { while (this.st.length) this.close(); },
  drag(s) { let y0 = null, dy = 0; s.head.addEventListener('pointerdown', e => { if (e.target.closest('button') || innerWidth > 700) return; y0 = e.clientY; dy = 0; s.head.setPointerCapture(e.pointerId); }); s.head.addEventListener('pointermove', e => { if (y0 == null) return; dy = Math.max(0, e.clientY - y0); s.box.style.transform = `translateY(${dy}px)`; s.box.style.transition = 'none'; }); const end = () => { if (y0 == null) return; y0 = null; s.box.style.transition = ''; s.box.style.transform = ''; if (dy > 90) this.close(s); }; s.head.addEventListener('pointerup', end); s.head.addEventListener('pointercancel', end); },
};
const ask = (title, text, yes, o = {}) => new Promise(ok => {
  let r = false; const s = Sheets.open({ cls: 'ask', title, body: [h('p.note', null, text), h('div.acts', null, h('button.btn' + (o.danger ? '.danger' : '.main'), { onclick: () => { r = true; Sheets.close(s); } }, yes), o.alt ? h('button.btn', { onclick: () => { r = 'alt'; Sheets.close(s); } }, o.alt) : null, h('button.btn', { onclick: () => Sheets.close(s) }, o.no || 'Annuler'))], onclose: () => ok(r) });
});
const item = (icon, label, fn, o = {}) => h('button.item' + (o.danger ? '.danger' : ''), { onclick: fn, disabled: !!o.off }, ic(icon, 22), h('span', null, label, o.sub ? h('small', null, o.sub) : null), o.val != null ? h('b', null, o.val) : null, o.go ? ic('next', 18) : null);
const row = (label, ctl, sub) => h('div.row', null, h('span', null, label, sub ? h('small', null, sub) : null), ctl);
const toggle = (v, fn, name) => { const b = h('button.tog', { role: 'switch', 'aria-checked': String(!!v), 'aria-label': name, onclick: () => { v = !v; b.setAttribute('aria-checked', String(v)); fn(v); } }, h('i')); return b; };
const seg = (opts, v, fn) => { const e = h('div.seg', { role: 'radiogroup' }); for (const [k, l] of opts) e.append(h('button', { role: 'radio', 'aria-checked': String(k === v), onclick: ev => { $$('button', e).forEach(b => b.setAttribute('aria-checked', 'false')); ev.currentTarget.setAttribute('aria-checked', 'true'); fn(k); } }, l)); return e; };
async function give(name, blob) { // Partage iOS ou telechargement
  const f = new File([blob], name, { type: blob.type || 'application/octet-stream' });
  if (isIOS && navigator.canShare && navigator.canShare({ files: [f] })) { try { await navigator.share({ files: [f] }); return true; } catch (e) { if (e.name === 'AbortError') return false; } }
  const a = h('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); return true;
}
const pick = (o = {}) => new Promise(ok => { const i = h('input', { type: 'file', multiple: !!o.many, style: { display: 'none' } }); if (o.accept && !(isIOS && !o.force)) i.accept = o.accept; i.onchange = () => { ok([...i.files]); i.remove(); }; i.oncancel = () => { ok([]); i.remove(); }; document.body.append(i); i.click(); });
