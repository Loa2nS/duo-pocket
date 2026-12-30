// ---------------------------------------------------------------- Demarrage
function sizeApp() { // En app installee, iOS annonce parfois une hauteur amputee de la barre d'etat : on reprend celle de l'ecran.
  let H = innerHeight; if (isIOS && standalone) { const p = innerHeight >= innerWidth, s = p ? Math.max(screen.width, screen.height) : Math.min(screen.width, screen.height); if (s - H > 0 && s - H < 110) H = s; } document.documentElement.style.setProperty('--H', H + 'px'); if (scrollY) scrollTo(0, 0); layout();
}
async function boot() {
  if (bureau) Bureau.init();
  S = { ...DEF, ...(await DB.get('kv', 'settings') || {}) }; if (!WAVES.some(w => w[0] === S.wave)) S.wave = DEF.wave; if (!COLORS.some(c => c[0] === S.color)) S.color = DEF.color; $('.brand').innerHTML = LOGO + 'Duo Pocket'; await Dev.init(); Screen.init(); stageEvents(); keyEvents(); await Lib.init(); await document.fonts?.ready; await Theme.apply(); Band.init(); sizeApp(); Lib.refresh(); $('#boot')?.remove();
  let rz = 0; addEventListener('resize', () => { sizeApp(); if (document.body.classList.contains('tv')) tvScale(true); Wall.place(); Band.refresh(); clearTimeout(rz); rz = setTimeout(() => Wall.sync(), 250); }); screen.orientation?.addEventListener?.('change', () => setTimeout(sizeApp, 120)); visualViewport?.addEventListener('resize', () => { if (!/INPUT|TEXTAREA/.test(document.activeElement?.tagName || '')) sizeApp(); }); document.addEventListener('fullscreenchange', () => { setTimeout(sizeApp, 60); if (!document.fullscreenElement && document.body.classList.contains('tv') && !Game.on) Lib.tv(false); });
  $('#lib').addEventListener('scroll', () => { const top = $('#lib').scrollTop, colle = Band.on ? top >= Band.S2 - 1 : $('.bar').getBoundingClientRect().top <= 1; Band.draw(top); $('.bar').classList.toggle('stuck', colle); const o = clamp(1 - top / 380, 0, 1); $('#bg').style.opacity = o; if (Wall.top !== o > .02) { Wall.top = o > .02; Wall.sync(); } }, { passive: true });
  document.addEventListener('visibilitychange', () => { Wall.sync(); if (document.hidden) { if (Game.on && !Game.paused) Game.menu(); Sync.push(); } else { Sync.beat(); if (Sound.ctx && Game.on) Sound.ctx.resume().catch(() => { }); } }); addEventListener('pagehide', () => { if (Game.on && !Game.paused) { Game.run(false); Game.w.postMessage({ t: 'state', key: Game.g.id + '|auto' }); } });
  addEventListener('popstate', () => { if (Game.on) { history.pushState({ jeu: 1 }, ''); if (Sheets.top()) Sheets.close(); else Game.menu(); } }); addEventListener('online', () => { Sync.push(); Wall.sync(); }); for (const t of ['gesturestart', 'gesturechange']) document.addEventListener(t, e => e.preventDefault());
  const drop = $('#drop'); let dn = 0; addEventListener('dragenter', e => { if (!Game.on && [...(e.dataTransfer?.types || [])].includes('Files')) { dn++; drop.hidden = false; } }); addEventListener('dragleave', () => { if (--dn <= 0) { dn = 0; drop.hidden = true; } }); addEventListener('dragover', e => e.preventDefault()); addEventListener('drop', e => { e.preventDefault(); dn = 0; drop.hidden = true; if (!Game.on && e.dataTransfer.files.length) Lib.import([...e.dataTransfer.files]); });
  const idle = () => { if (!Game.on) Pads.poll(); requestAnimationFrame(idle); }; addEventListener('gamepadconnected', () => Pads.update()); addEventListener('gamepaddisconnected', () => Pads.update()); requestAnimationFrame(idle); Pads.auto();
  if (S.tv && innerWidth >= 760) { document.body.classList.add('tv'); tvScale(true); Lib.icons(); }
  await Pwa.init(); await Sync.init(); Lib.icons(); tidy(); if (bureau) bureau.dire('pret');
  if (DB.mem) $('.top').after(h('div.notice', null, ic('file', 24), h('div', null, h('b', null, 'Aperçu'), 'Le stockage est bloqué ici. Tu peux essayer la démo, mais rien n’est gardé et l’import est désactivé. Ouvre l’app dans ton navigateur pour jouer à tes jeux.')));
  else if (isIOS && !standalone && !isLocal && !seen()) { const n = h('div.notice', null, ic('phoneadd', 24), h('div', null, h('b', null, 'Installe d’abord l’app'), 'Touche Partager, puis « Sur l’écran d’accueil ». Importe ensuite tes jeux depuis l’app installée.'), h('button.c', { 'aria-label': 'Masquer', onclick: () => { try { sessionStorage.setItem('inst', '1'); } catch { } n.remove(); Band.refresh(); } }, ic('x', 18))); $('.top').after(n); }
  Band.refresh();
}
const seen = () => { try { return !!sessionStorage.getItem('inst'); } catch { return false; } };
async function tidy() { // fichiers d'un import interrompu
  try { const keep = new Set([...Lib.games.values()].map(g => g.file).filter(Boolean)), d = await romDir(); if (!d.keys) return; for await (const n of d.keys()) if (!keep.has(n) && !Lib.importing) await d.removeEntry(n).catch(() => { }); } catch { }
}
boot();
