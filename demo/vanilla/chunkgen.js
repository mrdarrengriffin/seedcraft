// Minecraft 26.3 / 26.4 chunk generation up to (not including) features. 26.3: biomes → noise fill → material rules →
// carvers. 26.4: biomes → carving mask → one terrain pass (noise blocks + material rules + carving, ChunkTerrainBuilder).
// Block-exact against a server world with features and structures disabled. The version follows the data (version.js).
//
//   import { createChunkGenerator } from './chunkgen.js';
//   const cg = createChunkGenerator(seed, loader);
//   const c = cg.generateChunkNoFeatures(cx, cz);
//   c.blockAt(x, y, z)  → "minecraft:grass_block[snowy=false]" (chunk-local x/z 0..15, world y)
//   c.blocks            Uint16Array of STATES ids, index ((y - minY) * 16 + z) * 16 + x;  c.states = STATES.names
//   c.biomes            Uint8Array of biome ids per quart, index ((qy - qMinY) * 4 + qz) * 4 + qx; c.biomeNames
//   c.biomeAt(x, y, z)  stored biome at a chunk-local block position (26.3: its quart's; 26.4: zoomed per block)
//   c.heightmap         Int32Array(256) WORLD_SURFACE_WG first-free y per column (index z * 16 + x)
//   c.chunk             internal ProtoChunk-like object (aquifer, density context) for later stages
//
// Options: { carvers: false } skips carving (compare against a world without carvers);
//          { dimension: 'overworld' | 'nether' | 'end' } picks the noise settings, dimension type and biome source.

import { createGenerator } from './terrain.js';
import { createBiomeSource, parameterListTable, NETHER_TABLE } from './biomes.js';
import { resPath } from './ids.js';
import { createSurfaceSystem, STATES } from './surface.js';
import { createCarvers } from './carvers.js';
import { dimensionOf } from './dimensions.js';
import { atLeast, detectWorldgenVersion, isLegacyWorldgen } from './version.js';
import { createLegacyChunkGenerator } from './legacy/chunkgen.js';
import { createFlatChunkGenerator } from './flat.js';

const PRESET_TABLES = { 'minecraft:overworld': null, 'minecraft:nether': NETHER_TABLE };   // MultiNoiseBiomeSourceParameterList.Preset
const unNs = s => String(s ?? '').replace(/^minecraft:/, '');
/** A data pack's own dimension (dimension/<key>.json; the game's data has none: its dimensions come from the world preset):
 *  { settings, biomeSource } to use over the vanilla dimension's, or {} without one. Its biome source may list its own
 *  biomes, name a parameter list (whose preset is one of the game's), be the End's, or be one fixed biome. */
export function packDimension(loader, dim) {
  let j; try { j = loader.json(`minecraft/dimension/${dim.key}.json`); } catch { return {}; }
  const g = j?.generator;
  if (unNs(g?.type) !== 'noise') return {};
  const out = typeof g.settings === 'string' ? { settings: g.settings } : {}, src = g.biome_source ?? {};
  switch (unNs(src.type)) {
    case 'multi_noise': {
      if (Array.isArray(src.biomes)) { out.biomeSource = { source: 'multi_noise', table: parameterListTable(src.biomes) }; break; }
      const id = typeof src.preset === 'string' ? src.preset : null;
      let preset = id;
      if (id && !(id in PRESET_TABLES)) try { preset = loader.json(resPath(id, 'worldgen/multi_noise_biome_source_parameter_list')).preset; } catch { /* the game's own */ }
      if (preset in PRESET_TABLES) out.biomeSource = PRESET_TABLES[preset] ? { source: 'multi_noise', table: PRESET_TABLES[preset] } : { source: 'multi_noise' };
      break;
    }
    case 'the_end': out.biomeSource = { source: 'the_end' }; break;
    case 'fixed': {   // FixedBiomeSource: its one biome, which may be the pack's own (a one-entry table, so it has an id)
      const b = String(src.biome).replace(/^(?!.*:)/, 'minecraft:');
      out.biomeSource = { source: 'multi_noise', table: { BIOMES: [b], INTERVALS: [0, 0], ENTRIES: [0, 0, 0, 0, 0, 0, 0, 0] }, fixed: b };
      break;
    }
  }
  return out;
}

export function createChunkGenerator(seed, loader, { carvers: doCarvers = true, dimension = 'overworld' } = {}) {
  const dim = dimensionOf(dimension);
  // a superflat world (world preset flat): the loader carries its settings (exact.js packLoader; flat.js flatSettings)
  if (dim.id === 'overworld' && loader.flat) return createFlatChunkGenerator(seed, loader, loader.flat);
  // data from before 26.3 (surface_rule, the whole noise router in the noise settings): the older generator (legacy/)
  const version = detectWorldgenVersion(loader);
  if (isLegacyWorldgen(version)) return createLegacyChunkGenerator(seed, loader, dim, version, { carvers: doCarvers });
  const pd = packDimension(loader, dim);
  const gen = createGenerator(BigInt(seed), loader, { settings: pd.settings ?? dim.settings, dimensionType: dim.dimensionType });
  // a single-biome world (world preset single_biome_surface): the loader names the overworld's fixed biome (exact.js packLoader)
  const fixed = dim.id === 'overworld' ? loader.fixedBiome ?? null : null;
  const biomes = createBiomeSource(gen, fixed ? { ...dim.biomeSource, fixed } : pd.biomeSource ?? dim.biomeSource);
  const surface = createSurfaceSystem(gen, biomes, loader);
  const carvers = createCarvers(gen, biomes, surface, loader);
  const minY = gen.minY, v264 = atLeast(gen.version, '26.4');

  function generateChunkNoFeatures(cx, cz, { beardifier, keepChunk = true } = {}) {
    const chunkBiomes = biomes.chunkBiomes(cx, cz);   // ChunkStatus BIOMES (stored biomes; neighbours are filled lazily on demand)
    const chunk = surface.newChunk(cx, cz, beardifier ? { beardifier } : {});
    if (v264) {
      const mask = doCarvers ? carvers.buildMask(cx, cz) : null;
      surface.buildTerrain264(chunk, mask && mask.any ? mask : null);
    } else {
      surface.buildSurface(chunk);
      if (doCarvers) carvers.carve(chunk);
    }
    const { blocks } = chunk;
    let zoom = null;
    const res = {
      cx, cz, minY, height: gen.height, blocks, states: STATES.names, biomes: chunkBiomes, biomeNames: biomes.names, heightmap: chunk.hm,
      blockAt: (x, y, z) => STATES.names[blocks[((y - minY) * 16 + z) * 16 + x]],
      // stored biome: the quart's (26.3) / the zoomed biome of the block (26.4 stores those)
      biomeAt: v264 ? (x, y, z) => biomes.names[(zoom ??= biomes.chunkZoom(cx, cz)).idAt((cx << 4) + x, y, (cz << 4) + z)]
        : (x, y, z) => biomes.names[chunkBiomes[(((y - minY) >> 2) * 4 + (z >> 2)) * 4 + (x >> 2)]],
      chunk: keepChunk ? chunk : null,
    };
    if (!keepChunk) chunk.ctx.close();
    return res;
  }
  return { gen, biomes, surface, carvers, generateChunkNoFeatures, STATES, dimension: dim };
}
