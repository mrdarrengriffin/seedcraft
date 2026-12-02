// node tools/cracker-test.mjs <seed> [--mode chunk|middle] [--sets a,b,c] [--n 6] [--middles]
// The seed cracker (src/lib/cracker/core.ts) end to end in Node: takes structure starts near the origin from the exact
// locator (demo/vanilla/structures/locate.js), feeds them in as a player would enter them (the start chunk, or the block in
// the middle of the structure), runs the low-bit sieve and the search single-threaded, and checks that the seed's lower 48 bits
// come back and that the seed is among the special 64-bit candidates (or needs biomes).
//   --middles  instead: measure each structure type's middle relative to its start chunk's corner (core.ts TYPES.middle)
// Game data: TOOLS_DIR/vanilla/data (as the vtest tools). Light: a few seconds, one thread.
import fs from 'node:fs'; import zlib from 'node:zlib';
import { createGenerator } from '../demo/vanilla/terrain.js';
import { createBiomeSource } from '../demo/vanilla/biomes.js';
import { createStructureGenerator } from '../demo/vanilla/structures/index.js';
import { createLocator } from '../demo/vanilla/structures/locate.js';
import { parseNBT } from '../demo/nbt.js';
import { fileLoader } from './vtest/loader.mjs';
import { toolsUrl } from './vtest/tools-dir.mjs';
import * as C from '../src/lib/cracker/core.ts';

const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const seed = BigInt(args[0] ?? '20261130'), mode = opt('mode', 'middle'), N = +opt('n', 6);
const dataRoot = toolsUrl('vanilla/data/'), loader = fileLoader(dataRoot);
const templates = id => { const [ns, p] = id.split(':'); return parseNBT(zlib.gunzipSync(fs.readFileSync(new URL(`${ns}/structure/${p}.nbt`, dataRoot)))); };
const generator = createGenerator(seed, loader), bs = createBiomeSource(generator);
const sg = createStructureGenerator({ seed, loader, generator, biomeSource: bs, templates });
const L = createLocator(sg);

const placements = {};
for (const t of C.TYPES) { const p = C.placementOf(t.set, loader.json(`minecraft/worldgen/structure_set/${t.set.slice(10)}.json`)); if (p) placements[t.set] = p; }
placements['minecraft:villages'] ??= C.placementOf('minecraft:villages', loader.json('minecraft/worldgen/structure_set/villages.json'));

// a start's middle as the help describes it: the start piece (villages, outposts), else the whole structure's box
const START_PIECE = new Set(['village', 'pillager_outpost']);
const middleOf = (type, st) => {
  const d = L.detail(st), b = START_PIECE.has(type) ? d.boxes[0] : d.bb;
  return [(b[0] + b[3]) >> 1, (b[2] + b[5]) >> 1];
};

if (args.includes('--middles')) {
  for (const t of C.TYPES) {
    const r = [Infinity, -Infinity, Infinity, -Infinity]; let n = 0;
    for (const st of L.cells(t.set, -6, -6, 12)) {
      if (!L.detail(st)) continue;
      const [mx, mz] = middleOf(t.key, st), dx = mx - st.cx * 16, dz = mz - st.cz * 16; n++;
      r[0] = Math.min(r[0], dx); r[1] = Math.max(r[1], dx); r[2] = Math.min(r[2], dz); r[3] = Math.max(r[3], dz);
    }
    console.log(t.key.padEnd(18), n, 'x', r[0], '..', r[1], ' z', r[2], '..', r[3], ' table', t.middle.join(','));
  }
  process.exit(0);
}

// observations: the starts nearest the origin, a few types, round robin
const want = (opt('sets', 'desert_pyramid,jungle_temple,swamp_hut,igloo,pillager_outpost,shipwreck,ocean_monument,village,ruined_portal')).split(',');
const pools = want.map(k => ({ k, starts: L.cells(C.typeByKey(k).set, -3, -3, 6).sort((a, b) => Math.hypot(a.cx, a.cz) - Math.hypot(b.cx, b.cz)) }));
const obs = [];
for (let i = 0; obs.length < N && i < 50; i++) for (const p of pools) {
  const st = p.starts[i];
  if (!st || obs.length >= N) continue;
  if (mode === 'chunk') obs.push({ type: p.k, mode: 'chunk', x: st.cx, z: st.cz });
  else { const [x, z] = middleOf(p.k, st); obs.push({ type: p.k, mode: 'middle', x, z }); }
}
console.log('observations:', obs.map(o => `${o.type} ${o.x},${o.z}`).join(' | '));

const t0 = performance.now();
const P = C.buildProblem(obs, placements);
if (P.errors.length) console.log('errors:', P.errors);
console.log(`information ${P.bits.toFixed(1)} bits (48 needed): about ${Math.max(1, 2 ** (48 - P.bits)).toPrecision(3)} structure seeds expected`);
const sv = C.lowSieve(P.constraints);
console.log('sieve:', sv.levels.map(l => `${l.bits} bits: ${l.count}`).join(', '));
const plan = C.makePlan(P, sv), est = C.workEstimate(plan);
console.log(`plan: B=${plan.B}, ${plan.low.length} low × ${plan.mCount} middles, anchor ${plan.anchor ? `${P.constraints.filter(c => c.usable)[plan.anchor.j].label} q=${plan.anchor.q}` : 'none'}, ~${est.tops.toExponential(2)} tops`);
if (est.tops > 2e10) { console.log('too much work for this test'); process.exit(1); }
const hits = []; let looked = 0;
for (const low of plan.low) looked += C.searchRange(plan, low, 0, plan.mCount, w => hits.push(BigInt(w)));
const ms = performance.now() - t0, s48 = BigInt.asUintN(48, seed);
console.log(`search: ${hits.length} structure seed(s) [${hits.join(', ')}] in ${(ms / 1000).toFixed(2)} s, ${looked} tops looked at`);
const ok = hits.includes(s48);
const specials = hits.flatMap(h => C.specialSeeds(h));
const special = specials.find(s => s.seed === seed);
console.log(ok ? `OK: structure seed ${s48} found` : `FAIL: structure seed ${s48} not found`, '|', special ? `seed ${seed} is a special candidate (${special.why})` : `seed ${seed} needs biomes (${specials.length} special candidates tried)`);
process.exitCode = ok ? 0 : 1;
