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
/** The loot tool's scan (demo/loot-scan.js, as loot-worker.js runs it) in this process, on TOOLS_DIR/vanilla/data's world
 *  data, templates and loot tables: loot-api.js LootPool's scan(q, progress). One scan engine per seed and dimension. */
export async function nodeLootPool() {
    const {createLootScan} = await import('../../demo/loot-scan.js');
    const {legacyLoader} = await import('../../demo/vanilla/legacy/data.js');
    const DATA = toolsPath('vanilla/data'), cache = new Map();
    const raw = {
        json(p) { let v = cache.get(p); if (v === undefined) { v = JSON.parse(fs.readFileSync(path.join(DATA, p), 'utf8')); cache.set(p, v); } return v; },
        has: p => fs.existsSync(path.join(DATA, p)), bytes: p => new Uint8Array(fs.readFileSync(path.join(DATA, p))),
    };
    const loader = raw.json('minecraft/worldgen/noise_settings/overworld.json').surface_rule !== undefined ? Object.assign(legacyLoader(raw), {version: process.env.VERSION}) : raw;
    const lootJson = p => { try { return raw.json(p); } catch { return null; } };
    let key = '', scan = null;
    return {
        workers: [1],
        async scan(q, progress = null) {
            const k = q.seed + '|' + (q.dim ?? 'overworld');
            if (k !== key) { key = k; scan = createLootScan({seed: String(q.seed), loader, lootJson, dim: q.dim ?? 'overworld'}); }
            return scan.run({x: q.x, z: q.z, radius: q.radius, dungeons: !!q.dungeons, maxChunks: 6000}, p => progress?.(p));
        },
        terminate() {},
    };
}
/** The container loot tables' catalog (demo/loot-catalog.js) on TOOLS_DIR/vanilla/data, as the page makes it from the jar. */
let catalogP = null;
export function nodeLootCatalog() {
    return catalogP ??= (async () => {
        const {createCatalog} = await import('../../demo/loot-catalog.js');
        const DATA = toolsPath('vanilla/data'), names = [], cache = new Map();
        const walk = d => { for (const e of fs.readdirSync(d, {withFileTypes: true})) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else names.push('data/' + path.relative(DATA, p).split(path.sep).join('/')); } };
        for (const d of ['loot_table', 'enchantment', 'tags/item', 'tags/enchantment']) if (fs.existsSync(path.join(DATA, 'minecraft', d))) walk(path.join(DATA, 'minecraft', d));
        const json = p => { if (!cache.has(p)) { const f = path.join(DATA, p); cache.set(p, fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null); } return cache.get(p); };
        return createCatalog(json, names);
    })();
}
/** A ready ChainSearch for a seed (a number as text), on this process's worker. VERSION: the game version it says it is
 *  (default 'node'; the loot step refuses 1.20). */
export async function mySeedSearch(seed, onStatus = () => {}) {
    const pool = await nodePool(), s = new ChainSearch(String(seed), process.env.VERSION ?? 'node', onStatus);
    await s.ready({pool, Q, VBIOMES, spiralLength, spawn: async () => spawnOf(seed), findsPool: nodeFindsPool, lootPool: nodeLootPool, lootCatalog: nodeLootCatalog});
    return s;
}
