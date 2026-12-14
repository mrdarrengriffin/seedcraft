// my-seed-engine.mjs — the Seed finder's "Search my seed" engine (src/lib/my-seed.ts ChainSearch) in Node, for tests: the
// finder worker (demo/finder-worker.js) runs in this process on the game data under TOOLS_DIR/vanilla/data, fed the way the
// page feeds it the jar's (exact.js packWorldgen); the spawn is the Spawn tool's climate search (demo/spawn.js).
//
//   import {mySeedSearch} from './my-seed-engine.mjs';
//   const s = await mySeedSearch(seed);          // a ChainSearch, ready
//   await s.estimate(chain); await s.run({seed, ...chain}, path => …);
import fs from 'node:fs'; import path from 'node:path';
import {packWorldgen, packLoader, VBIOMES} from '../../demo/exact.js';
import {createChunkGenerator} from '../../demo/vanilla/chunkgen.js';
import {findSpawnOrigin} from '../../demo/spawn.js';
import {spiralLength} from '../../demo/vanilla/biome-locate.js';
import * as Q from '../../demo/seedfinder/query.js';
import {ChainSearch} from '../../src/lib/my-seed.ts';
import {toolsPath} from './tools-dir.mjs';

let files = null, pack = null, ask = null;
/** The game data (worldgen, tags, structure templates) from TOOLS_DIR/vanilla/data. */
export function gameFiles() {
    if (files) return files;
    const root = toolsPath('vanilla/data'); files = new Map();
    const walk = d => { for (const e of fs.readdirSync(d, {withFileTypes: true})) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/minecraft[\\/](worldgen|tags|structure)[\\/]/.test(p)) files.set('data/' + path.relative(root, p).split(path.sep).join('/'), new Uint8Array(fs.readFileSync(p))); } };
    walk(root);
    return files;
}
// VERSION=<version> with an older version's TOOLS_DIR: the page names it (exact.js worldgenVersionOf), as the data alone can't
const withVersion = p => (process.env.VERSION ? {...p, version: process.env.VERSION} : p);
/** One finder worker in this process (jobs run one at a time, as on one of the page's workers). */
async function worker() {
    if (ask) return ask;
    pack = withVersion(packWorldgen(gameFiles()));
    const waiting = new Map();
    globalThis.self ??= {};
    globalThis.self.postMessage = m => { waiting.get(m.id)?.(m); waiting.delete(m.id); };
    await import('../../demo/finder-worker.js');
    let seq = 0;
    ask = msg => new Promise(res => { const id = ++seq; waiting.set(id, res); self.onmessage({data: {...msg, id}}); });
    self.onmessage({data: {type: 'data', pack}});
    return ask;
}
/** The page's FinderPool's interface (demo/finder-api.js) over the worker above. */
export async function nodePool() {
    const a = await worker();
    const run = msg => a(msg).then(d => { if (d?.failed) throw new Error(d.error ?? 'failed'); return d; });
    return {
        workers: [1], run,
        nearest: ({seed, dim = 'overworld', set, x, z, n = 10, filter = null, maxDist = 60000, timeLimit = 30000}) =>
            run({op: 'nearest', seed: String(seed), dim, set, x: Math.round(x), z: Math.round(z), n, filter, maxDist, timeLimit}),
        locate: ({seed, dim = 'overworld', set, ids = null, x, y = 64, z}) => run({op: 'locate', seed: String(seed), dim, set, ids, x: Math.round(x), y: Math.round(y), z: Math.round(z)}).then(d => d.hit),
        terminate() {},
    };
}
/** The world spawn's chunk, as the page's spawn worker answers 'origin'. */
export function spawnOf(seed) {
    const cg = createChunkGenerator(String(seed), packLoader(pack ?? withVersion(packWorldgen(gameFiles()))));
    const o = findSpawnOrigin(cg.gen);
    return {x: o.x, z: o.z};
}
/** The decoration-finds worker's job (demo/finds-job.js) in this process, on every data file (templates included). */
let findsPack = null;
export async function nodeFindsPool() {
    const job = await import('../../demo/finds-job.js');
    if (!findsPack) {
        const root = toolsPath('vanilla/data'), all = new Map();
        const walk = d => { for (const e of fs.readdirSync(d, {withFileTypes: true})) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else all.set('data/' + path.relative(root, p).split(path.sep).join('/'), new Uint8Array(fs.readFileSync(p))); } };
        walk(root);
        job.setPack(findsPack = withVersion(packWorldgen(all)));
    }
    let queue = Promise.resolve();
    return {workers: [1], run: msg => (queue = queue.then(() => job.findsJob(msg))), terminate() {}};
}
/** A ready ChainSearch for a seed (a number as text), on this process's worker. */
export async function mySeedSearch(seed, onStatus = () => {}) {
    const pool = await nodePool(), s = new ChainSearch(String(seed), 'node', onStatus);
    await s.ready({pool, Q, VBIOMES, spiralLength, spawn: async () => spawnOf(seed), findsPool: nodeFindsPool});
    return s;
}
