// node bench.mjs [seed] — steady-state fillChunk timing (after a warm-up of 16 chunks).
import { createGenerator } from '../../demo/vanilla/terrain.js';
import { fileLoader } from './loader.mjs';
const t0 = performance.now();
const gen = createGenerator(BigInt(process.argv[2] ?? '20261130'), fileLoader());
const tInit = performance.now() - t0;
let t1 = performance.now(); gen.fillChunk(0, 0); const tFirst = performance.now() - t1;
for (let i = 1; i < 16; i++) gen.fillChunk(i, -i);
const N = 100; t1 = performance.now();
for (let i = 0; i < N; i++) gen.fillChunk(50 + (i % 10), 30 + Math.floor(i / 10));
console.log(`init ${tInit.toFixed(0)} ms, first chunk ${tFirst.toFixed(0)} ms, steady ${((performance.now() - t1) / N).toFixed(1)} ms/chunk`);
