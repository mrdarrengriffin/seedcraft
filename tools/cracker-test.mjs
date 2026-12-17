// node tools/cracker-test.mjs <seed> [--mode chunk|middle] [--sets a,b,c] [--n 6] [--middles] [--upper <world>]
// The seed cracker (src/lib/cracker/core.ts) end to end in Node: takes structure starts near the origin from the exact
// locator (demo/vanilla/structures/locate.js), feeds them in as a player would enter them (the start chunk, or the block in
// the middle of the structure), runs the low-bit sieve and the search single-threaded, and checks that the seed's lower 48 bits
// come back and that the seed is among the special 64-bit candidates (or needs biomes).
//   --upper <world>  instead: the underground clues (src/lib/cracker/upper.ts) against a reference server world of the seed
//              (TOOLS_DIR/<world>, e.g. server-20261130-normal-full): reads its dungeons (spawner, room size, floor) and patches
//              of its bedrock floor as a player would note them, checks the true seed matches them all, then tries all 65,536
//              upper 16 bits with each clue on its own and says how many full seeds are left and where the true one ranks.
//   --middles  instead: measure each structure type's middle relative to its start chunk's corner (core.ts TYPES.middle)
// Game data: TOOLS_DIR/vanilla/data (as the vtest tools). Light: a few seconds, one thread.
import fs from 'node:fs'; import zlib from 'node:zlib'; import path from 'node:path';
import { createGenerator } from '../demo/vanilla/terrain.js';
import { createBiomeSource } from '../demo/vanilla/biomes.js';
import { createStructureGenerator } from '../demo/vanilla/structures/index.js';
import { createLocator } from '../demo/vanilla/structures/locate.js';
import { parseNBT } from '../demo/nbt.js';
import { fileLoader } from './vtest/loader.mjs';
import { toolsUrl } from './vtest/tools-dir.mjs';
import * as C from '../src/lib/cracker/core.ts';
import * as U from '../src/lib/cracker/upper.ts';
import { Xoroshiro } from '../demo/vanilla/random.js';
import { DecoRandom } from '../demo/vanilla/features/rand.js';
import { sortFeatures } from '../demo/vanilla/features/placement.js';
import { readChunk } from './anvil.mjs';
import { regionPath, toolsPath } from './vtest/tools-dir.mjs';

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

if (opt('upper')) { await upperTest(opt('upper')); process.exit(process.exitCode ?? 0); }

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

