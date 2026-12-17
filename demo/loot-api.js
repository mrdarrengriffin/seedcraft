// loot-api.js — the /loot/ tool's link to the engine: read the visitor's game data (the world generator's data and structure
// templates, as the Explorer does, plus the loot tables, enchantments and item tags, ~1 MB: all read in the browser from
// Mojang's jar and kept in this browser's cache) and ask a worker (loot-worker.js) for the chests of an area.
//
//   import {loadLootData, LootPool, LOOT_VERSIONS} from '/demo/loot-api.js';
//   const w = new LootPool();   // or new LootWorker() and w.ask({op: 'scan', …})
//   await loadLootData({version: '26.3', onProgress: text => …, onReady: (pack, loot) => w.data(pack, loot)});
//   await w.scan({seed, dim, x, z, radius, dungeons}, progress => …)
import {readJarFiles} from './jar.js';
import {packWorldgen} from './exact.js';
import {loadSpawnData} from './spawn-api.js';
import {resolveVersion} from './finder-api.js';

/** The newest game versions the exact generator ports (the page's full list, back to 1.21, is src/data/versions.ts
 *  LOOT_VERSIONS: any version whose loot was checked against its server). */
export const LOOT_VERSIONS = ['26.3', '26.4'];
/** The loot tables, the enchantments and the tags they name. */
export const LOOT_FILES = /^data\/minecraft\/(loot_table\/(chests|archaeology|pots|barrels|dispensers)\/.+|enchantment\/[^/]+|tags\/(item|enchantment|instrument)\/.+)\.json$/;

const pending = new Map(), tablesPending = new Map();
/** The loot tables, enchantments and tags alone (~1 MB; the Seed finder's chest step reads them to list items and odds before
 *  it needs a world): their pack (exact.js packWorldgen), read once per version. */
export function loadLootTables({version = '26.3', onProgress = () => {}} = {}) {
    let p = tablesPending.get(version);
    if (!p) {
        p = resolveVersion(version).then(id => { onProgress('Reading the loot tables…'); return readJarFiles({version: id, match: LOOT_FILES, tag: 'loot', onProgress: () => {}}); }).then(r => packWorldgen(r.files));
        tablesPending.set(version, p);
        p.catch(() => tablesPending.delete(version));
    }
    return p;
}
export function loadLootData({version = '26.3', onProgress = () => {}, onReady = () => {}} = {}) {
    let p = pending.get(version);
    if (!p) {
        p = (async () => {
            const id = await resolveVersion(version), lootP = loadLootTables({version});
            let world = null;
            await loadSpawnData({version, onProgress, onPack: (pack, {templates}) => { if (templates) world = pack; }});
            if (!world) throw new Error('the structure templates did not load');
            onProgress('Reading the loot tables…');
            return {pack: world, loot: await lootP, id};
        })();
        pending.set(version, p);
        p.catch(() => pending.delete(version));
    }
    return p.then(d => { onReady(d.pack, d.loot); return d; });
}

/** How many workers a scan uses: up to 6 with 8 GB or more (each builds its own generator: ~150 MB), else up to 3, and one
 *  core left for the page. A scan's answer is the same with any number. */
export const lootWorkers = () => Math.max(1, Math.min((navigator.deviceMemory ?? 4) >= 8 ? 6 : 3, (navigator.hardwareConcurrency || 2) - 1));

/** Workers that share an area between them. */
export class LootPool {
    constructor(n = lootWorkers()) { this.workers = Array.from({length: n}, () => new LootWorker()); }
    data(pack, loot) { for (const w of this.workers) w.data(pack, loot); }
    /** scan: chests in the area, progress {i, n} over its chunks. With several workers the jigsaw starts are made first, a band
     *  of the area each, and handed round; then the area's blocks of 8 x 8 chunks go to whichever worker is free (a block's
     *  answer doesn't depend on which worker makes it, or after what: loot-scan.js), merged in the blocks' order. */
    async scan(q, progress = null) {
        const n = this.workers.length, W = this.workers, t0 = performance.now();
        if (n > 1) {
            const wired = await Promise.all(W.map((w, i) => w.ask({...q, op: 'starts', part: [i, n]})));
            await Promise.all(W.map((w, i) => w.ask({...q, op: 'addStarts', starts: wired.flatMap((r, j) => j === i ? [] : r.starts)})));
        }
        const {blocks, chunks, starts} = await W[0].ask({...q, op: 'blocks'});
        const parts = new Array(blocks.length), inBlock = new Array(n).fill(0);
        let finished = 0;
        const tell = () => progress?.({i: Math.max(0, finished + inBlock.reduce((a, b) => a + b, 0) - 1), n: chunks});
        // each worker starts on a run of neighbouring blocks (they share the no-features chunks at their borders, which the
        // worker keeps), about an equal share of the chunks; a worker that runs out takes the last block of the longest run left
        const queues = Array.from({length: n}, () => []);
        { let acc = 0; blocks.forEach((b, k) => { queues[Math.min(n - 1, Math.floor(acc * n / Math.max(1, chunks)))].push(k); acc += b.n; }); }
        const take = wi => {
            if (queues[wi].length) return queues[wi].shift();
            let best = -1; for (let j = 0; j < n; j++) if (queues[j].length && (best < 0 || queues[j].length > queues[best].length)) best = j;
            return best < 0 ? -1 : queues[best].pop();
        };
        await Promise.all(W.map(async (w, wi) => {
            for (let k = take(wi); k >= 0; k = take(wi)) {
                const b = blocks[k];
                parts[k] = await w.ask({...q, op: 'block', bx: b.bx, bz: b.bz}, p => { inBlock[wi] = p.i + 1; tell(); });
                inBlock[wi] = 0; finished += b.n; tell();
            }
        }));
        const seen = new Set(), chests = [];
        for (const r of parts) for (const c of r.chests) { const key = c.x + ',' + c.y + ',' + c.z; if (!seen.has(key)) { seen.add(key); chests.push(c); } }
        return {chests, chunks, starts, ms: performance.now() - t0};
    }
    terminate() { for (const w of this.workers) w.terminate(); }
}

/** One worker; questions are answered in order. */
export class LootWorker {
    constructor() {
        this.w = new Worker(new URL('./loot-worker.js', import.meta.url), {type: 'module'});
        this.seq = 0; this.waiting = new Map();
        this.w.onmessage = e => {
            const m = e.data, h = this.waiting.get(m.id);
            if (!h) return;
            if (m.progress) { h.progress?.(m.progress); return; }
            this.waiting.delete(m.id);
            if (m.failed) h.reject(new Error(m.error)); else h.resolve(m);
        };
        this.w.onerror = e => { for (const h of this.waiting.values()) h.reject(new Error(e.message || 'worker failed')); this.waiting.clear(); };
    }
    data(pack, loot) { this.w.postMessage({type: 'data', pack, loot}); }
    ask(q, progress = null) {
        const id = ++this.seq;
        return new Promise((resolve, reject) => { this.waiting.set(id, {resolve, reject, progress}); this.w.postMessage({...q, id}); });
    }
    terminate() { this.w.terminate(); for (const h of this.waiting.values()) h.reject(new Error('stopped')); this.waiting.clear(); }
}
