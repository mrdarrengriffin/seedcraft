// Chunk generation up to (not including) features for the 1.18 – 26.2 world generator: biomes → noise fill (with ore veins)
// → surface rules → carvers. The same interface as ../chunkgen.js createChunkGenerator, which hands older data to this.

import { createLegacyGenerator } from './terrain.js';
import { createLegacySurface } from './surface.js';
import { createLegacyCarvers } from './carvers.js';
import { createBiomeSource } from '../biomes.js';
import { STATES } from '../surface.js';

export function createLegacyChunkGenerator(seed, loader, dim, version, { carvers: doCarvers = true } = {}) {
  const gen = createLegacyGenerator(BigInt(seed), loader, { settings: dim.settings, dimensionType: dim.dimensionType, version });
  const fixed = dim.id === 'overworld' ? loader.fixedBiome ?? null : null;
  const biomes = createBiomeSource(gen, fixed ? { ...dim.biomeSource, fixed } : dim.biomeSource);
  const surface = createLegacySurface(gen, biomes, loader);
  const carvers = createLegacyCarvers(gen, biomes, surface, loader);
  const minY = gen.minY;

  function generateChunkNoFeatures(cx, cz, { beardifier, keepChunk = true } = {}) {
    const chunkBiomes = biomes.chunkBiomes(cx, cz);
    const chunk = surface.newChunk(cx, cz, beardifier ? { beardifier } : {});
    surface.buildSurface(chunk);
    if (doCarvers) carvers.carve(chunk);
    const { blocks } = chunk;
    return {
      cx, cz, minY, height: gen.height, blocks, states: STATES.names, biomes: chunkBiomes, biomeNames: biomes.names, heightmap: chunk.hm,
      blockAt: (x, y, z) => STATES.names[blocks[((y - minY) * 16 + z) * 16 + x]],
      biomeAt: (x, y, z) => biomes.names[chunkBiomes[(((y - minY) >> 2) * 4 + (z >> 2)) * 4 + (x >> 2)]],
      chunk: keepChunk ? chunk : null,
    };
  }
  return { gen, biomes, surface, carvers, generateChunkNoFeatures, STATES, dimension: dim, legacy: true };
}