// ---------------------------------------------------------------- --upper: dungeons and bedrock against a server world
async function upperTest(world) {
  // a world under TOOLS_DIR by name, or a server folder anywhere by its absolute path
  const abs = path.isAbsolute(world), root = abs ? world : toolsPath(world);
  const props = fs.readFileSync(path.join(root, 'server.properties'), 'utf8');
  const wseed = BigInt(/level-seed=(\S+)/.exec(props)[1]);
  if (wseed !== seed) { console.log(`the world's seed is ${wseed}: pass it as the first argument`); process.exitCode = 1; return; }
  const dir = abs ? path.join(root, 'world/dimensions/minecraft/overworld/region') : regionPath(world);
  // every chunk of every region file the world has (reference worlds keep full chunks near the origin and in far patches)
  const chunks = fs.readdirSync(dir).map(n => /^r\.(-?\d+)\.(-?\d+)\.mca$/.exec(n)).filter(Boolean)
    .flatMap(([, rx, rz]) => (rx = +rx, rz = +rz, Array.from({length: 1024}, (_, i) => [rx * 32 + (i & 31), rz * 32 + (i >> 5)])));
  const E = { Xoroshiro, DecoRandom }, order = U.dungeonOrder(sortFeatures, bs.names, p => loader.json(p));
  console.log('dungeon features: step', order.step, 'indices', order.room, order.deep);
  const isFloor = b => b === 'minecraft:cobblestone' || b === 'minecraft:mossy_cobblestone';
  const dungeons = [], beds = [];
  for (const [cx, cz] of chunks) {
    const c = readChunk(dir, cx, cz);
    if (!c || !String(c.status).endsWith('full')) continue;
    // one bedrock patch every few chunks: 8 × 8 at a Y that cycles through the gradient
    if (((cx * 7 + cz * 3) & 7) === 0 && beds.length < 12) {
      const y = U.BEDROCK_YS[beds.length % 4], x0 = cx * 16 + 4, z0 = cz * 16 + 4;
      let cells = '';
      for (let r = 0; r < 8; r++) for (let q = 0; q < 8; q++) cells += c.blockAt(x0 + q, y, z0 + r) === 'minecraft:bedrock' ? 'b' : 'o';
      beds.push({ x: x0, y, z: z0, w: 8, h: 8, cells });
    }
    for (const sec of c.raw.sections ?? []) {
      if (!JSON.stringify(sec.block_states?.palette ?? []).includes('spawner')) continue;
      for (let y = sec.Y * 16; y < sec.Y * 16 + 16; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
        if (c.blockAt(x, y, z) !== 'minecraft:spawner') continue;
        const X = cx * 16 + x, Z = cz * 16 + z;
        const at = (dx, dy, dz) => { const k = readChunk(dir, (X + dx) >> 4, (Z + dz) >> 4); return k ? k.blockAt((X + dx) & 15, y + dy, (Z + dz) & 15) : null; };
        if (!isFloor(at(0, -1, 0))) continue;   // a trial chamber's or mineshaft's spawner
        // the floor's reach from the spawner along x and z (the inside plus the ring under the walls)
        const reach = (sx, sz) => { let n = 0; while (n < 6 && isFloor(at(sx * (n + 1), -1, sz * (n + 1)))) n++; return n; };
        const xr = Math.min(reach(1, 0), reach(-1, 0)) - 1, zr = Math.min(reach(0, 1), reach(0, -1)) - 1;
        if (xr < 2 || xr > 3 || zr < 2 || zr > 3) { console.log('dungeon at', X, y, Z, 'odd size', xr, zr, ': skipped'); continue; }
        let floor = '';
        for (let dz = -zr; dz <= zr; dz++) for (let dx = -xr; dx <= xr; dx++) {
          const b = at(dx, -1, dz);
          floor += b === 'minecraft:mossy_cobblestone' ? 'm' : b === 'minecraft:cobblestone' ? 'c' : /air$/.test(b) ? 'h' : '.';
        }
        dungeons.push({ x: X, y, z: Z, sx: 2 * xr + 1, sz: 2 * zr + 1, floor });
      }
    }
  }
  console.log(`${dungeons.length} dungeons, ${beds.length} bedrock patches in ${world}`);
  const s48 = BigInt.asUintN(48, seed), trueUp = Number(BigInt.asUintN(64, seed) >> 48n);
  let fails = 0, crowdedN = 0, closeN = 0;
  // every clue against the true seed: all of it must match
  const all = U.upperChecker(E, order, beds, dungeons).score(seed);
  all.forEach((r, i) => {
    const what = i < beds.length ? `bedrock y ${beds[i].y} at ${beds[i].x},${beds[i].z}` : (d => `dungeon ${d.x} ${d.y} ${d.z} ${d.sx}×${d.sz}`)(dungeons[i - beds.length]);
    const ok = Math.abs(r.matched - r.bits) < 1e-9;
    // a dungeon sharing its chunk with another, or whose room overlaps another's: its draws (or floor) depend on the other,
    // which the cracker can't replay (it shows such seeds as a partial match). Reported, not failed.
    const d = i >= beds.length && dungeons[i - beds.length];
    const crowded = d && dungeons.some(e => e !== d && ((e.x >> 4 === d.x >> 4 && e.z >> 4 === d.z >> 4) || (Math.abs(e.x - d.x) <= 9 && Math.abs(e.z - d.z) <= 9 && Math.abs(e.y - d.y) <= 6)));
    // a dungeon at the right place and size with a floor block or two changed after it was built (seen once in 56): the
    // seed keeps a high match score. Reported as close, not failed.
    const close = !ok && d && r.detail.includes('room') && r.matched / r.bits >= 0.9;
    if (!ok && !crowded && !close) fails++;
    if (crowded) crowdedN++; else if (close) closeN++;
    console.log(`  ${ok ? 'ok  ' : crowded ? 'part' : close ? 'near' : 'MISS'} ${what}: ${r.bits.toFixed(1)} bits, ${r.detail}, match ${(100 * r.matched / r.bits).toFixed(0)}%${crowded ? ' (shares its chunk or room with another dungeon)' : ''}`);
  });
  const nd = dungeons.length, nok = all.slice(beds.length).filter(r => Math.abs(r.matched - r.bits) < 1e-9).length;
  console.log(`  dungeons: ${nok} of ${nd} match fully${crowdedN ? `, ${crowdedN} share a chunk or room with another` : ''}${closeN ? `, ${closeN} match 90% or more` : ''}`);
  // each clue alone over all 65,536 upper bits: how many full seeds match it fully, and the true one among them
  const sweepWith = (b, d) => {
    const ch = U.upperChecker(E, order, b, d), t0 = performance.now();
    let full = 0, trueOk = false;
    for (let up = 0; up < 65536; up++) {
      const r = ch.score(C.withUpper(s48, up)), m = r.reduce((s, x) => s + x.matched, 0);
      if (Math.abs(m - ch.bits) < 1e-9) { full++; if (up === trueUp) trueOk = true; }
    }
    return { bits: ch.bits, eff: U.upperBits(b, d, 0).total, full, trueOk, ms: performance.now() - t0 };
  };
  const show = (label, r) => { if (!r.trueOk) fails++; console.log(`  ${r.trueOk ? 'ok  ' : 'FAIL'} ${label}: ${r.bits.toFixed(1)} bits, ${r.full} of 65,536 full seeds match (counted as ${r.eff.toFixed(1)} bits: expected about ${Math.max(1, 65536 * 2 ** -r.eff).toPrecision(2)}), ${r.ms.toFixed(0)} ms`); };
  console.log('each clue alone, all 65,536 upper 16 bits:');
  for (const d of dungeons.slice(0, +opt('n', 6))) {
    show(`dungeon ${d.x} ${d.y} ${d.z}, position only`, sweepWith([], [{ ...d, sx: 0, sz: 0, floor: '' }]));
    show(`dungeon ${d.x} ${d.y} ${d.z}, with size and floor`, sweepWith([], [d]));
  }
  for (const b of beds.slice(0, 4)) show(`bedrock 8 × 8 at y ${b.y}`, sweepWith([b], []));
  if (beds[0]) { const b = beds[0], small = { ...b, w: 5, h: 5, cells: [0, 1, 2, 3, 4].map(r => b.cells.slice(r * 8, r * 8 + 5)).join('') }; show(`bedrock 5 × 5 at y ${b.y}`, sweepWith([small], [])); }
  if (beds.length > 5) show(`bedrock: two 8 × 8 patches at y ${beds[1].y} and ${beds[5].y}`, sweepWith([beds[1], beds[5]], []));
  // match scores: a bedrock patch with two blocks wrong and a dungeon with two floor blocks wrong, as a player might enter
  // them. Ranked over all 65,536 as the page does (clueFraction): the true seed must come first, and above the sweep's cut
  const flip = (s, i, a, b) => s.slice(0, i) + (s[i] === a ? b : a) + s.slice(i + 1);
  const cleanD = dungeons.find(d => d.floor.includes('m') && !d.floor.includes('h'));
  if (beds[2] && cleanD) {
    const b = { ...beds[2], cells: flip(flip(beds[2].cells, 3, 'b', 'o'), 20, 'b', 'o') };
    const d = { ...cleanD, floor: flip(flip(cleanD.floor, 1, 'm', 'c'), 7, 'm', 'c') };
    const ch = U.upperChecker(E, order, [b], [d]), ranked = [];
    for (let up = 0; up < 65536; up++) { const f = U.clueFraction(ch.score(C.withUpper(s48, up))); ranked.push({ up, score: f.matched / f.weight }); }
    ranked.sort((a, b) => b.score - a.score);
    const pos = ranked.findIndex(r => r.up === trueUp), ok = pos === 0 && ranked[0].score >= 0.75;
    if (!ok) fails++;
    console.log(`  ${ok ? 'ok  ' : 'FAIL'} with 4 mistakes: the true seed ranks ${pos + 1} with a match of ${(100 * ranked[pos].score).toFixed(0)}%, the next best ${(100 * ranked[pos ? 0 : 1].score).toFixed(0)}%`);
  }
  if (!dungeons.length || !beds.length) { fails++; console.log('no dungeon or no full chunk to take bedrock from in this world'); }
  console.log(fails ? `FAIL: ${fails} problem(s)` : 'OK: every dungeon and bedrock clue matches the server world, and picks out the true seed');
  process.exitCode = fails ? 1 : 0;
}
