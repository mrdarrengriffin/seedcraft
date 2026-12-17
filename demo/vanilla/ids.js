// Resource ids → paths under data/, in any namespace (data packs add their own: "terralith:foo" → terralith/<kind>/foo.json).
//
//   resPath('minecraft:plains', 'worldgen/biome')   → 'minecraft/worldgen/biome/plains.json'
//   resPath('#c:ores', 'tags/block')                → 'c/tags/block/ores.json'   (a tag's '#' is dropped)
//   resPath('plains', 'worldgen/biome')             → 'minecraft/worldgen/biome/plains.json'   (no namespace: minecraft)

export function resPath(id, kind) {
  const s = String(id).replace(/^#/, ''), i = s.indexOf(':');
  return i < 0 ? `minecraft/${kind}/${s}.json` : `${s.slice(0, i)}/${kind}/${s.slice(i + 1)}.json`;
}

/** Ids in registry order: a data-driven registry registers its entries sorted by file identifier (ResourceManagerRegistryLoadTask),
 *  and Identifier.compareTo compares the path ("worldgen/structure/x.json") first, then the namespace. */
export function registryOrder(ids) {
  const key = id => { const i = id.indexOf(':'); return [id.slice(i + 1) + '.json', id.slice(0, i)]; };
  return [...ids].map(id => [id, key(id)]).sort(([, a], [, b]) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0).map(([id]) => id);
}

/** Every id of a registry in the loader's data ("worldgen/structure_set"), in registry order; null if the loader can't list. */
export function registryIds(loader, kind) {
  return loader.ids ? registryOrder(loader.ids(kind)) : null;
}
