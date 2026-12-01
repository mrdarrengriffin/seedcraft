// The three vanilla dimensions (world_preset minecraft:normal) as the generator sees them.
//
//   import { DIMENSIONS, dimensionOf } from './dimensions.js';
//   DIMENSIONS.nether → { id, key, settings, dimensionType, biomeSource, coordinateScale, hasCeiling, … }
//
// key:          the dimension's registry key (region folder world/dimensions/minecraft/<key>)
// settings:     noise_settings id; dimensionType: dimension_type id (chunk min_y / height; null = the noise range)
// biomeSource:  createBiomeSource options (multi_noise + parameter table, or the_end)
// coordinateScale: dimension_type coordinate_scale (overworld x/z = nether x/z * 8)

import { NETHER_TABLE } from './biomes.js';

export const DIMENSIONS = {
  overworld: {
    id: 'overworld', key: 'overworld', settings: 'minecraft:overworld', dimensionType: null,
    biomeSource: { source: 'multi_noise' }, coordinateScale: 1, hasCeiling: false,
  },
  nether: {
    id: 'nether', key: 'the_nether', settings: 'minecraft:nether', dimensionType: 'minecraft:the_nether',
    biomeSource: { source: 'multi_noise', table: NETHER_TABLE }, coordinateScale: 8, hasCeiling: true,
  },
  end: {
    id: 'end', key: 'the_end', settings: 'minecraft:end', dimensionType: 'minecraft:the_end',
    biomeSource: { source: 'the_end' }, coordinateScale: 1, hasCeiling: false,
  },
};
const ALIASES = { overworld: 'overworld', nether: 'nether', the_nether: 'nether', end: 'end', the_end: 'end' };
/** 'nether' | 'the_nether' | 'minecraft:the_nether' | undefined → a DIMENSIONS entry (overworld by default). */
export function dimensionOf(name) {
  const d = ALIASES[String(name ?? 'overworld').replace(/^minecraft:/, '')];
  if (!d) throw new Error('unknown dimension ' + name);
  return DIMENSIONS[d];
}
