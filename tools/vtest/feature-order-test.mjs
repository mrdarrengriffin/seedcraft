// node feature-order-test.mjs — FeatureSorter port vs the game's order (ref/feature-order.txt from `FeatProbe order`)
import fs from 'node:fs';
import { fileLoader } from './loader.mjs';
import { BIOMES } from '../../demo/vanilla/biome-parameters.js';
import { sortFeatures } from '../../demo/vanilla/features/placement.js';
import { refUrl } from './tools-dir.mjs';
const loader = fileLoader();
const lists = BIOMES.map(b => loader.json(`minecraft/worldgen/biome/${b.slice(10)}.json`).features.map(s => s.map(f => f.includes(':') ? f : 'minecraft:' + f)));
const ours = sortFeatures(lists);
const lines = fs.readFileSync(refUrl('feature-order.txt'), 'utf8').split('\n').map(l => l.trim());
const ref = lines.filter(l => /^\d+ \d+ /.test(l)).map(l => l.split(' '));
const refBiomes = lines.find(l => l.startsWith('biomes ')).slice(7).split(',');
let ok = 0, bad = 0;
for (const [s, i, id] of ref) { if (ours[+s]?.[+i] === id) ok++; else if (bad++ < 10) console.log('mismatch', s, i, id, ours[+s]?.[+i]); }
console.log(`feature order: ${ok}/${ref.length} match; biome order ${refBiomes.join() === BIOMES.join() ? 'same' : 'DIFFERENT'}; steps ${ours.length}`);
