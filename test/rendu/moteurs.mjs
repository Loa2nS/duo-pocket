// Rend une cartouche dans un moteur et ecrit l'ecran du haut en RGB : node moteurs.mjs <melon|duo|duo2> sortie.raw rom.nds [rom.nds ...]
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module'; import { pathToFileURL } from 'node:url';
const [, , quoi, dos, ...roms] = process.argv, N = +(process.env.IMAGES || 14), require = createRequire(import.meta.url), ICI = path.dirname(new URL(import.meta.url).pathname);
for (const f of roms) {
  const rom = fs.readFileSync(f), out = path.join(dos, path.basename(f, '.nds') + '.' + quoi); let px, w = 256, h = 192;
  if (quoi === 'melon') {
    const V = process.env.MELON, { createCore } = await import(pathToFileURL(V + '/core.js')); let last; const c = await createCore(fs.readFileSync(V + '/melon.wasm'), new Uint8Array(rom), null, v => { last = v; }, () => { }, () => { }); for (let i = 0; i < N + 6; i++) c.run(true);
    px = Buffer.alloc(w * h * 3); for (let i = 0; i < w * h; i++) { const v = last[i]; px[i * 3] = v >> 16; px[i * 3 + 1] = v >> 8; px[i * 3 + 2] = v; }
  } else {
    const hd = quoi === 'duo2' ? 2 : 1, F = require(path.resolve(process.env.DUO || ICI + '/../../engine/build/st', 'dsengine.js')), M = await F({ romRead(pos, ptr, len) { M.HEAPU8.set(rom.subarray(pos, pos + len), ptr); return len; }, print: () => { }, printErr: () => { } });
    M._dp_init(48000); M._dp_opt(0, 2); if (hd > 1) M._dp_opt(1, hd); if (!M._dp_load(rom.length)) throw new Error('chargement'); for (let i = 0; i < N; i++) M._dp_frame(1, 0, 0, 0, 0); w *= hd; h *= hd; const p = M._dp_video(); px = Buffer.alloc(w * h * 3); for (let i = 0; i < w * h; i++) { px[i * 3] = M.HEAPU8[p + i * 4]; px[i * 3 + 1] = M.HEAPU8[p + i * 4 + 1]; px[i * 3 + 2] = M.HEAPU8[p + i * 4 + 2]; }
  }
  fs.writeFileSync(out, px);
}
process.exit(0);
