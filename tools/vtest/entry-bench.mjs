// node entry-bench.mjs <section> [seed] — ms per unit of the engine's entry points other than the 3D chunk path, steady state
// after a warm-up, one thread (run with --cpu-prof for where the time goes). Sections:
//   starts   structure placement checks (locate.js cells: generation point + biome check) per grid cell, per overworld set;
//            jigsaw starts with their pieces (8x8-chunk blocks, what the 3D view shares round); /locate nearest village
//   biome    point-path biome lookups (getNoiseBiomeId) and a /locate biome search
//   lod      far-view voxel nodes (lod-voxel.js voxelize) per level: ms per node, voxels per second
//   dims     Nether and End: terrain-stage chunk and decorated chunk
//   spawn    the /spawn/ tool's climate search (findSpawnOrigin) per seed
//   loot     the /loot/ tool's scan (loot-scan.js) per chunk built
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib';
import { toolsPath, toolsUrl } from './tools-dir.mjs';
import { fileLoader } from './loader.mjs';
import { parseNBT } from '../../demo/nbt.js';
const [section = 'starts', seed = '20261130'] = process.argv.slice(2);
const loader = fileLoader();
const templates = id => { const [ns, p] = id.includes(':') ? id.split(':') : ['minecraft', id]; const u = toolsUrl(`vanilla/data/${ns}/structure/${p}.nbt`); return fs.existsSync(u) ? parseNBT(zlib.gunzipSync(fs.readFileSync(u))) : null; };
const time = (f) => { const t = performance.now(); const r = f(); return [performance.now() - t, r]; };
console.warn = () => {};
const { createChunkGenerator } = await import('../../demo/vanilla/chunkgen.js');
const { createStructureGenerator } = await import('../../demo/vanilla/structures/index.js');
const { createLocator } = await import('../../demo/vanilla/structures/locate.js');
const sgFor = (cg, dimension = 'overworld') => createStructureGenerator({ seed: BigInt(seed), loader, generator: cg.gen, biomeSource: cg.biomes, templates, dimension });

