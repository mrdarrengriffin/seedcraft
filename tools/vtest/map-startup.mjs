// node tools/vtest/map-startup.mjs [seed] — what a worker pays before its first 2D map tile: importing the generator, building
// the world (createChunkGenerator: density functions, biome tree), and the first tiles (JIT warm-up, WebAssembly start)
import fs from 'node:fs'; import path from 'node:path';
import { toolsPath } from './tools-dir.mjs';
const root = toolsPath('vanilla'), files = new Map();
(function walk(d) { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { const p = d + '/' + e.name; if (e.isDirectory()) walk(p); else files.set(p, new Uint8Array(fs.readFileSync(path.join(root, p)))); } })('data');
let t = performance.now();
const { packWorldgen, ExactWorld } = await import('../../demo/exact.js');
const { createBiomeSource, overworldTable } = await import('../../demo/vanilla/biomes.js');
const tImport = performance.now() - t;
t = performance.now(); const pack = packWorldgen(files); const tPack = performance.now() - t;
t = performance.now();
const w = new ExactWorld(process.argv[2] ?? '4726041011110605446', pack, null, { features: false, structures: false, persist: false });
const tWorld = performance.now() - t;
const tiles = [];
for (let k = 0; k < 6; k++) { t = performance.now(); w.biomeTile(k, 3, 4, 64); tiles.push((performance.now() - t).toFixed(1)); }
// the biome tree again, for a fresh parameter table object (the module keeps one per table: this one is built from scratch)
const T = overworldTable(w.gen.version), T2 = { ...T };
t = performance.now(); createBiomeSource(w.gen, { table: T2 }); const tTree = performance.now() - t;
console.log(`import ${tImport.toFixed(0)} ms · pack ${tPack.toFixed(0)} · ExactWorld ${tWorld.toFixed(0)} (generator ${w.initMs.toFixed(0)}, of which biome tree ~${tTree.toFixed(0)}) · tiles ${tiles.join(', ')} ms`);
