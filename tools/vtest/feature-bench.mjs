// node feature-bench.mjs [seed] [cx0] [cz0] [n] — steady-state ms per final (decorated) chunk in shared mode, requesting an n×n block
// x-major (includes the amortised no-features generation of the extra ring of neighbour chunks).
import { createChunkGenerator } from '../../demo/vanilla/chunkgen.js';
import { createDecorator } from '../../demo/vanilla/decorate.js';
import { fileLoader } from './loader.mjs';
const [seed = '20261130', x0 = '200', z0 = '200', n = '10'] = process.argv.slice(2);
const loader = fileLoader(), cg = createChunkGenerator(seed, loader), d = createDecorator(cg, loader);
d.decorateChunk(+x0 - 40, +z0 - 40);   // warm-up (JIT, data compile)
const t = performance.now();
for (let x = +x0; x < +x0 + +n; x++) for (let z = +z0; z < +z0 + +n; z++) d.decorateChunk(x, z);
const ms = performance.now() - t;
console.log(`${n}x${n} final chunks: ${(ms / (n * n)).toFixed(1)} ms/chunk (${d.stats.decorations} decorations, ${(d.stats.decoMs / d.stats.decorations).toFixed(1)} ms each)`);
