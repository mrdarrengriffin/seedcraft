// node feature-diff.mjs [seed] [world] [rects…|@areas.txt] [--mode=shared|isolated] [--limit=N]
//   world: tools/server-<seed>-<world> (default nostruct: features on, structures off — made by refgen-features.mjs)
//   --dir=<folder>: another reference world folder under TOOLS_DIR instead (e.g. --dir=server-loot-20261130, the loot world)
// Compares decorate.js final chunks (block states incl. properties) with the region files. Besides the overall block match it
// reports the feature-relevant part: blocks where the reference differs from the no-features chunk ("feature blocks") and how
// many of those we reproduce, plus mismatches grouped by feature category of the involved block.
// --also=<world>,<world>: more server runs of the same area (refgen-features.mjs again, other names). A block where the runs
// disagree has no single answer (decoration order is thread-timing dependent in the game): it is set aside and counted, and
// "fixed blocks" scores us only on blocks every run agrees on. Every mismatch left there is the port's to fix.
import fs from 'node:fs'; import zlib from 'node:zlib';
import { createStructureGenerator } from '../../demo/vanilla/structures/index.js';
import { createPlacer } from '../../demo/vanilla/structures/place.js';
import { parseNBT } from '../../demo/nbt.js';
import { readChunk } from '../anvil.mjs';
import { createChunkGenerator } from '../../demo/vanilla/chunkgen.js';
import { createDecorator } from '../../demo/vanilla/decorate.js';
import { defaultState } from '../../demo/vanilla/block-defaults.js';
import { STATES } from '../../demo/vanilla/surface.js';
import { fileLoader } from './loader.mjs';
import { toolsUrl, regionPath } from './tools-dir.mjs';

const args = process.argv.slice(2), opts = Object.fromEntries(args.filter(a => a.startsWith('--')).map(a => { const [k, v = 'true'] = a.slice(2).split('='); return [k, v]; }));
const [seed = '20261130', world = 'nostruct', ...rectArgs] = args.filter(a => !a.startsWith('--'));
let rects = rectArgs.length ? rectArgs : ['-7,-7,6,6'];
if (rects[0]?.startsWith('@')) rects = fs.readFileSync(new URL(rects[0].slice(1), import.meta.url), 'utf8').trim().split(/\s+/);
rects = rects.map(r => r.split(',').map(Number));
const dir = regionPath(opts.dir ?? `server-${seed}${world === 'full' ? '' : '-' + world}`);
const alsoDirs = (opts.also ? String(opts.also).split(',') : []).map(w => regionPath(`server-${seed}-${w}`));
const loader = fileLoader();
const cg = createChunkGenerator(seed, loader);
// structure templates (fossils, desert wells use them as features); --structures also places structure pieces + beardifier
const templates = id => { const [ns, p] = id.split(':'); return parseNBT(zlib.gunzipSync(fs.readFileSync(toolsUrl(`vanilla/data/${ns}/structure/${p}.nbt`)))); };
const sg = createStructureGenerator({ seed, loader, generator: cg.gen, biomeSource: cg.biomes, templates });
const deco = createDecorator(cg, loader, { mode: opts.mode ?? 'shared', ...(opts.cache ? { cacheChunks: +opts.cache } : {}), ...(opts.hot ? { hot: +opts.hot } : {}), ...(opts.finals ? { finalsCache: +opts.finals } : {}) });
const placer = createPlacer(sg, deco.B);
if (opts.structures) deco.setStructures({ sg, placer }); else deco.setTemplatePlacer(placer);
// --stable: a second shared world decorated in another order (the rectangles requested backwards, neighbours z-major). A block
// whose result differs between our two orders depends on decoration order on our side too: with --also, the "stable" score
// counts only blocks every server run and both of our orders agree on (the server's order is its own: 1.20's chunk system
// orders decorations quite differently from 1.21's, so the plain fixed-blocks score mixes order effects into it)
let deco2 = null;
if (opts.stable) {
  const sg2 = createStructureGenerator({ seed, loader, generator: cg.gen, biomeSource: cg.biomes, templates });
  deco2 = createDecorator(cg, loader, { mode: 'shared', order: 'zx' });
  const placer2 = createPlacer(sg2, deco2.B);
  if (opts.structures) deco2.setStructures({ sg: sg2, placer: placer2 }); else deco2.setTemplatePlacer(placer2);
  for (const [x0, z0, x1, z1] of [...rects].reverse()) for (let cz = z1; cz >= z0; cz--) for (let cx = x1; cx >= x0; cx--) deco2.decorateChunk(cx, cz);
}
let stable = 0, stableOk = 0;
// --leafdist=off: leaves compared without their distance (before 1.20.3 a server can't freeze ticks, so its leaves update
// their distance after generation)
const L = opts.leafdist === 'off' ? s => s.replace(/distance=\d,/, '') : s => s;
const norm = new Map();
const refName = n => { let v = norm.get(n); if (v === undefined) norm.set(n, v = n.includes('[') ? n : defaultState(n)); return v; };

