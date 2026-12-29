// Points de reprise : compression et vignette, sans ralentir le jeu.
let line = Promise.resolve(); // dans l'ordre d'arrivee
async function shot({ key, b, w, h }) {
  try { // 192 px de large, comme shotUrl() dans la page
    const c = new OffscreenCanvas(w, h), t = new OffscreenCanvas(192, 288); c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(b), w, h), 0, 0);
    const x = t.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, 192, 288);
    await DB.put('shots', key, new FileReaderSync().readAsDataURL(await t.convertToBlob({ type: 'image/jpeg', quality: .8 }))); postMessage({ shot: 1, key });
  } catch { postMessage({ shot: 1, key, raw: { key, b, w, h } }, b.byteLength ? [b] : []); } // navigateur sans OffscreenCanvas : la page s'en charge
}
async function pack({ key, raw, rec }) {
  try { const gz = await gzip(new Uint8Array(raw)); await DB.putNewer('states', key, { gz, ...rec }); postMessage({ ok: true, key, at: rec.at, size: gz.length }); }
  catch (x) { postMessage({ ok: false, key, msg: String(x && x.name || x) }); }
}
onmessage = e => { line = line.then(() => (e.data.shot ? shot(e.data) : pack(e.data))); };
