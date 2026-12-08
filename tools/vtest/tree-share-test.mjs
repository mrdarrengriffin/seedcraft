// node tools/vtest/tree-share-test.mjs [seed] — the biome tree built by one thread and used by another (biomes.js sharedFlatTree /
// adoptFlatTree, as main.js hands it between workers) gives the same biomes as a tree the thread builds itself: 26.3 and
// 26.4 data, map tiles at several levels and scattered point biomes. Also how long building the tree takes.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs'; import path from 'node:path';
import { toolsPath } from './tools-dir.mjs';
const seed = process.argv[2] ?? '4726041011110605446';
const sets = [['26.3', toolsPath('vanilla')], ['26.4', toolsPath('mc-26.4/vanilla')]].filter(([, d]) => fs.existsSync(path.join(d, 'data')));
async function sample(root, shared) {
    const { packWorldgen, ExactWorld } = await import('../../demo/exact.js');
    const B = await import('../../demo/vanilla/biomes.js');
    const files = new Map();
    (function walk(d) { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { const p = d + '/' + e.name; if (e.isDirectory()) walk(p); else files.set(p, new Uint8Array(fs.readFileSync(path.join(root, p)))); } })('data');
    if (shared) B.adoptFlatTree(shared);
    let t = performance.now();
    const w = new ExactWorld(seed, packWorldgen(files), null, { features: false, structures: false, persist: false });
    const ms = performance.now() - t, out = [];
    for (const bpp of [4, 64, 4096]) for (let k = 0; k < 3; k++) out.push(...w.biomeTile(k * 5 - 4, 3 - k, bpp, 64).ids);
    let r = 99; const rnd = m => { r = (r * 1103515245 + 12345) & 0x7fffffff; return r % m; };
    for (let p = 0; p < 3000; p++) out.push(w.bs.getNoiseBiomeId(rnd(200000) - 100000, rnd(60) - 16, rnd(200000) - 100000));
    return { ids: out, ms, version: w.gen.version };
}
if (isMainThread) {
    let bad = 0;
    for (const [label, root] of sets) {
        const B = await import('../../demo/vanilla/biomes.js');
        const own = await new Promise((ok, no) => { const w = new Worker(new URL(import.meta.url), { workerData: { root } }); w.on('message', ok); w.on('error', no); });
        let t = performance.now(); const d = B.sharedFlatTree(own.version); const build = performance.now() - t;
        const adopted = await new Promise((ok, no) => { const w = new Worker(new URL(import.meta.url), { workerData: { root, shared: d } }); w.on('message', ok); w.on('error', no); });
        const diff = own.ids.filter((v, i) => v !== adopted.ids[i]).length; bad += diff;
        console.log(`${label} (data version ${own.version}): tree built in ${build.toFixed(0)} ms · world ${own.ms.toFixed(0)} ms own tree, ${adopted.ms.toFixed(0)} ms shared · ${own.ids.length - diff}/${own.ids.length} biomes identical`);
    }
    process.exit(bad ? 1 : 0);
} else parentPort.postMessage(await sample(workerData.root, workerData.shared));
