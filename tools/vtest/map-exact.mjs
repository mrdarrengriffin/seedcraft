// node tools/vtest/map-exact.mjs <old demo dir> [seeds] — the 2D map's tiles and point biomes from this demo/ against a frozen
// copy of an older one (e.g. `git archive HEAD demo | tar -x -C /tmp/frozen`, then /tmp/frozen/demo): every tile's biome ids,
// height grid and pixels, and getNoiseBiomeId sequences vs biomeIdsMany, must be identical, except where a quart is a climate
// tie (older copies settled those by scan order). Also times both, interleaved.
//   seeds: comma-separated (default three); world types normal / large_biomes / amplified and the nether are covered too
import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
import { toolsPath } from './tools-dir.mjs';
const oldDir = process.argv[2]; if (!oldDir) throw new Error('usage: map-exact.mjs <old demo dir> [seeds]');
const NEW = await import('../../demo/exact.js'), OLD = await import(pathToFileURL(path.resolve(oldDir, 'exact.js')).href);
const root = toolsPath(process.env.DATA ?? 'vanilla'), files = new Map();   // DATA=mc-26.4/vanilla: 26.4
(function walk(d) { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { const p = d + '/' + e.name; if (e.isDirectory()) walk(p); else files.set(p, new Uint8Array(fs.readFileSync(path.join(root, p)))); } })('data');
const seeds = (process.argv[3] ?? '4726041011110605446,-4172144997902289642,20261130').split(',');
const S = 64, LEVELS = [2, 4, 16, 64, 256, 1024, 4096];
const same = (a, b) => a.length === b.length && Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)) === 0;
let tiles = 0, bad = 0, points = 0, badPts = 0, tieTiles = 0, tiePx = 0, tiePts = 0; const time = {};
const cases = [];
for (const seed of seeds) cases.push({ seed, type: 'normal', dim: 'overworld' });
cases.push({ seed: seeds[0], type: 'large_biomes', dim: 'overworld' }, { seed: seeds[0], type: 'amplified', dim: 'overworld' }, { seed: seeds[0], type: 'normal', dim: 'nether' });
for (const c of cases) {
    const mk = M => { const pack = M.packWorldgen(files); if (c.type !== 'normal') pack.worldType = c.type; return new M.ExactWorld(c.seed, pack, null, { features: false, structures: false, persist: false, dim: c.dim }); };
    const wo = mk(OLD), wn = mk(NEW);
    let k = 0;
    for (const bpp of LEVELS) {
        const nt = c.type === 'normal' && c.dim === 'overworld' ? 6 : 2;
        for (let t = 0; t < nt; t++, k++) {
            const tx = ((k * 7919) % 23) - 11, tz = ((k * 104729) % 19) - 9;
            let t0 = performance.now(); const a = wo.biomeTile(tx, tz, bpp, S); const to = performance.now() - t0;
            t0 = performance.now(); const b = wn.biomeTile(tx, tz, bpp, S); const tn = performance.now() - t0;
            const e = (time[bpp] ??= { o: 0, n: 0 }); e.o += to; e.n += tn;
            tiles++;
            if (same(a.ids, b.ids) && same(a.heights, b.heights) && same(a.px, b.px)) continue;
            // since the climate-tie fix (map-tie-test.mjs) a pixel whose quart is a climate tie may differ: the old map took
            // whatever its scan order gave, the new one the game's stored biome. Anything else is a real difference.
            let real = !same(a.heights, b.heights), nt = 0;
            const x0 = tx * S * bpp, z0 = tz * S * bpp, HG = S / 8 + 1, Hc = b.heights;
            for (let p = 0; p < S * S && !real; p++) {
                if (a.ids[p] === b.ids[p]) { for (let q = 0; q < 4; q++) if (a.px[p * 4 + q] !== b.px[p * 4 + q]) real = true; continue; }
                const i = p % S, j = (p / S) | 0, fx = Math.min(HG - 1.001, i / 8), fz = Math.min(HG - 1.001, j / 8), A = Math.floor(fx), B = Math.floor(fz), u = fx - A, v = fz - B;
                const h = (Hc[B * HG + A] * (1 - u) + Hc[B * HG + A + 1] * u) * (1 - v) + (Hc[(B + 1) * HG + A] * (1 - u) + Hc[(B + 1) * HG + A + 1] * u) * v;
                if (wn.bs.isTieAt((x0 + i * bpp) >> 2, Math.floor(Math.max(h, wn.sea)) >> 2, (z0 + j * bpp) >> 2)) nt++; else real = true;
            }
            if (real) { bad++; console.log(`DIFF ${c.seed} ${c.type} ${c.dim} bpp ${bpp} tile ${tx},${tz}`); } else { tieTiles++; tiePx += nt; }
        }
    }
    // point sequences: scattered quarts (no neighbour hints), in the same order on both sides
    const n = 3000, QX = new Int32Array(n), QY = new Int32Array(n), QZ = new Int32Array(n);
    let r = 12345 + k; const rnd = m => { r = (r * 1103515245 + 12345) & 0x7fffffff; return r % m; };
    for (let p = 0; p < n; p++) { QX[p] = rnd(200000) - 100000; QY[p] = rnd(60) - 16; QZ[p] = rnd(200000) - 100000; }
    const want = Int32Array.from({ length: n }, (_, p) => wo.bs.getNoiseBiomeId(QX[p], QY[p], QZ[p]));
    const got = wn.bs.biomeIdsMany(QX, QY, QZ, n, new Int32Array(n));
    points += n; for (let p = 0; p < n; p++) if (want[p] !== got[p]) { if (wn.bs.isTieAt(QX[p], QY[p], QZ[p])) tiePts++; else badPts++; }
    console.log(`${c.seed} ${c.type} ${c.dim}: ${k} tiles, ${n} points checked`);
}
const { MEMO } = await import('../../demo/vanilla/noise.js');
console.log(`tiles ${tiles - bad}/${tiles} identical (${tieTiles} of them except at ${tiePx} climate-tie pixels) · points ${points - badPts}/${points} identical (${tiePts} of them climate ties settled the game's way) · noise memo misses ${MEMO.misses}`);
for (const [bpp, e] of Object.entries(time)) console.log(`bpp ${bpp.padStart(4)}: old ${(e.o).toFixed(0)} ms, new ${(e.n).toFixed(0)} ms (${(e.o / e.n).toFixed(2)}x)`);
process.exit(bad || badPts ? 1 : 0);
