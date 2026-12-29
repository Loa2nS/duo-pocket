// Fond anime dans le moteur de Safari
const say = t => fetch('/', { method: 'POST', body: t }), W = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  try {
    while (typeof Lib === 'undefined' || !Lib.games?.size || document.getElementById('boot')) await W(200);
    const st = () => { const v = document.querySelector('#bg video'), c = document.querySelector('#bg').classList; return JSON.stringify({ k: Wall.kind, p: v.paused, t: +v.currentTime.toFixed(2), w: v.videoWidth, rs: v.readyState, cl: [...c].join(' '), f: Wall.fail, err: v.error && v.error.message }); };
    for (let i = 0; i < 8; i++) { await W(500); if (i % 3 === 1) await say('soie ' + st()); }
    S.color = 'ocean'; Theme.tint(Lib.sel()); await W(1500); await say('ocean ' + st() + ' gl=' + !!Wall.gl);
    const c = document.querySelector('#bg canvas'), o = document.createElement('canvas'); o.width = o.height = 40; const x = o.getContext('2d'); Wall.paint(++Wall.turn); x.drawImage(c, 0, 0, 40, 40); const d = x.getImageData(0, 0, 40, 40).data; let r = 0, b = 0; for (let i = 0; i < d.length; i += 4) { r += d[i]; b += d[i + 2]; } await say('teinte rouge ' + (r / 1600).toFixed(1) + ' bleu ' + (b / 1600).toFixed(1));
    S.color = 'argent'; Theme.tint(Lib.sel()); await W(1500); await say('blanc ' + st());
    Game.start(Lib.games.get('starfall')); while (!Game.on) await W(100); await W(800); await say('partie ' + st()); await Game.leave(); await W(2500); await say('retour ' + st());
    const v = document.querySelector('#bg video'); let last = v.currentTime, tours = 0, bloc = 0, n = performance.now(); const t0 = n; while (performance.now() - t0 < 22000) { await W(40); if (v.currentTime < last - 1) tours++; if (v.currentTime === last) bloc = Math.max(bloc, performance.now() - n); else { n = performance.now(); last = v.currentTime; } } await say('boucles ' + tours + ', plus long arret ' + bloc.toFixed(0) + ' ms');
    await say('FIN');
  } catch (e) { await say('FIN erreur ' + e.message + ' ' + (e.stack || '').slice(0, 300)); }
})();
