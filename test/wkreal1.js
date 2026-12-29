const out = t => fetch('/__log', { method: 'POST', body: String(t) }), sl = t => new Promise(r => setTimeout(r, t));
addEventListener('error', e => out('ERREUR ' + e.message)); addEventListener('unhandledrejection', e => out('REJET ' + (e.reason && e.reason.stack || e.reason)));
(async () => {
  try {
    while (!Lib.games || !Lib.games.size) await sl(200); await sl(600);
    const f = async n => new File([await (await fetch('/__f/' + n)).arrayBuffer()], n.split('/').pop());
    await out('stockage ' + JSON.stringify({ opfs: !!navigator.storage?.getDirectory, est: await navigator.storage?.estimate?.() }) + ' ; deja ' + Lib.here().length);
    if (Lib.here().length < 3) { await Lib.import([await f('DuoTest.nds'), await f('Blimp.nds'), await f('roms/03.nds')]); Sheets.closeAll(); }
    await out('jeux ' + [...Lib.games.values()].map(g => g.title + ' → ' + (g.file ? 'fichier prive' : g.demo ? 'demo' : 'base')).join(' ; '));
    const g = [...Lib.games.values()].find(g => g.title.startsWith('Cartouche'));
    Game.start(g, 'cart'); await sl(7000); await out('jeu ' + JSON.stringify([Game.on, Game.stats, Sound.ctx?.state]));
    In.press('keyb', K.a); await sl(200); In.press('keyb', 0); await sl(1500); const s = await DB.get('saves', g.id); await out('sauvegarde ' + JSON.stringify(s && [s.bytes.length, s.hash]));
    Game.menu(); await sl(2500); await out('points ' + JSON.stringify(await DB.keys('states')).length + ' ' + (await DB.keys('shots')).length); Sheets.closeAll(); await sl(300); await Game.leave(); await sl(800);
    Game.start(g, 'resume'); await sl(5000); await out('reprise ' + JSON.stringify([Game.on, Game.resumed, Game.stats])); await Game.leave(); await sl(500);
    const d = await romDir(), l = []; for await (const n of d.keys()) l.push(n); await out('fichiers prives ' + l.length);
  } catch (e) { await out('EXC ' + (e && e.stack || e)); }
  await out('FIN');
})();
