// The game versions this port generates exactly, and the version-dependent bits that live in the game's code rather
// than in its data (the data itself — density functions, features, structures — is read as loaded).
//
//   import { detectWorldgenVersion, useWorldgenVersion, msin, mcos } from './version.js';
//   const v = detectWorldgenVersion(loader);   // '26.3' | '26.4'
//   useWorldgenVersion(v);                     // done by createGenerator (terrain.js): Mth.sin/cos tables follow it
//
// A JS realm (the page's worker, a Node test) generates one game version at a time: createGenerator switches the
// module-level Mth behaviour to the version of the data it was given.
//
// 26.4 (checked against 26.4-pre-2) changes, in code:
//  * Mth.sin/cos round to the nearest table entry (and are odd/even-symmetric), the table has exact 0/±1 at the quadrants.
//  * Terrain is one pass (ChunkTerrainBuilder): the carving mask is built first, then each column gets its noise blocks,
//    material rules and carving together (surface.js buildTerrain264).
//  * Stored chunk biomes are the zoomed per-block biomes (the same values BiomeManager.getBiome gave before).
//  * The overworld biome table gains ice_caves (biome-parameters.js PATCHES).

export const WORLDGEN_VERSIONS = ['26.3', '26.4'];
/** Feature types the port places (= features/index.js FEATURE_TYPES; kept here so the page can check game data without
 *  loading the feature code). Data with any other type isn't generated exactly. */
export const SUPPORTED_FEATURE_TYPES = new Set(['bamboo', 'block_blob', 'block_column', 'block_pile', 'blue_ice', 'chorus_plant', 'coral_claw', 'coral_tree',
  'crevasse', 'delta_feature', 'disk', 'end_gateway', 'end_island', 'end_platform', 'end_spike', 'fallen_tree', 'fossil', 'freeze_top_layer', 'geode',
  'huge_brown_mushroom', 'huge_fungus', 'huge_red_mushroom', 'iceberg', 'lake', 'large_dripstone', 'large_speleothem', 'monster_room', 'multiface_growth',
  'netherrack_replace_blobs', 'no_op', 'ore', 'overlay', 'projected_random_patchy_square', 'random_boolean_selector', 'random_neighbor_spread',
  'random_selector', 'root_system', 'scattered_ore', 'sculk_patch', 'sequence', 'simple_block', 'simple_random_selector', 'single_block_pillar',
  'speleothem', 'speleothem_cluster', 'spike', 'spring_feature', 'stepped_column_cluster', 'template', 'tree', 'underwater_magma', 'vegetation_patch',
  'vines', 'waterlogged_vegetation_patch', 'weighted_random_selector']);
/** Feature types in the data that world generation never places (spawn bonus chest, End podium/exit, superflat void start). */
export const NON_WORLDGEN_FEATURE_TYPES = new Set(['bonus_chest', 'end_podium', 'void_start_platform']);

/** The game version whose world generator matches the loaded worldgen data. In 26.4 noise settings no longer have a
 *  `default_block` (the material rules end in a block rule instead) and density functions use `upscale`. */
export function detectWorldgenVersion(loader) {
  let s = null;
  try { s = loader.json('minecraft/worldgen/noise_settings/overworld.json'); } catch { s = null; }
  if (!s) return '26.3';
  return s.default_block === undefined ? '26.4' : '26.3';
}
export const atLeast = (v, w) => { const [a, b] = v.split('.').map(Number), [c, d] = w.split('.').map(Number); return a !== c ? a > c : b >= d; };

// ---- Mth.sin / Mth.cos (65536-entry float table)
const K = 10430.378350470453;
const SIN_263 = new Float32Array(65536), SIN_264 = new Float32Array(65536);
for (let i = 0; i < 65536; i++) SIN_263[i] = SIN_264[i] = Math.sin(i / K);
SIN_264[0] = 0; SIN_264[16384] = 1; SIN_264[32768] = 0; SIN_264[49152] = -1;
const sin263 = v => SIN_263[Math.trunc(v * K) & 65535];
const cos263 = v => SIN_263[Math.trunc(v * K + 16384.0) & 65535];
const sin264 = v => (v >= 0.0 ? SIN_264[Math.trunc(v * K + 0.5) & 65535] : -SIN_264[Math.trunc(-v * K + 0.5) & 65535]);
const cos264 = v => (v >= 0.0 ? SIN_264[Math.trunc(v * K + 16384.0 + 0.5) & 65535] : SIN_264[Math.trunc(-v * K + 16384.0 + 0.5) & 65535]);

let current = '26.3', sinF = sin263, cosF = cos263;
export function useWorldgenVersion(v) {
  current = v;
  const n = atLeast(v, '26.4');
  sinF = n ? sin264 : sin263; cosF = n ? cos264 : cos263;
}
export const worldgenVersion = () => current;
/** Mth.sin / Mth.cos of the current worldgen version (float results). */
export const msin = v => sinF(v);
export const mcos = v => cosF(v);
