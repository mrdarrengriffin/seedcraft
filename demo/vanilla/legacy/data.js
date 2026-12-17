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

const PROVIDERS = new Set(['uniform', 'biased_to_bottom', 'very_biased_to_bottom', 'clamped', 'clamped_normal', 'trapezoid'].map(t => 'minecraft:' + t));

/** Configured features: {type, config: {…}} → {type, …} (26.3 writes a feature's fields next to its type), nested ones too
 *  (inline features of placed features, selectors, patches…). */
export function modernFeatures(v) {
  if (Array.isArray(v)) return v.map(modernFeatures);
  if (!v || typeof v !== 'object') return v;
  const o = {};
  for (const k of Object.keys(v)) o[k] = modernFeatures(v[k]);
  // placement: random_offset (xz_spread, y_spread; sampled x, y, z) is 26.3's offset
  if (o.type === 'minecraft:random_offset') return { type: 'minecraft:offset', x: o.xz_spread, y: o.y_spread, z: o.xz_spread };
  // before 1.20.5 the int and float providers with bounds wrote them in a `value` object
  if (PROVIDERS.has(o.type) && o.value && typeof o.value === 'object' && !Array.isArray(o.value) && Object.keys(o).length === 2) return { type: o.type, ...o.value };
  // before 1.21.2 a placement could read a chunk's carving mask (seagrass_simple: the liquid carvers' blocks); no biome has a
  // liquid carver, so that mask is always empty: no positions, as a count of 0 (which draws no random number)
  if (o.type === 'minecraft:carving_mask') return { type: 'minecraft:count', count: 0 };
  // before 26.2 the speleothem features were dripstone's own (the same code, its blocks fixed): written as 26.2 has them
  const DRIP = { base_block: { id: 'minecraft:dripstone_block' }, pointed_block: { id: 'minecraft:pointed_dripstone', properties: { thickness: 'tip', vertical_direction: 'up', waterlogged: 'false' } },
    replaceable_blocks: '#minecraft:dripstone_replaceable_blocks' };
  if (o.type === 'minecraft:pointed_dripstone' && o.config) {
    const c = o.config;
    return { type: 'minecraft:speleothem', ...DRIP, chance_of_taller_generation: c.chance_of_taller_dripstone, chance_of_directional_spread: c.chance_of_directional_spread,
      chance_of_spread_radius2: c.chance_of_spread_radius2, chance_of_spread_radius3: c.chance_of_spread_radius3 };
  }
  // before 26.1: the forest rock and the ice spike had code of their own, which 26.1 made block_blob and spike (the #dirt tag
  // later became #substrate_overworld)
  const tag = t => ({ type: 'minecraft:matching_block_tag', tag: t }), blocks = b => ({ type: 'minecraft:matching_blocks', blocks: b });
  // trees: dirt_provider and force_dirt (TrunkPlacer.setDirtAt: dirt goes under the trunk unless forced or the block is #dirt
  // other than grass or mycelium) became below_trunk_provider; huge mushrooms' soil check (#dirt, #mushroom_grow_block) and
  // the disk's rule-based provider (no type: it wasn't a dispatched provider) moved into the data too
  if (o.type === 'minecraft:tree' && o.config && o.config.dirt_provider && !o.config.below_trunk_provider) {
    const { dirt_provider: d, force_dirt: force, decorators, ...rest } = o.config;
    const when = { type: 'minecraft:any_of', predicates: [{ type: 'minecraft:not', predicate: tag('minecraft:dirt') }, blocks(['minecraft:grass_block', 'minecraft:mycelium'])] };
    // alter_ground (the podzol under big spruces) replaced only #dirt (Feature.isGrassOrDirt) before 26.1 made the check data
    const alter = x => (x?.type === 'minecraft:alter_ground' && !/rule_based/.test(x.provider?.type ?? '')
      ? { ...x, provider: { type: 'minecraft:rule_based_state_provider', rules: [{ if_true: tag('minecraft:dirt'), then: x.provider }] } } : x);
    return { type: o.type, ...rest, ...(decorators ? { decorators: decorators.map(alter) } : {}),
      below_trunk_provider: force ? d : { type: 'minecraft:rule_based_state_provider', rules: [{ if_true: when, then: d }] } };
  }
  if ((o.type === 'minecraft:huge_red_mushroom' || o.type === 'minecraft:huge_brown_mushroom') && o.config && !o.config.can_place_on)
    return { type: o.type, ...o.config, can_place_on: { type: 'minecraft:any_of', predicates: [tag('minecraft:dirt'), tag('minecraft:mushroom_grow_block')] } };
  if (o.type === 'minecraft:disk' && o.config?.state_provider && !o.config.state_provider.type)
    return { type: o.type, ...o.config, state_provider: { type: 'minecraft:rule_based_state_provider', ...o.config.state_provider } };
  if (o.type === 'minecraft:forest_rock' && o.config)
    return { type: 'minecraft:block_blob', state: o.config.state, can_place_on: { type: 'minecraft:any_of', predicates: [tag('minecraft:dirt'), tag('minecraft:base_stone_overworld')] } };
  if (o.type === 'minecraft:ice_spike' && o.config)
    return { type: 'minecraft:spike', state: { id: 'minecraft:packed_ice' }, can_place_on: blocks('minecraft:snow_block'),
      can_replace: { type: 'minecraft:any_of', predicates: [tag('minecraft:dirt'), blocks('minecraft:snow_block'), blocks('minecraft:ice')] } };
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
