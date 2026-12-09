// Superflat (world preset minecraft:flat): FlatLevelSource and FlatLevelGeneratorSettings, block-exact against the server.
//
//   import { flatSettings, createFlatChunkGenerator } from './flat.js';
//   const s = flatSettings(loader, spec);   // spec: null (the world preset's own settings), {preset: 'minecraft:desert'}
//                                           // (a flat_level_generator_preset) or {settings: {...}} (a save's own settings)
//   const cg = createFlatChunkGenerator(seed, loader, s);   // the same shape as chunkgen.js createChunkGenerator's
//
// The world is its layers from Y -64 up, the same in every column; one biome everywhere (a fixed biome source). Layers that
// don't block motion (snow, air) are left out of the terrain and laid over it at decoration instead, only where it is air
// (FlatLevelGeneratorSettings.adjustGenerationSettings: a fill_layer feature each, in TOP_LAYER_MODIFICATION). The biome's
// own features only with `features`, minus its structure steps; the two lava lakes with `lakes`. Structures: only the sets
// in `structure_overrides` that can occur in the biome; strongholds' rings use seed 0 (ChunkGeneratorStructureState.createForFlat).
// The flat generator's own frame: min Y 0, depth 384, sea level -63 (vertical anchors, structures' sea level).

import { STATES } from './surface.js';
import { createBiomeSource } from './biomes.js';
import { createDensityContext } from './density.js';
import { detectWorldgenVersion, useWorldgenVersion } from './version.js';
import { defaultState } from './block-defaults.js';
import { AIR, SOLID, WATER, LAVA } from './terrain.js';

export const FLAT_MIN_Y = -64, FLAT_HEIGHT = 384, FLAT_SEA = -63;
const ns = id => String(id).includes(':') ? String(id) : 'minecraft:' + id;

/** The settings of a superflat world, normalised: {layers: [{block, height}], biome, features, lakes, structures: [set ids] | null}.
 *  structures null: every structure set (a settings object without structure_overrides). */
export function flatSettings(loader, spec = null) {
  let s;
  if (spec?.settings) s = spec.settings;
  else if (spec?.preset) s = loader.json(`minecraft/worldgen/flat_level_generator_preset/${ns(spec.preset).slice(10)}.json`).settings;
  else s = loader.json('minecraft/worldgen/world_preset/flat.json').dimensions['minecraft:overworld'].generator.settings;
  let structures = null;
  if (s.structure_overrides !== undefined) {
    const list = Array.isArray(s.structure_overrides) ? s.structure_overrides : [s.structure_overrides];
    structures = [];
    for (const e of list) {
      if (String(e).startsWith('#')) {   // a structure set tag
        const t = ns(String(e).slice(1)), j = loader.json(`${t.split(':')[0]}/tags/worldgen/structure_set/${t.split(':')[1]}.json`);
        for (const v of j.values ?? []) structures.push(ns(typeof v === 'string' ? v : v.id));
      } else structures.push(ns(e));
    }
  }
  return {
    layers: (s.layers ?? []).map(l => ({ block: ns(l.block), height: l.height | 0 })),
    biome: ns(s.biome ?? 'minecraft:plains'), features: !!s.features, lakes: !!s.lakes, structures,
  };
}

