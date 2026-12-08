// node golden-full.mjs <reference vanilla dir> [seed] [x0,z0,x1,z1 ...] — the full pipeline (features + structures, decorate.js
// shared mode, chunks decorated in the same order) of a frozen copy of demo/vanilla against this one: every block of every
// chunk in the rectangles, by state name. golden-test.mjs covers the terrain stage; this covers what the 3D view shows.
import fs from 'node:fs'; import zlib from 'node:zlib'; import { pathToFileURL } from 'node:url';
import { parseNBT } from '../../demo/nbt.js';
import { fileLoader } from './loader.mjs';
import { toolsUrl } from './tools-dir.mjs';
const [ref, seed = '20261130', ...rectArgs] = process.argv.slice(2);
const rects = (rectArgs.length ? rectArgs : ['6,-2,12,4', '-40,25,-35,30']).map(r => r.split(',').map(Number));
async function pipeline(dir) {
  const imp = f => import(pathToFileURL(dir + '/' + f));
  const [{ createChunkGenerator }, { createDecorator }, { createStructureGenerator }, { createPlacer }, { STATES }] =
    await Promise.all([imp('chunkgen.js'), imp('decorate.js'), imp('structures/index.js'), imp('structures/place.js'), imp('surface.js')]);
  const loader = fileLoader(), cg = createChunkGenerator(seed, loader);
  const templates = id => { const [ns, p] = id.split(':'); const u = toolsUrl(`vanilla/data/${ns}/structure/${p}.nbt`); return fs.existsSync(u) ? parseNBT(zlib.gunzipSync(fs.readFileSync(u))) : null; };
  const sg = createStructureGenerator({ seed: BigInt(seed), loader, generator: cg.gen, biomeSource: cg.biomes, templates });
  const deco = createDecorator(cg, loader, { mode: 'shared' });
  deco.setStructures({ sg, placer: createPlacer(sg, deco.B) });
  return { deco, STATES };
}
const A = await pipeline(refDir()), B = await pipeline(new URL('../../demo/vanilla', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
function refDir() { return ref; }
let chunks = 0, same = 0, blocks = 0, diff = 0; const ta = [0], tb = [0];
for (const [x0, z0, x1, z1] of rects) for (let cx = x0; cx <= x1; cx++) for (let cz = z0; cz <= z1; cz++) {
  let t = performance.now(); const a = A.deco.decorateChunk(cx, cz).blocks; ta[0] += performance.now() - t;
  t = performance.now(); const b = B.deco.decorateChunk(cx, cz).blocks; tb[0] += performance.now() - t;
  let d = 0; for (let i = 0; i < a.length; i++) if (A.STATES.names[a[i]] !== B.STATES.names[b[i]]) d++;
  chunks++; blocks += a.length; diff += d; if (!d) same++; else if (diff - d < 1) console.log('MISMATCH', cx, cz, d, 'blocks');
}
console.log(`golden-full seed ${seed}: ${same}/${chunks} chunks identical, ${blocks - diff}/${blocks} blocks; decorated chunks ${(ta[0] / chunks).toFixed(0)} → ${(tb[0] / chunks).toFixed(0)} ms each (old → new, one process)`);
process.exitCode = diff ? 1 : 0;
