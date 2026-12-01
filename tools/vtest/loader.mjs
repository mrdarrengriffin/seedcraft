// Node-side worldgen data loader for tests: json("minecraft/worldgen/...json") from tools/vanilla/data.
import fs from 'node:fs';
export function fileLoader(root = new URL('../vanilla/data/', import.meta.url)) {
  const cache = new Map();
  return {
    json(path) {
      let v = cache.get(path);
      if (v === undefined) {
        // DATA_OVERLAY=<datapack dir>: its data/ files win (experiments with a datapack the reference server also loads)
        const o = process.env.DATA_OVERLAY && `${process.env.DATA_OVERLAY}/data/${path}`;
        v = JSON.parse(fs.readFileSync(o && fs.existsSync(o) ? o : new URL(path, root), 'utf8')); cache.set(path, v);
      }
      return v;
    },
  };
}
