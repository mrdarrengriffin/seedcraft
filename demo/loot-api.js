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
    /** scan: every worker takes its share; chests merged, progress {i, n} over all of them. With several workers, what doesn't
     *  depend on the order chunks are decorated in is shared out first, so no worker makes it again (each worker's answer is
     *  the same as on its own): the jigsaw starts, a band of the area each, then the no-features chunks every share reads,
     *  each made by one worker (the least busy of those that read it) and sent to the others that read it. */
    async scan(q, progress = null) {
        const n = this.workers.length, W = this.workers;
        let before = 0, total = 0;   // progress: chunks made in the shared step, then the decorations
        if (n > 1) {
            const wired = await Promise.all(W.map((w, i) => w.ask({...q, op: 'starts', part: [i, n]})));
            const need = await Promise.all(W.map((w, i) => w.ask({...q, op: 'keys', part: [i, n], starts: wired.flatMap((r, j) => j === i ? [] : r.starts)})));
            total = need.reduce((a, r) => a + r.chunks, 0);
            if (need.every(r => r.keys.length <= r.cache)) {   // (dungeons over a big area: too many to keep; each worker makes its own)
                const plan = splitProtos(need.map(r => r.keys), n), made = new Array(n).fill(0);
                total += plan.total;
                const got = await Promise.all(W.map((w, i) => w.ask({seed: q.seed, dim: q.dim, op: 'protos', make: plan.make[i], send: plan.send[i]}, p => {
                    made[i] = p.i + 1; progress?.({i: made.reduce((a, b) => a + b, 0) - 1, n: total});
                })));
                const sets = need.map(r => new Set(r.keys));
                await Promise.all(W.map((w, i) => w.ask({seed: q.seed, dim: q.dim, op: 'addProtos', protos: got.flatMap((r, j) => j === i ? [] : r.protos.filter(p => sets[i].has(p.k)))})));
                before = plan.total;
            }
        }
        const done = new Array(n).fill(0), totals = new Array(n).fill(0);
        const parts = await Promise.all(W.map((w, i) => w.ask({...q, op: 'scan', part: n > 1 ? [i, n] : null}, p => {
            done[i] = p.i + 1; totals[i] = p.n;
            progress?.({i: before + done.reduce((a, b) => a + b, 0) - 1, n: Math.max(total, before + totals.reduce((a, b) => a + b, 0))});
        })));
        const seen = new Set(), chests = [];
        for (const r of parts) for (const c of r.chests) { const k = c.x + ',' + c.y + ',' + c.z; if (!seen.has(k)) { seen.add(k); chests.push(c); } }
        return {chests, chunks: parts.reduce((a, r) => a + r.chunks, 0), starts: Math.max(...parts.map(r => r.starts)), ms: Math.max(...parts.map(r => r.ms))};
    }
    terminate() { for (const w of this.workers) w.terminate(); }
}

/** Which worker makes each no-features chunk: one that reads it (the least busy so far; chunks only one worker reads first),
 *  and the ones more than one reads are sent back to be handed round. keys: per worker, the chunks it reads ('cx,cz'). */
export function splitProtos(keys, n) {
    const need = new Map();
    keys.forEach((l, i) => { for (const k of l) { let s = need.get(k); if (!s) need.set(k, s = []); s.push(i); } });
    const load = new Array(n).fill(0), make = Array.from({length: n}, () => []), send = Array.from({length: n}, () => []);
    for (const [k, who] of [...need].sort((a, b) => a[1].length - b[1].length)) {
        let w = who[0]; for (const j of who) if (load[j] < load[w]) w = j;
        load[w]++; make[w].push(k); if (who.length > 1) send[w].push(k);
    }
    return {make, send, total: need.size};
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
