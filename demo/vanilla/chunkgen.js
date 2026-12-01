// Minecraft 26.3 overworld chunk generation up to (not including) features: biomes → noise fill → material rules →
// carvers. Block-exact against a server world with features and structures disabled.
//
//   import { createChunkGenerator } from './chunkgen.js';
//   const cg = createChunkGenerator(seed, loader);
//   const c = cg.generateChunkNoFeatures(cx, cz);
//   c.blockAt(x, y, z)  → "minecraft:grass_block[snowy=false]" (chunk-local x/z 0..15, world y)
//   c.blocks            Uint16Array of STATES ids, index ((y - minY) * 16 + z) * 16 + x;  c.states = STATES.names
//   c.biomes            Uint8Array of biome ids per quart, index ((qy - qMinY) * 4 + qz) * 4 + qx; c.biomeNames
//   c.biomeAt(x, y, z)  stored quart biome at a chunk-local block position
//   c.heightmap         Int32Array(256) WORLD_SURFACE_WG first-free y per column (index z * 16 + x)
//   c.chunk             internal ProtoChunk-like object (aquifer, density context) for later stages
//
// Options: { carvers: false } skips carving (compare against a world without carvers);
//          { dimension: 'overworld' | 'nether' | 'end' } picks the noise settings, dimension type and biome source.

import { createGenerator } from './terrain.js';
import { createBiomeSource } from './biomes.js';
import { createSurfaceSystem, STATES } from './surface.js';
import { createCarvers } from './carvers.js';
import { dimensionOf } from './dimensions.js';

export function createChunkGenerator(seed, loader, { carvers: doCarvers = true, dimension = 'overworld' } = {}) {
  const dim = dimensionOf(dimension);
  const gen = createGenerator(BigInt(seed), loader, { settings: dim.settings, dimensionType: dim.dimensionType });
  const biomes = createBiomeSource(gen, dim.biomeSource);
  const surface = createSurfaceSystem(gen, biomes, loader);
  const carvers = createCarvers(gen, biomes, surface, loader);
  const minY = gen.minY;

  function generateChunkNoFeatures(cx, cz, { beardifier, keepChunk = true } = {}) {
    const chunkBiomes = biomes.chunkBiomes(cx, cz);   // ChunkStatus BIOMES (stored biomes; neighbours are filled lazily on demand)
    const chunk = surface.newChunk(cx, cz, beardifier ? { beardifier } : {});
    surface.buildSurface(chunk);
    if (doCarvers) carvers.carve(chunk);
    const { blocks } = chunk;
    const res = {
      cx, cz, minY, height: gen.height, blocks, states: STATES.names, biomes: chunkBiomes, biomeNames: biomes.names, heightmap: chunk.hm,
      blockAt: (x, y, z) => STATES.names[blocks[((y - minY) * 16 + z) * 16 + x]],
      biomeAt: (x, y, z) => biomes.names[chunkBiomes[(((y - minY) >> 2) * 4 + (z >> 2)) * 4 + (x >> 2)]],
      chunk: keepChunk ? chunk : null,
    };
    if (!keepChunk) chunk.ctx.close();
    return res;
  }
  return { gen, biomes, surface, carvers, generateChunkNoFeatures, STATES, dimension: dim };
}
