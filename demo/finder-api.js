// finder-api.js — the Explorer's structure finder for other pages (the site's /finder/ tools): load the visitor's game data,
// start a few workers (finder-worker.js) and ask them for the nearest structures or the game's /locate answer. The engine is
// the Explorer's own (finder-job.js, vanilla/structures/locate.js); the Explorer itself doesn't use this module.
//
//   import {loadFinderData, FinderPool} from '/demo/finder-api.js';
//   const data = await loadFinderData({version: '26.3', onProgress: text => …});   // {pack, version, id, source}
//   const pool = new FinderPool(data.pack);
//   await pool.nearest({seed, dim, set: 'minecraft:villages', x, z, n: 10, filter: {ids: ['minecraft:village_plains']}})
//         // → {starts: [{id, x, y, z, lx, lz, cx, cz, d, info}…], reach}
//   await pool.locate({seed, dim, set: 'minecraft:villages', ids: ['minecraft:village_plains'], x, y, z})
//         // → {start, pos: [x, z], dist} | null: what /locate structure answers in the game
//   pool.terminate();
//
// filter (finder-job.js): {ids: [structure ids]} and/or {field, re}: a variant only the start shows (a village's start piece
// '/zombie/', a portal's template 'giant_portal', an End city's 'ship').
import {loadGameFiles} from './jar.js';
import {packWorldgen, worldgenVersionOf, unsupportedWorldgen} from './exact.js';

const MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
/** The game versions the exact generator ports, as the page offers them. */
export const FINDER_VERSIONS = ['26.3', '26.4'];

let manifest = null;
/** Mojang's id for a version the page offers: the release itself once it is out, else its newest pre-release or
 *  release candidate (26.4 before its release: '26.4-pre-3'…). */
export async function resolveVersion(v) {
    manifest ??= fetch(MANIFEST, {cache: 'no-store'}).then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); });
    const m = await manifest.catch(e => { manifest = null; throw e; });
    if (m.versions.some(e => e.id === v)) return v;
    const pre = m.versions.find(e => e.id.startsWith(v + '-pre') || e.id.startsWith(v + '-rc'));   // newest first
    if (pre) return pre.id;
    throw new Error(`Mojang lists no version ${v} yet`);
}

const loaded = new Map();   // version|stage → Promise of its data
/** The world generator's data of a game version, from this browser's cache or read from Mojang (only what's needed first:
 *  the worldgen JSON and the templates structure starts need; the rest carries on in the background and is kept for the
 *  Explorer). Resolves to {pack, version: '26.3' | '26.4', id, source}. stage 'structures': every structure template too
 *  (decoration needs them: fossils, and the structures' pieces). */
export function loadFinderData({version = '26.3', onProgress = () => {}, stage = 'starts'} = {}) {
    const key = version + '|' + stage;
    let p = loaded.get(key);
    if (!p) {
        p = (async () => {
            onProgress('Asking Mojang which jar that is…');
            const id = await resolveVersion(version);
            const files = await new Promise((resolve, reject) => {
                let done = false;
                const finish = f => { if (!done) { done = true; resolve(f); } };
                loadGameFiles({wantVersion: id, onProgress: t => { if (!done) onProgress(t); },
                    onEarly: (f, _v, _k, st) => { if (st === stage) finish(f); }})
                    .then(r => finish(r.files), e => { if (!done) { done = true; reject(e); } });
            });
            const dec = new TextDecoder(), json = n => { const b = files.get(n); if (!b) return null; try { return JSON.parse(dec.decode(b)); } catch { return null; } };
            const bad = unsupportedWorldgen(files, json, {legacy: true});   // older versions too, once checked (version.js EXACT_LEGACY_VERSIONS)
            if (bad) throw new Error(`Minecraft ${id}'s world generation isn't supported yet (${bad})`);
            return {pack: packWorldgen(files), version: worldgenVersionOf(json, files), id};
        })();
        p.catch(() => loaded.delete(key));
        loaded.set(key, p);
    }
    return p;
}

/** The decoration-finds worker (finds-worker.js), for FinderPool's url. */
export const FINDS_WORKER = new URL('./finds-worker.js', import.meta.url);

/** A few finder workers sharing one copy of the game data. Jobs go to the first idle worker (each keeps the world of the
 *  last seed and dimension it was asked about). url: another worker with the same messages (finds-worker.js). */
export class FinderPool {
    constructor(pack, size = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 4) - 1)), url = new URL('./finder-worker.js', import.meta.url)) {
        this.workers = Array.from({length: size}, () => {
            const w = new Worker(url, {type: 'module'});
            w.postMessage({type: 'data', pack});
            const slot = {w, busy: null};
            w.onmessage = e => { const job = slot.busy; slot.busy = null; job?.resolve(e.data); this.#next(); };
            w.onerror = e => { const job = slot.busy; slot.busy = null; job?.reject(new Error(e.message || 'worker failed')); this.#next(); };
            return slot;
        });
        this.queue = []; this.seq = 0;
    }
    #next() {
        for (const s of this.workers) {
            if (s.busy || !this.queue.length) continue;
            const job = this.queue.shift();
            s.busy = job; s.w.postMessage(job.msg);
        }
    }
    /** One job; resolves to the worker's answer (rejects when it failed). */
    run(msg) {
        return new Promise((resolve, reject) => {
            this.queue.push({msg: {...msg, id: ++this.seq}, resolve: d => d?.failed ? reject(new Error(d.error ?? 'failed')) : resolve(d), reject});
            this.#next();
        });
    }
    /** The n nearest starts of a structure set to x, z, nearest first (by the structure's generation point). */
    nearest({seed, dim = 'overworld', set, x, z, n = 10, filter = null, maxDist = 60000, timeLimit = 30000}) {
        return this.run({op: 'nearest', seed: String(seed), dim, set, x: Math.round(x), z: Math.round(z), n, filter, maxDist, timeLimit});
    }
    /** What /locate structure answers from x, y, z: ids = the structures asked for (a structure, or a tag's members). */
    locate({seed, dim = 'overworld', set, ids = null, x, y = 64, z}) {
        return this.run({op: 'locate', seed: String(seed), dim, set, ids, x: Math.round(x), y: Math.round(y), z: Math.round(z)}).then(d => d.hit);
    }
    terminate() { for (const s of this.workers) s.w.terminate(); this.workers = []; for (const j of this.queue) j.reject(new Error('stopped')); this.queue = []; }
}
