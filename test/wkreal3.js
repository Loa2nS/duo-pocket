const out = t => fetch('/__log', { method: 'POST', body: String(t) }), sl = t => new Promise(r => setTimeout(r, t));
(async () => {
  try {
    while (!Lib.games || !Lib.games.size) await sl(200); await sl(600);
    const f = async n => new File([await (await fetch('/__f/' + n)).arrayBuffer()], n.split('/').pop());
    if (Lib.here().length < 2) { await Lib.import([await f('DuoTest.nds')]); await sl(500); Sheets.closeAll(); }
    const g = [...Lib.games.values()].find(g => g.title.startsWith('Cartouche'));
    Game.start(g, 'cart'); await sl(6000); const u0 = Game.stats.under, l = []; for (let i = 0; i < 8; i++) { await sl(1000); l.push(Game.stats.fps); }
    await out(`Safari (WebKitGTK), son ${Sound.ctx.state} : ${(l.reduce((a, b) => a + b) / l.length).toFixed(1)} images/s, ${Game.stats.under - u0} coupure(s) en 8 s, ecran ${Game.hz.toFixed(0)} Hz, ${Game.stats.ms.toFixed(1)} ms par image`);
  } catch (e) { await out('EXC ' + (e && e.stack || e)); }
  await out('FIN');
})();
