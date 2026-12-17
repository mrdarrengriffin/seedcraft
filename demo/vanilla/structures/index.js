// Minecraft 26.3 structure generation: placement, starts/pieces, references, beardifier, block placement.
//
//   import { createStructureGenerator } from './structures/index.js';
//   const sg = createStructureGenerator({ seed, loader, generator, biomeSource, templates });
//     loader.json(path)       -> worldgen JSON (same loader as terrain.js, rooted at data/)
//     templates(id)           -> parsed structure-template NBT object ("minecraft:village/plains/houses/x") - sync
//     generator               -> terrain.js createGenerator(...) (baseColumn for heightmaps)
//     biomeSource             -> { getNoiseBiome(qx, qy, qz) -> "minecraft:..." } (biomes.js createBiomeSource)
//     dimension               -> 'overworld' | 'nether' | 'end': which structure sets (STRUCTURE_SETS) are placed
//   sg.startsInChunk(cx, cz)  -> [{ structure, set, cx, cz, pieces: [Piece...], bb, def }]   (ChunkGenerator.createStructures)
//   sg.jigsawStartsIn(x0, z0, n) -> the jigsaw starts of n x n chunks as plain data; sg.addSharedStarts(list) uses them
//                                   (made once by one worker, not by every worker whose chunks reach them)
//   sg.startTag(start)        -> plain object comparable with the chunk NBT "starts" entry
//   sg.referencesForChunk(cx, cz) -> Map structure -> [start...] (createReferences, 8-chunk radius; start.cx/cz = the reference)
//   sg.beardifier(cx, cz)     -> sampler for terrain.fillChunk(cx, cz, { beardifier }) / chunkgen, or null
//   sg.placeInChunk(cx, cz, world) -> place structure blocks (place.js)
import { StructurePlacement, generateRingPositions } from './placement.js';
import { largeFeatureRandom, quart, BB } from './util.js';
import { createTags } from './tags.js';
import { registryIds } from '../ids.js';
import { STRUCTURE_TYPES } from './types.js';
import { forChunk } from './beardifier.js';
import { wireJigsawStart, unwireJigsawStart } from './jigsaw.js';

export const OVERWORLD_SETS = ['abandoned_camp', 'ancient_cities', 'buried_treasures', 'desert_pyramids', 'igloos', 'jungle_temples', 'mineshafts',
  'ocean_monuments', 'ocean_ruins', 'pillager_outposts', 'ruined_portals', 'shipwrecks', 'strongholds', 'swamp_huts', 'trail_ruins', 'trial_chambers',
  'villages', 'woodland_mansions'].map(n => 'minecraft:' + n);

// ChunkGeneratorStructureState.possibleStructureSets per dimension (sets with a structure that can occur in its biome source)
export const NETHER_SETS = ['nether_complexes', 'nether_fossils', 'ruined_portals'].map(n => 'minecraft:' + n);
export const END_SETS = ['minecraft:end_cities'];
export const STRUCTURE_SETS = { overworld: OVERWORLD_SETS, nether: NETHER_SETS, end: END_SETS };

const path = (id, kind) => { const [ns, p] = id.includes(':') ? id.split(':') : ['minecraft', id]; return `${ns}/${kind}/${p}.json`; };

/** The structure sets a world places (ChunkGeneratorStructureState.createForNormal), in registry order; null if the loader
 *  can't list its registries. getStructure(id) → { biomes: Set } (the structure's biomes, tags resolved). */
export function possibleStructureSets(loader, biomeSource, getStructure) {
  const ids = registryIds(loader, 'worldgen/structure_set');
  if (!ids) return null;
  const possible = new Set(biomeSource.fixedId != null ? [biomeSource.names[biomeSource.fixedId]] : biomeSource.names);
  return ids.filter(id => loader.json(path(id, 'worldgen/structure_set')).structures.some(e => [...getStructure(e.structure).biomes].some(b => possible.has(b))));
}

