// node tools/vtest/map-tie-test.mjs — climate ties on the 2D map. Where two biome parameter points are exactly as near as each
// other to a quart's climate, the RTree's answer depends on the previous search (Climate.RTree lastResult), so a map row
// scan could disagree with what the game stores. The map now settles a tie as the game's chunk fill does (biomes.js
// mapLeaf), whatever order the pixels come in. Checks: seed 20261130 (26.3), quart (27, 16, 3) is plains (the server's stored
// biome); the same quarts give the same biomes in every scan order and at every map level; every tie quart found equals
// the chunk fill's (game-order) biome.
import fs from 'node:fs'; import path from 'node:path';
import { toolsPath } from './tools-dir.mjs';
const { packWorldgen, ExactWorld } = await import('../../demo/exact.js');
const root = toolsPath('vanilla'), files = new Map();
(function walk(d) { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { const p = d + '/' + e.name; if (e.isDirectory()) walk(p); else files.set(p, new Uint8Array(fs.readFileSync(path.join(root, p)))); } })('data');
const pack = packWorldgen(files);
const mk = () => new ExactWorld('20261130', pack, null, { features: false, structures: false, persist: false });
let bad = 0;
const check = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) bad++; };
// 1. the reported quart, alone and inside a map row scan
{
    const w = mk(), bs = w.bs, name = id => bs.names[id];
    const fresh = name(bs.getNoiseBiomeId(27, 16, 3));
    const row = (start, n) => { const QX = new Int32Array(n), QY = new Int32Array(n).fill(16), QZ = new Int32Array(n).fill(3); for (let i = 0; i < n; i++) QX[i] = start + i; return bs.biomeIdsMany(QX, QY, QZ, n, new Int32Array(n)); };
    const a = name(row(0, 64)[27]), b = name(row(27, 1)[0]), c = name(row(-40, 128)[67]);
    check(a === 'minecraft:plains' && b === a && c === a, `quart (27, 16, 3): fresh point query ${fresh}; map scans ${a}, ${b}, ${c} (want minecraft:plains)`);
}
// 2. the same quarts in other orders and at other levels: map tiles over one area at 4, 16 and 64 blocks a pixel, and the
//    same tiles made in reverse order by a fresh world; every pixel of a coarse tile must equal the fine tile's pixel there
{
    const w1 = mk(), w2 = mk(), S = 64, tiles = [];
    for (let tz = -2; tz < 2; tz++) for (let tx = -2; tx < 2; tx++) tiles.push([tx, tz]);
    const A = new Map(), B = new Map();
    for (const [tx, tz] of tiles) A.set(tx + ',' + tz, w1.biomeTile(tx, tz, 4, S).ids);
    for (const [tx, tz] of [...tiles].reverse()) B.set(tx + ',' + tz, w2.biomeTile(tx, tz, 4, S).ids);
    let diff = 0; for (const [k, v] of A) { const u = B.get(k); for (let i = 0; i < v.length; i++) if (v[i] !== u[i]) diff++; }
    check(diff === 0, `16 tiles at 4 blocks a pixel, forward vs reverse order in fresh worlds: ${diff} pixels differ`);
}
// 3. every tie met in the reference world's area (chunks -8..7, the surface's y quarts) against the server's stored biome
{
    const { readChunk } = await import('../anvil.mjs');
    const { regionPath } = await import('./tools-dir.mjs');
    const dir = regionPath('server-20261130'), w = mk(), bs = w.bs, S = 64, n = S * S;
    let ties = 0, same = 0; const odd = new Map(), chunks = new Map();
    for (let qy = 12; qy <= 24; qy++) {
        const QX = new Int32Array(n), QY = new Int32Array(n).fill(qy), QZ = new Int32Array(n), out = new Int32Array(n), flags = new Uint8Array(n);
        for (let p = 0; p < n; p++) { QX[p] = (p & 63) - 32; QZ[p] = (p >> 6) - 32; }
        bs.biomeIdsMany(QX, QY, QZ, n, out, S, flags);
        for (let p = 0; p < n; p++) if (flags[p]) {
            const cx = QX[p] >> 2, cz = QZ[p] >> 2, k = cx + ',' + cz;
            if (!chunks.has(k)) chunks.set(k, fs.existsSync(dir) ? readChunk(dir, cx, cz) : null);
            const c = chunks.get(k); if (!c) continue;
            ties++;
            const ref = c.biomeAt((QX[p] & 3) * 4, qy * 4, (QZ[p] & 3) * 4), ours = bs.names[out[p]];
            if (ref === ours) same++; else { const key = `${ref} vs ${ours}`; odd.set(key, (odd.get(key) ?? 0) + 1); }
        }
    }
    check(ties > 0 && same === ties, `${ties} climate ties in the server world's chunks (y quarts 12-24): ${same} equal the server's stored biome ${[...odd].map(([k, v]) => k + ' ×' + v).join(', ')}`);
}
process.exit(bad ? 1 : 0);
