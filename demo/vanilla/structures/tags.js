// Tag resolution from data/<ns>/tags/<registry>/<path>.json (nested "#tag" references, {"id", "required"} entries).
export function createTags(loader) {
  const cache = new Map();
  function resolve(registry, id) {
    const key = registry + '|' + id;
    let s = cache.get(key);
    if (s) return s;
    s = new Set();
    cache.set(key, s);
    const [ns, p] = id.includes(':') ? id.split(':') : ['minecraft', id];
    let json;
    try { json = loader.json(`${ns}/tags/${registry}/${p}.json`); } catch { return s; }
    for (let v of json.values) {
      if (typeof v === 'object') v = v.id;
      if (v.startsWith('#')) for (const x of resolve(registry, v.slice(1))) s.add(x);
      else s.add(v.includes(':') ? v : 'minecraft:' + v);
    }
    return s;
  }
  // HolderSet<Biome> as written in JSON: "#tag", "minecraft:id" or a list of ids
  function biomeSet(spec) {
    if (Array.isArray(spec)) return new Set(spec);
    if (spec.startsWith('#')) return resolve('worldgen/biome', spec.slice(1));
    return new Set([spec]);
  }
  return { resolve, biomeSet, block: id => resolve('block', id) };
}
