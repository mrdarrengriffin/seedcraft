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
