// node finder-test.mjs [seed] [cx0,cz0,cx1,cz1]
// The finder's starts (demo/vanilla/structures/locate.js: generation point + biome check, no piece assembly) against the
// game's structure starts for every overworld structure set in a chunk range (probe/runs.sh starts …, the same reference
// files structure-test.mjs uses: ref/starts-<seed>_<range>.txt). Also prints timings for the map's and finder's jobs.
// VANILLA_DATA=<dir with minecraft/…> points at the extracted game data (default: ../vanilla/data/).
import fs from 'node:fs'; import zlib from 'node:zlib'; import { execFileSync } from 'node:child_process';
import { createGenerator } from '../../demo/vanilla/terrain.js';
import { createBiomeSource } from '../../demo/vanilla/biomes.js';
import { createStructureGenerator, OVERWORLD_SETS } from '../../demo/vanilla/structures/index.js';
import { createLocator } from '../../demo/vanilla/structures/locate.js';
import { parseNBT } from '../../demo/nbt.js';
import { fileLoader } from './loader.mjs';
import { refUrl, toolsUrl } from './tools-dir.mjs';

const seed = process.argv[2] ?? '20261130';
const [x0, z0, x1, z1] = (process.argv[3] ?? '-128,-128,127,127').split(',').map(Number);
const here = new URL('.', import.meta.url);
const dataRoot = process.env.VANILLA_DATA ? new URL('file:///' + process.env.VANILLA_DATA.replace(/\\/g, '/').replace(/\/?$/, '/')) : toolsUrl('vanilla/data/');
const refDir = process.env.REF_DIR ? new URL('file:///' + process.env.REF_DIR.replace(/\\/g, '/').replace(/\/?$/, '/')) : refUrl('');
const refFile = new URL(`starts-${seed}_${x0}_${z0}_${x1}_${z1}.txt`, refDir);
if (!fs.existsSync(refFile)) {
  console.log('running probe…');
  const out = execFileSync('sh', ['probe/runs.sh', 'starts', seed, x0, z0, x1, z1].map(String), { cwd: here, maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'ignore'] });
  fs.writeFileSync(refFile, out);
}
const ref = new Set();
for (const l of fs.readFileSync(refFile, 'utf8').split('\n')) { const [kind, x, z, id] = l.split(' '); if (kind === 'START') ref.add(`${x},${z},${id}`); }

const loader = fileLoader(dataRoot);
const templates = id => { const [ns, p] = id.split(':'); return parseNBT(zlib.gunzipSync(fs.readFileSync(new URL(`${ns}/structure/${p}.nbt`, dataRoot)))); };
const generator = createGenerator(BigInt(seed), loader);
const biomeSource = createBiomeSource(generator);
const sg = createStructureGenerator({ seed, loader, generator, biomeSource, templates });
const L = createLocator(sg);

const mine = new Set(), per = {};
const t0 = performance.now();
for (const setId of OVERWORLD_SETS) {
  const set = sg.sets.get(setId), p = set.placement, ts = performance.now();
  if (p.type === 'random_spread') {
    const g0x = Math.floor(x0 / p.spacing), g0z = Math.floor(z0 / p.spacing), g1x = Math.floor(x1 / p.spacing), g1z = Math.floor(z1 / p.spacing);
    const n = Math.max(g1x - g0x, g1z - g0z) + 1;
    for (const st of L.cells(setId, g0x, g0z, n)) if (st.cx >= x0 && st.cx <= x1 && st.cz >= z0 && st.cz <= z1) mine.add(`${st.cx},${st.cz},${st.id}`);
  } else {
    const rings = L.rings(setId);
    for (const r of rings) if (r.start && r.cx >= x0 && r.cx <= x1 && r.cz >= z0 && r.cz <= z1) mine.add(`${r.cx},${r.cz},${r.start.id}`);
    // every ring position against the game's (probe/runs.sh rings <seed>, ref/rings-<seed>.txt) when present
    const rf = new URL(`rings-${seed}.txt`, refDir);
    if (fs.existsSync(rf)) {
      const game = fs.readFileSync(rf, 'utf8').split('\n').filter(l => l.startsWith('RING')).map(l => l.trim().split(' ').slice(1).join(','));
      const same = game.filter((g, i) => g === `${rings[i]?.cx},${rings[i]?.cz}`).length;
      console.log(`${setId}: ${same} of ${game.length} ring positions match the game's, ${rings.filter(r => r.start).length} with a start`);
      if (same !== game.length) process.exitCode = 1;
    }
  }
  per[setId] = performance.now() - ts;
}
let ok = 0, miss = 0, extra = 0;
for (const k of ref) if (mine.has(k)) ok++; else { miss++; console.log('MISSING', k); }
for (const k of mine) if (!ref.has(k)) { extra++; console.log('EXTRA', k); }
console.log(`seed ${seed} chunks ${x0},${z0}..${x1},${z1}: ${ok} starts match, ${miss} missing, ${extra} extra (of ${ref.size} in the game) in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
console.log('ms per set:', Object.entries(per).map(([k, v]) => k.slice(10) + ' ' + v.toFixed(0)).join(', '));
if (miss || extra) process.exitCode = 1;
