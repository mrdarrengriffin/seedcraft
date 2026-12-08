// node tools/vtest/map-saved-bench.mjs [seed] — a saved 2D map tile's size and the cost of drawing it again from its saved
// bytes (what main.js readSavedTiles does after the IndexedDB read): inflate (DecompressionStream, one per tile as today,
// or all of them in one pass), decodeMapTile (pixels). Memory per tile in the page: bitmap + ids + height grid.
import fs from 'node:fs'; import path from 'node:path';
import { toolsPath } from './tools-dir.mjs';
const { packWorldgen, ExactWorld, decodeMapTile } = await import('../../demo/exact.js');
const root = toolsPath('vanilla'), files = new Map();
(function walk(d) { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { const p = d + '/' + e.name; if (e.isDirectory()) walk(p); else files.set(p, new Uint8Array(fs.readFileSync(path.join(root, p)))); } })('data');
const w = new ExactWorld(process.argv[2] ?? '4726041011110605446', packWorldgen(files), null, { features: false, structures: false, persist: false });
const S = 64, HG = 9, T = 200;
const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
const raw = [], packed = [];
for (let k = 0; k < T; k++) {
    const r = w.biomeTile(k % 20, Math.floor(k / 20), 4, S), b = new Uint8Array(S * S + HG * HG * 4);
    b.set(r.ids); b.set(new Uint8Array(r.heights.buffer), S * S); raw.push(b); packed.push(await pipe(b, new CompressionStream('deflate-raw')));
}
const kb = a => (a.reduce((s, b) => s + b.length, 0) / a.length / 1024).toFixed(2);
console.log(`a saved tile: ${kb(raw)} KB raw, ${kb(packed)} KB deflated`);
for (let rep = 0; rep < 2; rep++) {
    let t = performance.now(); const out = await Promise.all(packed.map(p => pipe(p, new DecompressionStream('deflate-raw')))); const tInf = performance.now() - t;
    t = performance.now(); for (const b of out) decodeMapTile(b, S, 'overworld', 4); const tDec = performance.now() - t;
    console.log(`${T} tiles: inflate ${tInf.toFixed(1)} ms (${(tInf / T * 1000).toFixed(0)} µs each, one stream per tile) · decode + pixels ${tDec.toFixed(1)} ms (${(tDec / T * 1000).toFixed(0)} µs each)`);
}
console.log(`memory per tile in the page: bitmap ${S * S * 4} B (RGBA, plus a GPU copy once drawn on an accelerated canvas) + ids ${S * S} B + heights ${HG * HG * 4} B + ~0.3 KB objects`);