if (section === 'starts') {
  const cg = createChunkGenerator(seed, loader), sg = sgFor(cg), L = createLocator(sg);
  const out = [];
  for (const set of sg.sets.values()) {
    if (set.placement.type === 'minecraft:concentric_rings' || set.json.placement?.type === 'minecraft:concentric_rings') continue;
    const n = 6; L.cells(set.id, 40, 40, 2);   // warm-up
    const [ms, starts] = time(() => L.cells(set.id, -n, -n, n * 2));
    out.push(`${set.id.replace('minecraft:', '').padEnd(22)} ${(ms / (4 * n * n)).toFixed(2).padStart(7)} ms/cell  (${starts.length} starts in ${4 * n * n} cells)`);
  }
  console.log('placement checks (locate.js cells, no pieces):\n  ' + out.join('\n  '));
  const sg2 = sgFor(createChunkGenerator(seed, loader)); sg2.jigsawStartsIn(800, 800, 8);
  const blocks = []; for (let b = 0; b < 9; b++) { const [ms, l] = time(() => sg2.jigsawStartsIn(((b % 3) - 1) * 8, (((b / 3) | 0) - 1) * 8, 8)); blocks.push(`${ms.toFixed(0)}${l.length ? '(' + l.length + ')' : ''}`); }
  console.log(`jigsaw starts with pieces, 8x8-chunk blocks around 0,0 (ms, (starts)): ${blocks.join(' ')}`);
  const L2 = createLocator(sgFor(createChunkGenerator(seed, loader)));
  for (const [set, x, z] of [['minecraft:villages', 3000, -2000], ['minecraft:ancient_cities', -4000, 1000], ['minecraft:trial_chambers', 1000, 5000]]) {
    const [ms, r] = time(() => L2.nearest(set, x, z, 1, null, 20000, 60000));
    console.log(`nearest ${set.replace('minecraft:', '')} from ${x},${z}: ${ms.toFixed(0)} ms (${r.starts.length ? Math.round(Math.hypot(r.starts[0].x - x, r.starts[0].z - z)) + ' blocks away' : 'none'})`);
  }
  const [rms] = time(() => L2.rings('minecraft:strongholds', 0, 128));
  console.log(`strongholds, all 128 ring positions resolved: ${rms.toFixed(0)} ms`);
} else if (section === 'biome') {
  const cg = createChunkGenerator(seed, loader), b = cg.biomes;
  for (let i = 0; i < 2e4; i++) b.getNoiseBiomeId(i * 7, 16, i * 3);
  const N = 2e5, [ms] = time(() => { let s = 0; for (let i = 0; i < N; i++) s += b.getNoiseBiomeId((i * 7919) % 40000 - 20000, (i % 96) - 16, (i * 104729) % 40000 - 20000); return s; });
  console.log(`point biome lookups (scattered): ${(1000 * ms / N).toFixed(2)} us each`);
  const [ms2] = time(() => { let s = 0; for (let i = 0; i < N; i++) s += b.getNoiseBiomeId(500 + (i & 63), 16, 300 + (i >> 6)); return s; });
  console.log(`point biome lookups (neighbouring quarts): ${(1000 * ms2 / N).toFixed(2)} us each`);
  const { searchRange } = await import('../../demo/vanilla/biome-locate.js');
  const id = b.names.indexOf('minecraft:mushroom_fields');
  const [ms3, hit] = time(() => searchRange(b.getNoiseBiomeId, new Set([id]), 0, 64, 0, 0, 2e6));
  console.log(`/locate biome mushroom_fields from 0,0: ${ms3.toFixed(0)} ms, ${hit ? 'found at ' + hit.x + ',' + hit.z + ' (spiral index ' + hit.i + ')' : 'none in range'}`);
} else if (section === 'lod') {
  const { packWorldgen, ExactWorld } = await import('../../demo/exact.js');
  const { voxelize, LOD_N } = await import('../../demo/lod-voxel.js');
  const root = toolsPath('vanilla'), files = new Map();
  (function walk(d) { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { const p = d + '/' + e.name; if (e.isDirectory()) walk(p); else files.set(p, new Uint8Array(fs.readFileSync(path.join(root, p)))); } })('data');
  for (const dim of ['overworld', 'nether', 'end']) {
    const w = new ExactWorld(seed, packWorldgen(files), { keys: [], renderProps: {} }, { features: false, structures: false, persist: false, dim });
    voxelize(w, 0, 50, 50); voxelize(w, 2, 9, 9);
    const row = [];
    for (let L = 0; L <= 4; L++) {
      const n = L < 2 ? 6 : 4; let ms = 0, vox = 0;
      for (let i = 0; i < n; i++) { const [t, v] = time(() => voxelize(w, L, i - 3, 2 - i)); ms += t; vox += LOD_N * LOD_N * (v?.ny ?? Math.ceil(384 / (2 << L))); }
      row.push(`L${L} ${(ms / n).toFixed(0)} ms (${(vox / ms / 1000).toFixed(2)} M voxels/s)`);
    }
    console.log(`far-view nodes, ${dim}: ${row.join(', ')}`);
  }
  // the whole job as the page's workers run it (voxels, trees, mesh), overworld
  const { lodJob } = await import('../../demo/lod-voxel.js');
  const w = new ExactWorld(seed, packWorldgen(files), { keys: [], renderProps: {} }, { features: true, structures: true, persist: false });
  await w.ready();
  for (let i = 0; i < 3; i++) await lodJob(w, { id: 0, L: i, nx: 40 + i, nz: 40 }, () => false);
  for (let L = 0; L <= 4; L++) {
    const n = 4, acc = { gen: 0, mesh: 0, trees: 0, density: 0, classes: 0, biomes: 0 };
    for (let i = 0; i < n; i++) { const { msg } = await lodJob(w, { id: 0, L, nx: i - 2, nz: 3 - i }, () => false); acc.gen += msg.genMs; acc.mesh += msg.meshMs; for (const k of ['trees', 'density', 'classes', 'biomes']) acc[k] += msg.parts?.[k] ?? 0; }
    console.log(`lodJob L${L}: ${((acc.gen + acc.mesh) / n).toFixed(0)} ms = voxels ${(acc.gen / n).toFixed(0)} (density ${(acc.density / n).toFixed(0)}, classes ${(acc.classes / n).toFixed(0)}, biomes ${(acc.biomes / n).toFixed(0)}, trees ${(acc.trees / n).toFixed(0)}) + mesh ${(acc.mesh / n).toFixed(0)}`);
  }
} else if (section === 'dims') {
  const { createDecorator } = await import('../../demo/vanilla/decorate.js');
  const { createPlacer } = await import('../../demo/vanilla/structures/place.js');
  for (const dim of ['nether', 'end', 'overworld']) {
    const cg = createChunkGenerator(seed, loader, { dimension: dim });
    for (let i = 0; i < 10; i++) cg.generateChunkNoFeatures(200 + i, 3, { keepChunk: false });
    const N = 40, [ms] = time(() => { for (let i = 0; i < N; i++) cg.generateChunkNoFeatures(i % 8 + (dim === 'end' ? 70 : 0), (i >> 3), { keepChunk: false }); });
    const sg = sgFor(cg, dim), deco = createDecorator(cg, loader, { mode: 'shared' }); deco.setStructures({ sg, placer: createPlacer(sg, deco.B) });
    for (let i = 0; i < 4; i++) deco.decorateChunk(300 + i, 300);
    const M = 25, [ms2] = time(() => { for (let i = 0; i < M; i++) deco.decorateChunk(i % 5 + (dim === 'end' ? 70 : 0), (i / 5) | 0); });
    console.log(`${dim.padEnd(9)}: terrain-stage chunk ${(ms / N).toFixed(1)} ms; decorated chunk (5x5 area, single decorator, incl. its protos) ${(ms2 / M).toFixed(1)} ms`);
  }
} else if (section === 'spawn') {
  const { findSpawnOrigin } = await import('../../demo/seedfinder/../spawn.js');
  const seeds = Array.from({ length: 12 }, (_, i) => String(BigInt(seed) + BigInt(i * 7919)));
  findSpawnOrigin(createChunkGenerator(seeds[0], loader).gen);
  let tg = 0, ts = 0, samples = 0;
  for (const s of seeds.slice(1)) { const [a, cg] = time(() => createChunkGenerator(s, loader)); tg += a; const [b, o] = time(() => findSpawnOrigin(cg.gen)); ts += b; samples += o.samples ?? 0; }
  console.log(`spawn climate search: generator set-up ${(tg / 11).toFixed(0)} ms + search ${(ts / 11).toFixed(0)} ms per seed (${(samples / 11).toFixed(0)} samples)`);
} else if (section === 'loot') {
  const { createLootScan } = await import('../../demo/loot-scan.js');
  const lootJson = p => { try { return loader.json(p); } catch { return null; } };
  const D = toolsPath('vanilla/data'), L2 = { ...loader, json: loader.json, has: p => fs.existsSync(path.join(D, p)), bytes: p => new Uint8Array(fs.readFileSync(path.join(D, p))) };
  const scan = createLootScan({ seed, loader: L2, lootJson });
  let n = 0; const [ms, r] = time(() => scan.run({ x: 150, z: 30, radius: 128, dungeons: true }, p => { n = p.n; }));
  console.log(`loot scan r128 with dungeons: ${ms.toFixed(0)} ms for ${n} chunks = ${(ms / n).toFixed(0)} ms/chunk, ${r.chests?.length ?? r.length ?? '?'} containers`);
}
