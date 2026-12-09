// Resource ids → paths under data/, in any namespace (data packs add their own: "terralith:foo" → terralith/<kind>/foo.json).
//
//   resPath('minecraft:plains', 'worldgen/biome')   → 'minecraft/worldgen/biome/plains.json'
//   resPath('#c:ores', 'tags/block')                → 'c/tags/block/ores.json'   (a tag's '#' is dropped)
//   resPath('plains', 'worldgen/biome')             → 'minecraft/worldgen/biome/plains.json'   (no namespace: minecraft)

export function resPath(id, kind) {
  const s = String(id).replace(/^#/, ''), i = s.indexOf(':');
  return i < 0 ? `minecraft/${kind}/${s}.json` : `${s.slice(0, i)}/${kind}/${s.slice(i + 1)}.json`;
}
