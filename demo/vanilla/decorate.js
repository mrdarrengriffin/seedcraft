// Minecraft 26.3 decoration step (ChunkGenerator.applyBiomeDecoration): placed features (and, via a hook, structure pieces)
// written into a WorldGenRegion around each chunk, then the FULL-status post-processing of marked positions.
//
//   import { createDecorator } from './decorate.js';
//   const deco = createDecorator(chunkGen, loader, { structures: { sg, placer } });   // sg = createStructureGenerator(...),
//                                                    placer = createPlacer(sg, deco.B) — or pass structures later via deco.setStructures
//   Without structures the result matches a world generated with generate-structures=false.
//   const c = deco.decorateChunk(cx, cz);   // final blocks of chunk (cx, cz)
//   c.blocks (Uint16Array, index ((y - minY) * 16 + z) * 16 + x), c.states (STATES.names), c.blockAt(x, y, z),
//   c.heightmaps { WORLD_SURFACE, OCEAN_FLOOR, MOTION_BLOCKING, MOTION_BLOCKING_NO_LEAVES, WORLD_SURFACE_WG, OCEAN_FLOOR_WG } (Int32Array(256),
//   first free y per column, index z * 16 + x)
//   deco.requiredChunks(cx, cz) → [[cx, cz], …] the 5×5 no-features chunks a final chunk depends on
//
// Decoration of chunk N writes into N's 3×3 neighbourhood, so chunk X's final blocks = its no-features blocks + the writes of
// the 9 decorations around X. The game decorates a chunk once its 8 neighbours reached TERRAIN, in thread-schedule order.
// Mode 'shared' (default) decorates every chunk exactly once on a shared world in request order (like the game: overlapping
// features from neighbours see each other); mode 'isolated' rebuilds X from a fresh 5×5 copy decorating the 9 neighbours in
// a fixed order (request-order independent, 9× the work).
// Expected difference (issue #1, 5.3): where decorations of neighbouring chunks overlap, the result depends on which ran first,
// and the server's order is its thread schedule (two runs of the same server differ). It can't be reproduced, only fixed:
// here it is request order, neighbours x-major. It shows up as shifted cross-border trees and ore blobs, dense crimson/warped
// forests (each huge fungus's random draws depend on what the fungus before it found) and two End city stair shapes at chunk
// borders (stairs shape-update against whichever neighbour piece is already there).

import { STATES } from './surface.js';
import { createFeatureContext } from './features/index.js';
import { createWorld, HM } from './features/world.js';
import { DecoRandom, withGaussian } from './features/rand.js';
import { STEPS } from './structures/place.js';
import { postProcessChunk } from './features/postprocess.js';

