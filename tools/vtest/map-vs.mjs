// node tools/vtest/map-vs.mjs <old demo dir> [seed] [tiles] — 2D map tiles from this demo/ against another copy (e.g. origin/main's,
// git archive), interleaved tile by tile after a warm-up: the median ms of a whole tile (heights + biomes + pixels) per level,
// and this copy's biomes alone (biomeIdsMany on the tile's quarts). Medians, so a busy machine skews them less.
import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
import { toolsPath } from './tools-dir.mjs';
const oldDir = process.argv[2]; if (!oldDir) throw new Error('usage: map-vs.mjs <old demo dir> [seed] [tiles]');
const NEW = await import('../../demo/exact.js'), OLD = await import(pathToFileURL(path.resolve(oldDir, 'exact.js')).href);
const root = toolsPath(process.env.DATA ?? 'vanilla'), files = new Map();
(function walk(d) { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { const p = d + '/' + e.name; if (e.isDirectory()) walk(p); else files.set(p, new Uint8Array(fs.readFileSync(path.join(root, p)))); } })('data');
const seed = process.argv[3] ?? '4726041011110605446', T = Number(process.argv[4] ?? 24), S = 64;
const mk = M => new M.ExactWorld(seed, M.packWorldgen(files), null, { features: false, structures: false, persist: false });
const wo = mk(OLD), wn = mk(NEW);
const med = a => { const b = [...a].sort((x, y) => x - y); return b[b.length >> 1]; };
for (let k = 0; k < 6; k++) { wo.biomeTile(k, 77, 16, S); wn.biomeTile(k, 77, 16, S); }
for (const bpp of [4, 16, 64, 256, 4096]) {
    const to = [], tn = [], tb = [];
    for (let k = 0; k < T; k++) {
        const tx = (k * 7) % 31 - 15, tz = (k * 11) % 29 - 14 + bpp;
        let t = performance.now(); wo.biomeTile(tx, tz, bpp, S); to.push(performance.now() - t);
        t = performance.now(); const r = wn.biomeTile(tx + 500, tz, bpp, S); tn.push(performance.now() - t);
        // biomes alone, on that tile's quarts (heights already known)
        const x0 = (tx + 500) * S * bpp, z0 = tz * S * bpp, HG = 9, H = r.heights, n = S * S, QX = new Int32Array(n), QY = new Int32Array(n), QZ = new Int32Array(n);
        for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
            const fx = Math.min(HG - 1.001, i / 8), fz = Math.min(HG - 1.001, j / 8), a = Math.floor(fx), b = Math.floor(fz), u = fx - a, w = fz - b;
            const h = (H[b * HG + a] * (1 - u) + H[b * HG + a + 1] * u) * (1 - w) + (H[(b + 1) * HG + a] * (1 - u) + H[(b + 1) * HG + a + 1] * u) * w, p = j * S + i;
            QX[p] = (x0 + i * bpp) >> 2; QY[p] = Math.floor(Math.max(h, 63)) >> 2; QZ[p] = (z0 + j * bpp) >> 2;
        }
        t = performance.now(); wn.bs.biomeIdsMany(QX, QY, QZ, n, new Int32Array(n), S); tb.push(performance.now() - t);
    }
    console.log(`bpp ${String(bpp).padStart(4)}: tile old ${med(to).toFixed(2)} ms · new ${med(tn).toFixed(2)} ms (${(med(to) / med(tn)).toFixed(2)}x) · new biomes alone ${med(tb).toFixed(2)} ms`);
}