const CATS = [
  ['ore', /_ore$|^minecraft:(raw_.*_block|tuff|granite|diorite|andesite|gravel|dirt|infested_.*)$/],
  ['tree', /_log$|_wood$|_leaves$|beehive|bee_nest|cocoa|mangrove_roots|vine$|creaking_heart|pale_moss|leaf_litter|shelf_mushroom/],
  ['plant', /grass$|fern|flower|bush|tulip|poppy|dandelion|orchid|allium|bluet|daisy|cornflower|lily|rose|peony|lilac|sunflower|petals|mushroom|pumpkin|melon|sugar_cane|cactus|berry|wildflowers|eyeblossom|torchflower|dead_bush|dry_grass|azalea|moss/],
  ['water/ice/snow', /water|ice|snow|kelp|seagrass|sea_pickle|coral|bubble/],
  ['lava/magma', /lava|magma|obsidian/],
  ['disk', /^minecraft:(sand|clay|gravel|grass_block|mud)$/],
  ['cave', /dripstone|lichen|amethyst|calcite|basalt|cave_vines|dripleaf|hanging_roots|rooted_dirt|clay|sculk|sulfur|cinnabar|spore/],
  ['dungeon', /cobblestone|spawner|chest/],
  ['stone', /^minecraft:(stone|deepslate|air|cave_air)$/],
];
const cat = n => { const b = n.replace(/\[.*/, ''); for (const [c, re] of CATS) if (re.test(b)) return c; return 'other'; };

// --explain: classify mismatches whose reference block was written at that position by some neighbouring chunk's decoration
// run alone (or is the no-features block) as "order-dependent" (decoration order between neighbours is thread-timing dependent)
const isoCache = new Map();
function isolatedWrites(cx, cz) {
  const k = cx + ',' + cz; let w = isoCache.get(k); if (w) return w;
  const W = deco.newWorld(); deco.decorateOnly(W, cx, cz); w = new Map();
  for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) { const r = W.peek(cx + dx, cz + dz); if (r) w.set((cx + dx) + ',' + (cz + dz), r.blocks); }
  if (isoCache.size > 400) isoCache.clear();
  isoCache.set(k, w); return w;
}
let explained = 0;
let varies = 0, variesOk = 0, fixed = 0, fixedOk = 0;
let tot = 0, ok = 0, featTot = 0, featOk = 0, ours0 = 0, n = 0, missing = 0, ms = 0;
const bad = new Map(), byCat = new Map(), perChunk = [];
const limit = +(opts.limit ?? 1e9);
const t0 = performance.now();
// --prewarm=x0,z0,x1,z1: request final chunks in the server's forceload task order (x outer, z inner) before measuring
// --porder=zx|rev|hash: another request order for --prewarm (z outer; backwards; fastutil LongOpenHashSet order of the chunk longs)
if (opts.prewarm) {
  const [a, b, c, d] = opts.prewarm.split(',').map(Number), list = [];
  if (opts.porder === 'zx') { for (let cz = b; cz <= d; cz++) for (let cx = a; cx <= c; cx++) list.push([cx, cz]); }
  else for (let cx = a; cx <= c; cx++) for (let cz = b; cz <= d; cz++) list.push([cx, cz]);
  if (opts.porder === 'rev') list.reverse();
  if (opts.porder === 'hash') {
    const M = (1n << 64n) - 1n, mix = x => { let h = (x * 0x9E3779B97F4A7C15n) & M; h ^= h >> 32n; return h ^ (h >> 16n); };
    let n = 2; while (n * 0.75 < list.length) n *= 2;
    const key = ([x, z]) => (BigInt(x) & 0xffffffffn) | ((BigInt(z) & 0xffffffffn) << 32n);
    const slot = new Map(); for (const p of list) { let i = Number(mix(key(p)) & BigInt(n - 1)); while (slot.has(i)) i = (i + 1) & (n - 1); slot.set(i, p); }
    list.length = 0; for (let i = n - 1; i >= 0; i--) if (slot.has(i)) list.push(slot.get(i));
  }
  for (const [cx, cz] of list) deco.decorateChunk(cx, cz);
}
outer: for (const [x0, z0, x1, z1] of rects) for (let cx = x0; cx <= x1; cx++) for (let cz = z0; cz <= z1; cz++) {
  if (n >= limit) break outer;
  const c = readChunk(dir, cx, cz);
  if (!c || c.status !== 'minecraft:full') { missing++; continue; }
  const others = alsoDirs.map(d => readChunk(d, cx, cz));
  if (others.some(o => !o || o.status !== 'minecraft:full')) { missing++; continue; }
  const t = performance.now();
  const g = deco.decorateChunk(cx, cz), g2 = deco2 ? deco2.decorateChunk(cx, cz) : null;
  ms += performance.now() - t; n++;
  const base = cg.generateChunkNoFeatures(cx, cz, opts.structures ? { keepChunk: false, beardifier: sg.beardifier(cx, cz) } : { keepChunk: false });
  let cb = 0;
  for (let y = g.minY; y < g.minY + g.height; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
    const r = L(refName(c.blockAt(x, y, z))), o = L(g.blockAt(x, y, z)), b0 = L(base.blockAt(x, y, z));
    tot++;
    if (others.length) {
      if (others.some(oc => L(refName(oc.blockAt(x, y, z))) !== r)) { varies++; if (r === o) { variesOk++; ok++; } continue; }
      fixed++; if (r === o) fixedOk++;
      if (g2 && L(g2.blockAt(x, y, z)) === o) { stable++; if (r === o) stableOk++; }
      else if (g2 && opts.stable === 'only') { if (r === o) ok++; continue; }   // --stable=only: list stable mismatches alone
    }
    const isFeat = r !== b0;
    if (isFeat) featTot++;
    if (o !== b0) ours0++;
    if (r === o) { ok++; if (isFeat) featOk++; continue; }
    cb++;
    if (opts.explain) {
      let hit = false;
      for (let dx = -1; dx <= 1 && !hit; dx++) for (let dz = -1; dz <= 1 && !hit; dz++) {
        const b = isolatedWrites(cx + dx, cz + dz).get(cx + ',' + cz);
        if (b && STATES.names[b[((y - g.minY) * 16 + z) * 16 + x]] === r) hit = true;
      }
      if (hit || r === b0) { explained++; continue; }
    }
    const k = `${r}  <-ours-  ${o}`; const e = bad.get(k) ?? [0, `chunk ${cx},${cz} local ${x} ${y} ${z}`]; e[0]++; bad.set(k, e);
    const ck = isFeat ? cat(r) : cat(o);
    byCat.set(ck, (byCat.get(ck) ?? 0) + 1);
  }
  if (cb) perChunk.push([`${cx},${cz}`, cb]);
}
console.log(`seed ${seed}, world server-${seed}${world === 'full' ? '' : '-' + world}, mode ${opts.mode ?? 'shared'}, ${n} chunks${missing ? ` (${missing} missing)` : ''}`);
if (alsoDirs.length) {
  console.log(`varies between the ${alsoDirs.length + 1} server runs: ${varies} blocks (${(100 * varies / tot).toFixed(5)}%), set aside; we match the first run at ${variesOk}`);
  console.log(`fixed blocks (every run agrees): ${fixedOk}/${fixed} exact = ${(100 * fixedOk / Math.max(1, fixed)).toFixed(5)}%  (${fixed - fixedOk} differ: the port's)`);
  if (deco2) console.log(`stable blocks (every run and both our orders agree): ${stableOk}/${stable} exact = ${(100 * stableOk / Math.max(1, stable)).toFixed(5)}%  (${stable - stableOk} differ)`);
}
console.log(`blocks: ${ok}/${tot} exact = ${(100 * ok / tot).toFixed(5)}%  (${tot - ok} differ)`);
console.log(`feature blocks (ref != no-features): ${featTot}, reproduced ${featOk} = ${(100 * featOk / Math.max(1, featTot)).toFixed(3)}%; we changed ${ours0}`);
if (opts.explain) console.log(`order-dependent (ref block = no-features block or written by a single neighbour decoration): ${explained} of ${tot - ok} mismatches`);
console.log(`time: ${(ms / n).toFixed(1)} ms/chunk incl. neighbour generation (${deco.stats.rebuilt ? deco.stats.rebuilt + " isolated rebuilds, " : ""}${deco.stats.decorations} decorations, ${(deco.stats.decoMs / Math.max(1, deco.stats.decorations)).toFixed(1)} ms each); total ${((performance.now() - t0) / 1000).toFixed(1)} s`);
if (deco.K.missing.size) console.log('unimplemented feature types:', [...deco.K.missing.keys()].join(' '));
console.log('mismatches by category (of the feature block involved):', [...byCat].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${v}`).join(' '));
if (bad.size) {
  console.log('\nmismatches (ref <- ours), count, first example:');
  for (const [k, [cnt, ex]] of [...bad].sort((a, b) => b[1][0] - a[1][0]).slice(0, +(opts.top ?? 40))) console.log(`  ${String(cnt).padStart(7)}  ${k}   e.g. ${ex}`);
  console.log('chunks with most differences:', perChunk.sort((a, b) => b[1] - a[1]).slice(0, 20).map(([k, v]) => `${k}:${v}`).join(' '));
}