// Memory (browser workers): `cacheChunks` bounds the proto-chunk records of the shared world, `hot` how many of them stay
// unpacked between calls (features/world.js packs the rest), `finalsCache` how many finished results are kept.
// Re-requests: finished results are cached; a chunk whose record was evicted after decorations around it had already written
// into it (its writes are gone) is rebuilt in isolation (fresh 5×5 world, 9 decorations in fixed order) instead of from the
// shared world — never by re-running decorations there (that applied neighbours' features twice).
export function createDecorator(cg, loader, { placeStructuresForStep = null, structures = null, templatePlacer = null, mode = 'shared', cacheChunks = 1024, order = 'xz',
  hot = 1 << 30, finalsCache = cacheChunks } = {}) {
  const biomes = cg.biomes;
  const G = cg.gen, genCtx = { minY: Math.max(G.minY, G.settings.noise.min_y), height: Math.min(G.height, G.genDepth ?? G.height), seaLevel: G.seaLevel };
  const K = createFeatureContext(loader, biomes, { seaLevel: G.seaLevel, worldSeed: BigInt.asIntN(64, BigInt(G.seed)), gen: genCtx, genDepth: G.genDepth ?? G.height, version: G.version ?? '26.3' });
  const B = K.B;
  K.templatePlacer = templatePlacer ?? structures?.placer ?? null;
  const worldSeed = BigInt.asIntN(64, BigInt(cg.gen.seed));
  const steps = K.featureOrder;                                      // steps[s] = [placed id, …]
  const stepIndex = steps.map(list => new Map(list.map((f, i) => [f, i])));
  const placed = steps.map(list => list.map(f => K.compilePlaced(f)));
  // per biome & step: global feature indices
  const biomeStep = K.biomeFeatures.map(bf => steps.map((_, s) => (bf[s] ?? []).map(f => stepIndex[s].get(f))));
  const NSTEPS = Math.max(11, steps.length);
  const minY = cg.gen.minY;
  const stats = { decorations: 0, decoMs: 0, baseMs: 0, rebuilt: 0 };
  const ckey = (cx, cz) => cx * 4194304 + cz;
  const decorated = new Set();   // chunks decorated in the shared world (outlives their records)
  const lost = new Set();        // chunks whose record was evicted after receiving decoration writes

  function makeWorld(shared = false) {
    return createWorld(cg, B, { cacheChunks, hot, beardifier: structures ? (cx, cz) => structures.sg.beardifier(cx, cz) : null,
      onEvict: shared ? r => {
        let touched = !!r.final;
        for (let dz = -1; dz <= 1 && !touched; dz++) for (let dx = -1; dx <= 1; dx++) if (decorated.has(ckey(r.cx + dx, r.cz + dz))) { touched = true; break; }
        if (touched) lost.add(ckey(r.cx, r.cz));
      } : null });
  }
  // structures/place.js world adapter over a decoration region (string block states; placeFeature hook for feature pool elements)
  function structureWorld(L) {
    return {
      cx: L.cx, cz: L.cz, minY: L.minY, ySize: L.height,
      get: (x, y, z) => STATES.names[L.getBlock(x, y, z)],
      set: (x, y, z, s) => { L.setBlock(x, y, z, STATES.id(s), 2); },
      height: (type, x, z) => L.getHeight(HM[type], x, z),
      placeFeature: (id, [x, y, z], r) => K.compilePlaced(id).place(L, withGaussian(r), x, y, z, false),
    };
  }
  let world = makeWorld(true);
  const finals = new Map();   // final chunk results (LRU by insertion)

  function decorate(W, cx, cz) {
    if (W === world && decorated.has(ckey(cx, cz))) return;
    const rec = W.chunk(cx, cz);
    if (rec.decorated) return;
    if (W === world) decorated.add(ckey(cx, cz));
    const t0 = performance.now();
    const L = W.region(cx, cz);
    // possible biomes: every stored biome of the 3×3 chunks
    const possible = new Set();
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) for (const b of biomes.chunkBiomes(cx + dx, cz + dz)) possible.add(b);
    const random = new DecoRandom();
    const ox = cx << 4, oz = cz << 4, oy = minY;
    const dec = random.setDecorationSeed(worldSeed, ox, oz);
    let sw = null;
    for (let s = 0; s < NSTEPS; s++) {
      if (placeStructuresForStep) placeStructuresForStep({ step: s, region: L, random, decorationSeed: dec, cx, cz, B });
      if (structures && s < STEPS.length) {
        sw = sw ?? structureWorld(L);
        structures.placer.placeStep(sw, cx, cz, STEPS[s]);
      }
      if (s >= steps.length) continue;
      const idx = new Set();
      for (const b of possible) for (const i of biomeStep[b][s] ?? []) idx.add(i);
      const sorted = [...idx].sort((a, b) => a - b);
      for (const i of sorted) {
        random.setFeatureSeed(dec, i, s);
        placed[s][i].place(L, random, ox, oy, oz, true);
      }
    }
    if (sw) structures.placer.finishChunk(sw);
    rec.decorated = true;
    stats.decorations++; stats.decoMs += performance.now() - t0;
  }

  const ORDERS = {
    // ChunkGenerationTask.scheduleLayer: x outer, z inner
    xz: (() => { const o = []; for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) o.push([dx, dz]); return o; })(),
    zx: (() => { const o = []; for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) o.push([dx, dz]); return o; })(),
  };

  function finish(W, cx, cz) {
    const rec = W.chunk(cx, cz);
    postProcessChunk(K, W, rec);
    const blocks = rec.blocks.slice();
    const hm = {};
    for (const [k, t] of Object.entries(HM)) hm[k] = rec.hm.slice(t * 256, t * 256 + 256);
    return {
      cx, cz, minY, height: cg.gen.height, blocks, states: STATES.names, heightmaps: hm,
      blockAt: (x, y, z) => STATES.names[blocks[((y - minY) * 16 + z) * 16 + x]],
      biomeAt: (x, y, z) => biomes.biomeAt((cx << 4) + x, y, (cz << 4) + z),
    };
  }

  function decorateChunk(cx, cz) {
    if (mode === 'isolated') {
      const W = makeWorld();
      for (const [dx, dz] of ORDERS[order]) decorate(W, cx + dx, cz + dz);
      return finish(W, cx, cz);
    }
    const key = cx * 4194304 + cz;
    const done = finals.get(key);
    if (done) return done;
    let out;
    if (lost.has(key)) {   // its shared record lost neighbours' writes: rebuild alone
      const W = makeWorld();
      for (const [dx, dz] of ORDERS[order]) decorate(W, cx + dx, cz + dz);
      out = finish(W, cx, cz);
      stats.rebuilt++;
    } else {
      const rec = world.chunk(cx, cz);
      if (!rec.final) for (const [dx, dz] of ORDERS[order]) decorate(world, cx + dx, cz + dz);
      out = finish(world, cx, cz);   // a second finish of a finished record is a copy (its post-processing marks are spent)
      rec.final = true;
      world.idle();
    }
    finals.set(key, out);
    if (finals.size > finalsCache) finals.delete(finals.keys().next().value);
    return out;
  }

  // ---- decoration over records kept elsewhere (the page's proto-chunk store: exact.js / main.js). Every chunk's no-features
  // record is made once (protoRecord), each decoration runs once (decorateLent, with the 3�3 records around its chunk lent to
  // it) and a chunk is finished (finishLent, its 3�3 lent: post-processing reads the neighbours) once the 9 decorations around
  // it have run: shared mode's semantics, the order being the page's. Records come back mutated; nothing is kept here.
  let lent = null;
  const lendWorld = () => lent ??= makeWorld();
  function withLent(records, f) {
    const W = lendWorld();
    for (const r of records) W.put(r);
    try { return f(W); } finally { W.chunks.clear(); }   // (and any record a stray read outside the lent ones made)
  }
  function protoRecord(cx, cz) { const r = lendWorld().newRecord(cx, cz); return r; }
  function decorateLent(records, cx, cz) { withLent(records, W => decorate(W, cx, cz)); }
  function finishLent(records, cx, cz) { return withLent(records, W => finish(W, cx, cz)); }

  function requiredChunks(cx, cz) {
    const out = [];
    for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) out.push([cx + dx, cz + dz]);
    return out;
  }
  return {
    decorateChunk, requiredChunks, K, B, stats, get world() { return world; }, steps,
    setStructures(s) { structures = s; K.templatePlacer = K.templatePlacer ?? s?.placer ?? null; world = makeWorld(true); lent = null; decorated.clear(); lost.clear(); },
    setTemplatePlacer(p) { K.templatePlacer = p; },
    newWorld: makeWorld, decorateOnly: decorate, finish, protoRecord, decorateLent, finishLent,
  };
}