/** The layer states from Y -64 up (null: a layer left to decoration), the decoration-time fill layers, and the heights. */
export function flatLayers(loader, settings) {
  const all = [];
  for (const l of settings.layers) for (let i = 0; i < l.height; i++) all.push(STATES.id(defaultState(l.block)));
  if (all.length > FLAT_HEIGHT) all.length = FLAT_HEIGHT;
  // (a layer is a block's default state: no waterlogging; the data's block tag, as Heightmap.Types.MOTION_BLOCKING tests)
  const motionBlocks = blockTag(loader, 'minecraft:blocks_motion_in_heightmap'), name = id => STATES.names[id].replace(/\[.*/, '');
  const B = { isAir: id => /^minecraft:(cave_|void_)?air$/.test(name(id)), fluid: id => (name(id) === 'minecraft:water' ? 1 : name(id) === 'minecraft:lava' ? 3 : 0) };
  const motion = id => motionBlocks.has(name(id));
  const terrain = all.map(id => (motion(id) || B.fluid(id) !== 0 ? id : null));
  const fill = [];
  all.forEach((id, i) => { if (terrain[i] === null) fill.push({ height: i, state: id }); });
  // The column the structures see (getBaseColumn / getBaseHeight): every layer. The game leaves layers out of its list only
  // when the decoration list is first worked out; a structure start is usually placed before that (on the server: snowy
  // kingdom's villages stand on the snow layer while their paths, matched to the chunk's own terrain, lie under it). Codes:
  // 0 air, 1 blocks motion, 2 water, 3 lava, 4 anything else that isn't air (a snow layer: in WORLD_SURFACE_WG, not OCEAN_FLOOR_WG).
  const code = id => (B.isAir(id) ? AIR : B.fluid(id) >= 3 ? LAVA : B.fluid(id) ? WATER : motion(id) ? SOLID : 4);
  const column = Uint8Array.from({ length: FLAT_HEIGHT }, (_, y) => (y < all.length ? code(all[y]) : AIR));
  let surface = FLAT_MIN_Y; for (let y = terrain.length - 1; y >= 0; y--) if (terrain[y] !== null && !B.isAir(terrain[y])) { surface = FLAT_MIN_Y + y + 1; break; }
  let solidTop = FLAT_MIN_Y; for (let y = terrain.length - 1; y >= 0; y--) if (column[y] === SOLID) { solidTop = FLAT_MIN_Y + y + 1; break; }
  return { all, terrain, fill, column, surface, solidTop };
}
/** A block tag's blocks (nested tags resolved; optional entries kept only if the block is known), from the data. */
function blockTag(loader, id, out = new Set(), seen = new Set()) {
  if (seen.has(id)) return out;
  seen.add(id);
  const [n, p] = id.split(':'), j = loader.json(`${n}/tags/block/${p}.json`);
  for (const v of j.values ?? []) {
    const e = typeof v === 'string' ? v : v.id;
    if (e.startsWith('#')) blockTag(loader, ns(e.slice(1)), out, seen); else out.add(ns(e));
  }
  return out;
}

/** FlatLevelSource as the rest of the port sees a chunk generator (chunkgen.js createChunkGenerator's shape). */
export function createFlatChunkGenerator(seed, loader, settings = flatSettings(loader)) {
  const version = detectWorldgenVersion(loader);
  useWorldgenVersion(version);
  const L = flatLayers(loader, settings);
  // RandomState for a non-noise generator: the dummy noise settings (not legacy random), the level seed: the same positional
  // random as the overworld's (structures' and decoration regions' randoms come from it)
  const density = createDensityContext(BigInt(seed), loader, { legacyRandom: false });
  const minY = FLAT_MIN_Y, height = FLAT_HEIGHT, top = L.terrain.length;
  // final density for the far view and map heights: solid up to the top of the solid layers
  const finalDensity = {
    sampleVolume(ctx, D, vol) {
      for (let z = 0; z < vol.sizeZ; z++) for (let x = 0; x < vol.sizeX; x++) {
        const o = (x + z * vol.sizeX) * vol.sizeY;
        for (let y = 0; y < vol.sizeY; y++) D[o + y] = (L.solidTop - (vol.minY + y * vol.stepY)) / 8;
      }
    },
    sampleValue(ctx, x, y, z) { return (L.solidTop - y) / 8; },
  };
  const stub = { sampler: null };
  const gen = {
    seed: BigInt(seed), version, flat: settings, layers: L, density, finalDensity,
    router: { temperature: stub, vegetation: stub, continents: stub, erosion: stub, depth: stub, ridges: stub },
    // WorldGenerationContext: min Y max(-64, 0) = 0, height min(384, 384)
    settings: { noise: { min_y: 0, height: FLAT_HEIGHT }, sea_level: FLAT_SEA, default_fluid: { Name: 'minecraft:water' } },
    minY, height, seaLevel: FLAT_SEA, genDepth: FLAT_HEIGHT, noiseMinY: minY, noiseHeight: height,
    // the far view's water level (lod-voxel.js): the top of the water layers, if any
    lodSea: L.column.lastIndexOf(WATER) >= 0 ? minY + L.column.lastIndexOf(WATER) + 1 : -1e9,
    baseColumn: () => L.column,
  };
  const biomes = createBiomeSource(gen, { fixed: settings.biome });
  // the chunk's blocks are the same everywhere: made once
  const proto = new Uint16Array(height * 256);
  for (let y = 0; y < Math.min(top, height); y++) { const id = L.terrain[y]; if (id !== null) proto.fill(id, y * 256, y * 256 + 256); }
  const hm = new Int32Array(256).fill(L.surface);   // WORLD_SURFACE_WG
  function generateChunkNoFeatures(cx, cz) {
    const blocks = proto.slice(), chunkBiomes = biomes.chunkBiomes(cx, cz);
    return {
      cx, cz, minY, height, blocks, states: STATES.names, biomes: chunkBiomes, biomeNames: biomes.names, heightmap: hm.slice(),
      blockAt: (x, y, z) => STATES.names[blocks[((y - minY) * 16 + z) * 16 + x]],
      biomeAt: () => settings.biome, chunk: null,
    };
  }
  return { gen, biomes, surface: null, carvers: null, generateChunkNoFeatures, STATES, dimension: { id: 'overworld', key: 'overworld' }, flat: settings, layers: L };
}
