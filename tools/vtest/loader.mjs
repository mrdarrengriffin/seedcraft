// Node-side worldgen data loader for tests: json("minecraft/worldgen/...json") from tools/vanilla/data.
import fs from 'node:fs';
import { toolsUrl } from './tools-dir.mjs';
import { flatSettings } from '../../demo/vanilla/flat.js';
export function fileLoader(root = toolsUrl('vanilla/data/')) {
  const cache = new Map();
  const loader = {
    // FIXED_BIOME=desert: a Single Biome world (the Explorer's exact.js packLoader sets the same; vanilla/chunkgen.js reads it)
    fixedBiome: process.env.FIXED_BIOME ? 'minecraft:' + process.env.FIXED_BIOME.replace(/^minecraft:/, '') : undefined,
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
  // FLAT=1: a Superflat world with the world preset's settings; FLAT=<flat_level_generator_preset>, e.g. FLAT=snowy_kingdom
  // (the server: level-type=minecraft:flat, and that preset's settings as generator-settings)
  if (process.env.FLAT) loader.flat = flatSettings(loader, process.env.FLAT === '1' ? null : { preset: process.env.FLAT });
  return loader;
}
