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

/** The game versions the exact generator ports. */
export const LOOT_VERSIONS = ['26.3', '26.4'];
/** The loot tables, the enchantments and the tags they name. */
export const LOOT_FILES = /^data\/minecraft\/(loot_table\/(chests|archaeology|pots|barrels|dispensers)\/.+|enchantment\/[^/]+|tags\/(item|enchantment|instrument)\/.+)\.json$/;

const pending = new Map();
export function loadLootData({version = '26.3', onProgress = () => {}, onReady = () => {}} = {}) {
    let p = pending.get(version);
    if (!p) {
        p = (async () => {
            const id = await resolveVersion(version);
            const lootP = readJarFiles({version: id, match: LOOT_FILES, tag: 'loot', onProgress: () => {}}).then(r => packWorldgen(r.files));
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

/** A few workers that split an area between them (each builds its own generator: ~150 MB each). */
export class LootPool {
    constructor(n = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 2) - 1))) { this.workers = Array.from({length: n}, () => new LootWorker()); }
    data(pack, loot) { for (const w of this.workers) w.data(pack, loot); }
    /** scan: every worker takes its share; chests merged, progress {i, n} over all of them. */
    async scan(q, progress = null) {
        const n = this.workers.length, done = new Array(n).fill(0), total = new Array(n).fill(0);
        const parts = await Promise.all(this.workers.map((w, i) => w.ask({...q, op: 'scan', part: n > 1 ? [i, n] : null}, p => {
            done[i] = p.i + 1; total[i] = p.n;
            progress?.({i: done.reduce((a, b) => a + b, 0) - 1, n: total.reduce((a, b) => a + b, 0)});
        })));
        const seen = new Set(), chests = [];
        for (const r of parts) for (const c of r.chests) { const k = c.x + ',' + c.y + ',' + c.z; if (!seen.has(k)) { seen.add(k); chests.push(c); } }
        return {chests, chunks: parts.reduce((a, r) => a + r.chunks, 0), starts: Math.max(...parts.map(r => r.starts)), ms: Math.max(...parts.map(r => r.ms))};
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
