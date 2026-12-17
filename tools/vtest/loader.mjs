// Node-side worldgen data loader for tests: json("minecraft/worldgen/...json") from tools/vanilla/data.
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { toolsUrl } from './tools-dir.mjs';
import { flatSettings } from '../../demo/vanilla/flat.js';
import { legacyLoader } from '../../demo/vanilla/legacy/data.js';
import { parseFlatString, flatLinkSettings } from '../../demo/flat-string.js';
import { flatParams, flatSpecOf } from '../../demo/exact.js';
export function fileLoader(root = toolsUrl('vanilla/data/')) {
  const cache = new Map();
  const loader = {
    // FIXED_BIOME=desert: a Single Biome world (the Explorer's exact.js packLoader sets the same; vanilla/chunkgen.js reads it)
    fixedBiome: process.env.FIXED_BIOME ? 'minecraft:' + process.env.FIXED_BIOME.replace(/^minecraft:/, '') : undefined,
    json(path) {
      let v = cache.get(path);
      if (v === undefined) {
        // DATA_OVERLAY=<datapack dir>[;<dir>…]: data packs over the game's data, in load order (the last wins), as the server
        // loads them: a file replaces the one before, except tags, whose values add up unless a pack says "replace": true
        const packs = (process.env.DATA_OVERLAY ?? '').split(';').filter(Boolean).map(d => `${d}/data/${path}`).filter(f => fs.existsSync(f));
        const base = new URL(path, root), read = f => JSON.parse(fs.readFileSync(f, 'utf8'));
        if (/^[^/]+\/tags\//.test(path)) {
          let values = fs.existsSync(base) ? read(base).values : null;
          for (const f of packs) { const t = read(f); values = t.replace || !values ? [...t.values] : [...values, ...t.values]; }
          if (!values) throw new Error('not found: ' + path);
          v = { values };
        } else v = read(packs.length ? packs.at(-1) : base);
        cache.set(path, v);
      }
      return v;
    },
    // file('minecraft/structure/x.nbt') → the file a non-JSON resource is read from: the last pack that has it, else the game's
    file(rel) {
      const packs = (process.env.DATA_OVERLAY ?? '').split(';').filter(Boolean).map(d => path.join(d, 'data', rel)).filter(f => fs.existsSync(f));
      return packs.length ? packs.at(-1) : new URL(rel, root);
    },
    // ids('worldgen/structure_set') → every id of that registry in the game's data and the packs (any order; ids.js sorts)
    ids(kind) {
      const out = new Set();
      for (const d of [fileURLToPath(root), ...(process.env.DATA_OVERLAY ?? '').split(';').filter(Boolean).map(p => path.join(p, 'data'))]) {
        if (!fs.existsSync(d)) continue;
        for (const ns of fs.readdirSync(d)) {
          const dir = path.join(d, ns, kind);
          if (!fs.existsSync(dir)) continue;
          for (const f of fs.readdirSync(dir, { recursive: true })) if (f.endsWith('.json')) out.add(`${ns}:${f.split(path.sep).join('/').slice(0, -5)}`);
        }
      }
      return [...out];
    },
  };
  // FLAT=1: a Superflat world with the world preset's settings; FLAT=<flat_level_generator_preset>, e.g. FLAT=snowy_kingdom
  // (the server: level-type=minecraft:flat, and that preset's settings as generator-settings)
  if (process.env.FLAT) loader.flat = flatSettings(loader, process.env.FLAT === '1' ? null : { preset: process.env.FLAT });
  // FLAT_STRING=<the game's Superflat string>: that string pasted into a new Superflat world (the world type's own structures,
  // no features or lakes), read as the Explorer does: demo/flat-string.js, then its #layers=…&biome=… link (exact.js)
  if (process.env.FLAT_STRING) loader.flat = flatSettings(loader, flatStringSpec(loader, process.env.FLAT_STRING));
  // data from before 26.3 (surface_rule in the noise settings): read through demo/vanilla/legacy/data.js (block states as 26.3
  // writes them); VERSION=<game version> names it exactly (the data alone reads as 26.2)
  let legacy = false;
  try { legacy = loader.json('minecraft/worldgen/noise_settings/overworld.json').surface_rule !== undefined; } catch { /* no data */ }
  if (legacy) { const L = legacyLoader(loader); L.version = process.env.VERSION; return L; }
  return loader;
}

/** The superflat spec the Explorer's link holds for a pasted string (refgen-features.mjs FLAT_STRING makes the server's world). */
export function flatStringSpec(loader, text) {
  const p = parseFlatString(text);
  if (p.gameDefault) throw new Error('the game ignores this string: ' + p.problems.map(q => q.text).join(' '));
  return flatSpecOf(new URLSearchParams(flatParams({ settings: flatLinkSettings(p, flatSettings(loader)) }).slice(1)));
}
