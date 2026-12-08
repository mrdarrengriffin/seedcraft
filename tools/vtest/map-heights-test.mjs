// node tools/vtest/map-heights-test.mjs [seed] — a map height column's value doesn't depend on the grid it is worked out in
// (exact.js gridHeights caches columns between tiles and levels on that): 9x9 grids at 32 blocks against 3x3 grids at 128,
// shifted grids and single columns, bit for bit; and gridHeights through its cache against heights().
import fs from 'node:fs'; import path from 'node:path';
import { toolsPath } from './tools-dir.mjs';
const { packWorldgen, ExactWorld } = await import('../../demo/exact.js');
const root = toolsPath('vanilla'), files = new Map();
(function walk(d) { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { const p = d + '/' + e.name; if (e.isDirectory()) walk(p); else files.set(p, new Uint8Array(fs.readFileSync(path.join(root, p)))); } })('data');
let diff = 0, n = 0;
for (const dim of ['overworld', 'nether']) {
    const w = new ExactWorld(process.argv[2] ?? '20261130', packWorldgen(files), null, { features: false, structures: false, persist: false, dim });
    for (let k = 0; k < 6; k++) {
        const x0 = k * 2048 - 4096, z0 = -k * 1536;
        const fine = w.heights(x0, z0, 9, 9, 32), coarse = w.heights(x0, z0, 3, 3, 128);
        for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) { n++; if (!Object.is(fine[j * 4 * 9 + i * 4], coarse[j * 3 + i])) diff++; }
        for (let j = 0; j < 9; j += 2) for (let i = 0; i < 9; i += 3) { n++; if (!Object.is(w.heights(x0 + i * 32, z0 + j * 32, 1, 1, 32)[0], fine[j * 9 + i])) diff++; }
        const off = w.heights(x0 + 64, z0 + 96, 9, 9, 32);
        for (let j = 0; j + 3 < 9; j++) for (let i = 0; i + 2 < 9; i++) { n++; if (!Object.is(off[j * 9 + i], fine[(j + 3) * 9 + i + 2])) diff++; }
        // through the cache: a grid overlapping cached columns
        w.gridHeights(x0, z0, 9, 32);
        const g = w.gridHeights(x0 + 128, z0 - 64, 9, 32), h = w.heights(x0 + 128, z0 - 64, 9, 9, 32);
        for (let p = 0; p < 81; p++) { n++; if (!Object.is(g[p], h[p])) diff++; }
    }
}
console.log(`${n - diff}/${n} height grid values identical`);
process.exit(diff ? 1 : 0);