export function createStructureGenerator({ seed, loader, generator, biomeSource, templates, dimension = 'overworld', sets: setIds = null, ringPositions: ringOverride }) {
  seed = BigInt(seed);
  // StructureTemplateManager.getOrCreate: a missing template is an empty one (size 0, no palettes) - vanilla pools reference a few
  const rawTemplates = templates, EMPTY_TEMPLATE = { size: [0, 0, 0], palette: [], blocks: [] }, tcache = new Map();
  templates = id => {
    let t = tcache.get(id);
    if (t === undefined) {
      try { t = rawTemplates(id) ?? EMPTY_TEMPLATE; } catch (e) { if (!/ENOENT|not found/i.test(String(e))) throw e; t = EMPTY_TEMPLATE; }
      tcache.set(id, t);
    }
    return t;
  };
  const tags = createTags(loader);
  const sets = new Map();
  const structures = new Map();
  const getStructure = id => {
    let s = structures.get(id);
    if (!s) {
      const def = loader.json(path(id, 'worldgen/structure'));
      s = { id, def, biomes: tags.biomeSet(def.biomes), type: def.type.replace('minecraft:', '') };
      structures.set(id, s);
    }
    return s;
  };
  // a superflat world (flat.js): only its structure_overrides (every set without them), and only those with a structure that
  // can be in its one biome (ChunkGeneratorStructureState.createForFlat); stronghold rings from seed 0, not the level seed
  const flat = dimension === 'overworld' && generator.flat ? generator.flat : null;
  // ChunkGeneratorStructureState.createForNormal: every structure set in the registry (the game's and the data packs'), in
  // registry order, with a structure that can be in one of the biome source's possible biomes; without a registry listing,
  // the vanilla sets of the dimension
  if (!setIds) setIds = possibleStructureSets(loader, biomeSource, getStructure) ?? STRUCTURE_SETS[dimension] ?? OVERWORLD_SETS;
  if (flat) setIds = (flat.structures ?? OVERWORLD_SETS).filter(id => loader.json(path(id, 'worldgen/structure_set')).structures.some(e => getStructure(e.structure).biomes.has(flat.biome)));
  for (const id of setIds) {
    let json;
    try { json = loader.json(path(id, 'worldgen/structure_set')); } catch (e) { if (loader.legacyData) continue; throw e; }   // a set older versions don't have
    sets.set(id, { id, json, structures: json.structures.map(e => ({ id: e.structure, weight: e.weight })) });
  }
  for (const s of sets.values()) s.placement = new StructurePlacement(s.json.placement, sets);

  const minY = generator.minY, height = generator.height, seaLevel = generator.seaLevel;
  // ---- heightmaps from the noise column (NoiseBasedChunkGenerator.getBaseHeight / getBaseColumn)
  const colCache = new Map();
  const column = (x, z) => {
    const k = x * 67108864 + z; let c = colCache.get(k);
    if (!c) { if (colCache.size > 50000) colCache.clear(); c = generator.baseColumn(x, z); colCache.set(k, c); }
    return c;
  };
  // (a superflat world's, FlatLevelSource.getBaseHeight, starts at layer index min(layers - 1, the level's top Y): it takes
  // Y 319 as a layer index, so over 320 layers its structures stand on the layer at Y 255 at most, the rest above them)
  const top = flat ? minY + height - 1 : Infinity;
  const baseHeight = (x, z, type) => {
    const c = column(x, z), solidOnly = type === 'OCEAN_FLOOR_WG';
    for (let y = Math.min(c.length - 1, top); y >= 0; y--) if (solidOnly ? c[y] === 1 : c[y] !== 0) return minY + y + 1;
    return minY;
  };
  // point-path biome lookups (BiomeResolver over the climate sampler), memoised: several sets probe the same chunk-centre columns
  const biomeCache = new Map();
  const biomeAt = (qx, qy, qz) => {
    const k = (qx * 2048 + qy) * 2097152 + qz;
    let b = biomeCache.get(k);
    if (b === undefined) { if (biomeCache.size > 1 << 20) biomeCache.clear(); b = biomeSource.getNoiseBiome(qx, qy, qz); biomeCache.set(k, b); }
    return b;
  };

  // ---- ChunkGeneratorStructureState
  const ringCache = new Map();
  const state = {
    seed,
    ringPositions(p) {
      let s = ringCache.get(p);
      if (!s) {
        s = ringOverride ? ringOverride.map(([x, z]) => ({ ix: x, iz: z, resolve: () => [x, z] }))
          : generateRingPositions(flat ? 0n : seed, p, { getNoiseBiome: biomeAt, fixed: flat ? flat.biome : null }, tags.biomeSet(p.preferredBiomes));
        ringCache.set(p, s);
      }
      return s;
    },
  };

  const poolCache = new Map();
  function makeContext(structure, cx, cz) {
    const ctx = {
      poolCache,
      seed, cx, cz, minX: cx << 4, minZ: cz << 4, random: largeFeatureRandom(seed, cx, cz), seaLevel, minY, height, maxY: minY + height,
      genMinY: generator.settings?.noise.min_y ?? minY, genDepth: generator.genDepth ?? height,
      loader, templates, tags, structure, biomeAt,
      baseHeight, column,
      firstOccupied: (x, z, type) => baseHeight(x, z, type) - 1,
      firstFree: (x, z, type) => baseHeight(x, z, type),
      validBiome: id => structure.biomes.has(id),
      // GenerationContext.couldStructureExistInColumn
      couldExistInColumn(x, z, y0, y1) {
        const qx = quart(x), qz = quart(z);
        for (let qy = quart(y0); qy <= quart(y1); qy++) if (structure.biomes.has(biomeAt(qx, qy, qz))) return true;
        return false;
      },
      couldExistInTerrainColumn(x, z) { return this.couldExistInColumn(x, z, minY - 1, minY + height); },
      couldExistOnTopOfChunkCenter() { return this.couldExistInTerrainColumn((cx << 4) + 8, (cz << 4) + 8); },
      // Structure.getLowestY / getMeanFirstOccupiedHeight corner heights
      cornerHeights(x0, sx, z0, sz) { return [[x0, z0], [x0, z0 + sz], [x0 + sx, z0], [x0 + sx, z0 + sz]].map(([x, z]) => baseHeight(x, z, 'WORLD_SURFACE_WG') - 1); },
      lowestY(x0, z0, sx, sz) { const h = this.cornerHeights(x0, sx, z0, sz); return Math.min(Math.min(h[0], h[1]), Math.min(h[2], h[3])); },
      meanFirstOccupied(x0, sx, z0, sz) { const h = this.cornerHeights(x0, sx, z0, sz); return (h[0] + h[1] + h[2] + h[3]) / 4 | 0; },
    };
    return ctx;
  }

  // Structure.generate -> stub {pos, pieces} | null, then the biome check at the stub position
  function generate(structureId, cx, cz) {
    const s = getStructure(structureId);
    const gen = STRUCTURE_TYPES[s.type];
    if (!gen) return null;
    const ctx = makeContext(s, cx, cz);
    const stub = gen(ctx, s.def);
    if (!stub) return null;
    const [x, y, z] = stub.pos;
    if (!s.biomes.has(biomeAt(quart(x), quart(y), quart(z)))) return null;
    const pieces = typeof stub.pieces === 'function' ? stub.pieces() : stub.pieces;
    if (!pieces.length) return null;
    return { structure: structureId, cx, cz, pieces, bb: BB.encapsulating(pieces.map(p => p.bb)), def: s.def, extra: stub.extra };
  }

  // ChunkGenerator.tryGenerateStructure for one set in a structure chunk: its start, or null
  function startForSet(set, cx, cz) {
    const opts = set.structures.slice();
    if (opts.length === 1) { const st = generate(opts[0].id, cx, cz); return st ? { ...st, set: set.id } : null; }
    const r = largeFeatureRandom(seed, cx, cz);
    let total = opts.reduce((a, o) => a + o.weight, 0);
    while (opts.length) {
      let choice = r.nextIntBound(total), idx = 0;
      for (const o of opts) { choice -= o.weight; if (choice < 0) break; idx++; }
      const sel = opts[idx];
      const st = generate(sel.id, cx, cz);
      if (st) return { ...st, set: set.id };
      opts.splice(idx, 1); total -= sel.weight;
    }
    return null;
  }
  // jigsaw starts made by another worker (or by this one for the others): set id + chunk → start | null
  const shared = new Map();
  const sharedKey = (setId, cx, cz) => setId + '|' + cx + ',' + cz;
  const jigsawSet = set => set.jigsaw ??= set.structures.every(o => getStructure(o.id).type === 'jigsaw');

  // ChunkGenerator.createStructures for one chunk (no previously stored starts)
  const startCache = new Map();
  function startsInChunk(cx, cz) {
    const key = cx + ',' + cz;
    let res = startCache.get(key);
    if (res) return res;
    res = [];
    for (const set of sets.values()) {
      if (!set.placement.isStructureChunk(state, cx, cz)) continue;
      const got = shared.size ? shared.get(sharedKey(set.id, cx, cz)) : undefined;
      const st = got !== undefined ? got : startForSet(set, cx, cz);
      if (st) res.push(st);
    }
    if (startCache.size > 20000) startCache.clear();
    startCache.set(key, res);
    return res;
  }
  /** The jigsaw starts (villages, outposts, ancient cities, trail ruins, trial chambers, camps: the slow ones) of the n x n
   *  chunks from (x0, z0), as plain data for the other workers: [{set, cx, cz, start: wired start | null}] for every
   *  structure chunk of a jigsaw set. A start that can't be carried is left out (each worker then makes its own). */
  function jigsawStartsIn(x0, z0, n) {
    const out = [];
    for (let cz = z0; cz < z0 + n; cz++) for (let cx = x0; cx < x0 + n; cx++) {
      for (const set of sets.values()) {
        if (!jigsawSet(set) || !set.placement.isStructureChunk(state, cx, cz)) continue;
        const k = sharedKey(set.id, cx, cz);
        let st = shared.get(k);
        if (st === undefined) {
          const cached = startCache.get(cx + ',' + cz);
          st = cached ? cached.find(s => s.set === set.id) ?? null : startForSet(set, cx, cz);
          shared.set(k, st);
        }
        try { out.push({ set: set.id, cx, cz, start: st && wireJigsawStart(st) }); }
        catch { /* not carried: made where it's needed */ }
      }
    }
    return out;
  }
  /** Starts from jigsawStartsIn (another worker's): used instead of making them here. */
  function addSharedStarts(list) {
    for (const { set, cx, cz, start } of list) {
      const k = sharedKey(set, cx, cz);
      if (shared.has(k)) continue;
      const s = start && getStructure(start.structure);
      shared.set(k, start ? unwireJigsawStart(start, s.def, makeContext(s, cx, cz)) : null);
    }
    if (shared.size > 40000) shared.clear();   // (far behind the view by then: made again where needed)
  }

  function startTag(st) {
    return { id: st.structure, ChunkX: st.cx, ChunkZ: st.cz, references: 0, Children: st.pieces.map(p => p.tag()) };
  }

  // StructureStart.getBoundingBox: piece box, inflated by 12 when the structure adapts terrain (Structure.adjustBoundingBox)
  const adapts = st => !!st.def.terrain_adaptation && st.def.terrain_adaptation !== 'none';
  const startBox = st => st.adjustedBB ??= (adapts(st) ? st.bb.inflated(12) : st.bb);
  // ChunkGenerator.createReferences: starts within 8 chunks whose bounding box intersects this chunk
  // memoised (a pure function of the chunk; asked by the beardifier and by every decoration step of the chunk). Callers only read it.
  const refCache = new Map();
  function referencesForChunk(cx, cz) {
    const key = cx * 4194304 + cz;
    let r = refCache.get(key);
    if (r) return r;
    r = referencesForChunk0(cx, cz);
    if (refCache.size >= 1024) refCache.delete(refCache.keys().next().value);
    refCache.set(key, r);
    return r;
  }
  function referencesForChunk0(cx, cz) {
    const out = new Map(), x0 = cx << 4, z0 = cz << 4;
    for (let sx = cx - 8; sx <= cx + 8; sx++) for (let sz = cz - 8; sz <= cz + 8; sz++) {
      for (const st of startsInChunk(sx, sz)) {
        if (startBox(st).intersectsXZ(x0, z0, x0 + 15, z0 + 15)) {
          if (!out.has(st.structure)) out.set(st.structure, []);
          out.get(st.structure).push(st);
        }
      }
    }
    for (const [k, list] of out) if (list.length > 1) out.set(k, longSetOrder(list));
    return out;
  }
  // The chunk keeps references in a fastutil LongOpenHashSet (ChunkPos.pack keys) and StructureManager iterates it when placing,
  // so several starts of one structure are placed (sharing the decoration random) in that set's iteration order.
  function longSetOrder(list) {
    let n = 32;   // default capacity (16 expected / 0.75 load), doubled when size reaches 3/4
    while (list.length >= n * 0.75) n *= 2;
    const mask = BigInt(n - 1), table = new Array(n).fill(null);
    let zero = null;
    for (const st of list) {
      const key = BigInt.asIntN(64, (BigInt(st.cx) & 0xffffffffn) | ((BigInt(st.cz) & 0xffffffffn) << 32n));
      if (key === 0n) { zero = st; continue; }
      let h = BigInt.asUintN(64, key * -7046029254386353131n); h ^= h >> 32n; h ^= h >> 16n;   // HashCommon.mix
      let pos = Number(h & mask);
      while (table[pos]) pos = (pos + 1) & (n - 1);
      table[pos] = st;
    }
    const res = zero ? [zero] : [];
    for (let i = n - 1; i >= 0; i--) if (table[i]) res.push(table[i]);
    return res;
  }
  // Beardifier.forStructuresInChunk -> sampler for terrain.fillChunk / chunkgen (null when no structure adapts terrain here)
  function beardifier(cx, cz) {
    const starts = [];
    for (const list of referencesForChunk(cx, cz).values()) for (const st of list) if (adapts(st)) starts.push(st);
    return starts.length ? forChunk(starts, cx, cz) : null;
  }

  return { seed, dimension, sets, state, tags, templates, getStructure, generate, startsInChunk, jigsawStartsIn, addSharedStarts, startTag, referencesForChunk, beardifier, startBox,
    baseHeight, column, biomeAt, makeContext, minY, height, seaLevel, loader, generator };
}
