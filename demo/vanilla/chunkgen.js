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
import { createBiomeSource, parameterListTable } from './biomes.js';
import { createSurfaceSystem, STATES } from './surface.js';
import { createCarvers } from './carvers.js';
import { dimensionOf } from './dimensions.js';
import { atLeast } from './version.js';
import { createFlatChunkGenerator } from './flat.js';

/** A data pack's own overworld biome list (dimension/overworld.json with a multi_noise source that lists its biomes) as
 *  { table }, or {} for the game's (no such file, or a preset). */
function packBiomeTable(loader, dim) {
  if (dim.id !== 'overworld') return {};
  let j; try { j = loader.json('minecraft/dimension/overworld.json'); } catch { return {}; }
  const src = j?.generator?.biome_source;
  return src?.type?.replace(/^minecraft:/, '') === 'multi_noise' && Array.isArray(src.biomes) ? { table: parameterListTable(src.biomes) } : {};
}

export function createChunkGenerator(seed, loader, { carvers: doCarvers = true, dimension = 'overworld' } = {}) {
  const dim = dimensionOf(dimension);
  // a superflat world (world preset flat): the loader carries its settings (exact.js packLoader; flat.js flatSettings)
  if (dim.id === 'overworld' && loader.flat) return createFlatChunkGenerator(seed, loader, loader.flat);
  const gen = createGenerator(BigInt(seed), loader, { settings: dim.settings, dimensionType: dim.dimensionType });
  // a single-biome world (world preset single_biome_surface): the loader names the overworld's fixed biome (exact.js packLoader)
  const fixed = dim.id === 'overworld' ? loader.fixedBiome ?? null : null;
  const biomes = createBiomeSource(gen, fixed ? { ...dim.biomeSource, fixed } : { ...dim.biomeSource, ...packBiomeTable(loader, dim) });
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
