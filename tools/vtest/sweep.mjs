// node sweep.mjs <seed> <areas file> [labels…] — per-area accuracy vs server reference worlds made by
//   refgen-features.mjs <seed> sweep-terrain features,structures <rects>   (terrain + surface + carvers only)
//   refgen-features.mjs <seed> sweep none <rects>                           (full pipeline, tick-frozen)
// Prints a markdown table: terrain/surface/carvers block match (surface-diff.mjs), full pipeline block match and feature
// blocks reproduced (feature-diff.mjs --structures), plus the biomes of each area. --json=<file> also writes the rows.
import { execFileSync } from 'node:child_process'; import fs from 'node:fs';
import { createChunkGenerator } from '../../demo/vanilla/chunkgen.js';
import { fileLoader } from './loader.mjs';
const args = process.argv.slice(2), opts = Object.fromEntries(args.filter(a => a.startsWith('--')).map(a => a.slice(2).split('=')));
const [seed, file] = args.filter(a => !a.startsWith('--'));
const rects = fs.readFileSync(new URL(file, import.meta.url), 'utf8').trim().split(/\s+/);
const cg = createChunkGenerator(seed, fileLoader());
const run = (script, a) => execFileSync(process.execPath, [script, ...a], { cwd: new URL('.', import.meta.url), maxBuffer: 1 << 28 }).toString();
const pct = (s, re) => { const m = re.exec(s); return m ? m : null; };
const rows = [];
console.log(`| area (chunks) | block x, z | biomes | terrain+surface+carvers | full pipeline | feature blocks reproduced |`);
console.log(`|---|---|---|---|---|---|`);
for (const r of rects) {
  const [x0, z0, x1, z1] = r.split(',').map(Number), cx = (x0 + x1) >> 1, cz = (z0 + z1) >> 1;
  const bio = new Map();
  for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) { const b = cg.biomes.getNoiseBiome(x * 4 + 2, 16, z * 4 + 2).slice(10); bio.set(b, (bio.get(b) ?? 0) + 1); }
  const biomes = [...bio].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([b]) => b).join(', ');
  const t = run('surface-diff.mjs', [seed, 'sweep-terrain', 'carvers', r]), f = run('feature-diff.mjs', [seed, 'sweep', r, '--structures']);
  const tm = pct(t, /blocks: (\d+)\/(\d+) exact = ([\d.]+)%/), fm = pct(f, /blocks: (\d+)\/(\d+) exact = ([\d.]+)%/), fe = pct(f, /feature blocks \(ref != no-features\): (\d+), reproduced (\d+) = ([\d.]+)%/);
  const row = { rect: r, x: cx * 16 + 8, z: cz * 16 + 8, biomes, terrain: tm && +tm[3], terrainDiff: tm && tm[2] - tm[1], full: fm && +fm[3], fullDiff: fm && fm[2] - fm[1], feat: fe && +fe[3], featBlocks: fe && +fe[1],
    topTerrain: t.split('\n').filter(l => /<-ours-/.test(l)).slice(0, 3).map(l => l.trim()), topFull: f.split('\n').filter(l => /<-ours-/.test(l)).slice(0, 3).map(l => l.trim()) };
  rows.push(row);
  console.log(`| ${r} | ${row.x}, ${row.z} | ${biomes} | ${row.terrain?.toFixed(5)}% (${row.terrainDiff} differ) | ${row.full?.toFixed(3)}% | ${row.feat?.toFixed(2)}% of ${row.featBlocks} |`);
}
if (opts.json) fs.writeFileSync(opts.json, JSON.stringify(rows, null, 1));
