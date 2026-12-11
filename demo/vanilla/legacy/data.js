// Reading pre-26.3 worldgen data with the 26.3 code where the two only differ in how the data is written.
//
//   const L = legacyLoader(loader);   // same interface: L.json(path)
//
// Block states: before 26.3 a state is {"Name": …, "Properties": {…}}; 26.3 writes {"id": …, "properties": {…}} (or the bare
// id). Structures, template pools and processor lists are otherwise read as they are. Noise settings, density functions,
// noise, biomes and carvers are passed through untouched (the legacy generator reads them in their own form).

const UNTOUCHED = /\/worldgen\/(noise_settings|density_function|noise|configured_carver|biome|world_preset|flat_level_generator_preset)\//;

/** {Name, Properties} block states → {id, properties}, everywhere in a JSON value (a new value; the input is kept). */
export function modernStates(v) {
  if (Array.isArray(v)) return v.map(modernStates);
  if (!v || typeof v !== 'object') return v;
  const keys = Object.keys(v);
  if (typeof v.Name === 'string' && keys.every(k => k === 'Name' || k === 'Properties'))
    return v.Properties ? { id: v.Name, properties: { ...v.Properties } } : { id: v.Name };
  const o = {};
  for (const k of keys) o[k] = modernStates(v[k]);
  return o;
}

/** Configured features: {type, config: {…}} → {type, …} (26.3 writes a feature's fields next to its type), nested ones too
 *  (inline features of placed features, selectors, patches…). */
export function modernFeatures(v) {
  if (Array.isArray(v)) return v.map(modernFeatures);
  if (!v || typeof v !== 'object') return v;
  const o = {};
  for (const k of Object.keys(v)) o[k] = modernFeatures(v[k]);
  // placement: random_offset (xz_spread, y_spread; sampled x, y, z) is 26.3's offset
  if (o.type === 'minecraft:random_offset') return { type: 'minecraft:offset', x: o.xz_spread, y: o.y_spread, z: o.xz_spread };
  // before 26.2 the speleothem features were dripstone's own (the same code, its blocks fixed): written as 26.2 has them
  const DRIP = { base_block: { id: 'minecraft:dripstone_block' }, pointed_block: { id: 'minecraft:pointed_dripstone', properties: { thickness: 'tip', vertical_direction: 'up', waterlogged: 'false' } },
    replaceable_blocks: '#minecraft:dripstone_replaceable_blocks' };
  if (o.type === 'minecraft:pointed_dripstone' && o.config) {
    const c = o.config;
    return { type: 'minecraft:speleothem', ...DRIP, chance_of_taller_generation: c.chance_of_taller_dripstone, chance_of_directional_spread: c.chance_of_directional_spread,
      chance_of_spread_radius2: c.chance_of_spread_radius2, chance_of_spread_radius3: c.chance_of_spread_radius3 };
  }
  // before 26.2 the lake's checks were code (the tags), and so was large dripstone's replaceable set
  if (o.type === 'minecraft:lake' && o.config && !o.config.can_place_feature) return { type: o.type, can_place_feature: { type: 'minecraft:true' },
    can_replace_with_air_or_fluid: { type: 'minecraft:not', predicate: { type: 'minecraft:matching_block_tag', tag: 'minecraft:features_cannot_replace' } },
    can_replace_with_barrier: { type: 'minecraft:not', predicate: { type: 'minecraft:matching_block_tag', tag: 'minecraft:lava_pool_stone_cannot_replace' } }, ...o.config };
  if (o.type === 'minecraft:large_dripstone' && o.config && !o.config.replaceable_blocks) return { type: o.type, replaceable_blocks: DRIP.replaceable_blocks, ...o.config };
  if (o.type === 'minecraft:dripstone_cluster' && o.config) {
    const { chance_of_dripstone_column_at_max_distance_from_center: a, max_distance_from_edge_affecting_chance_of_dripstone_column: b, dripstone_block_layer_thickness: t, ...rest } = o.config;
    return { type: 'minecraft:speleothem_cluster', ...DRIP, ...rest, chance_of_speleothem_at_max_distance_from_center: a,
      max_distance_from_edge_affecting_chance_of_speleothem: b, speleothem_block_layer_thickness: t };
  }
  if (typeof o.type === 'string' && o.config && typeof o.config === 'object' && !Array.isArray(o.config) && Object.keys(o).length === 2) {
    const { config, ...rest } = o;
    return { ...rest, ...config };
  }
  return o;
}

export function legacyLoader(loader) {
  if (loader.legacyData) return loader;
  const cache = new Map();
  const L = Object.create(loader);
  L.legacyData = true;
  L.json = path => {
    let v = cache.get(path);
    if (v === undefined) {
      // 26.3 renamed the configured feature and carver registries' folders
      const src = path.replace('/worldgen/feature/', '/worldgen/configured_feature/');
      try { v = loader.json(src); }
      catch (e) {
        // a biome later versions added (biome ids are shared by every version's table): never generated, so an empty one
        if (/\/worldgen\/biome\//.test('/' + path)) v = { temperature: 0.5, downfall: 0.5, has_precipitation: true, features: [], carvers: [], missing: true };
        else throw e;
      }
      if (!UNTOUCHED.test('/' + path)) v = modernStates(v);
      if (/\/worldgen\/(feature|placed_feature)\//.test('/' + path)) v = modernFeatures(v);
      cache.set(path, v);
    }
    return v;
  };
  return L;
}
