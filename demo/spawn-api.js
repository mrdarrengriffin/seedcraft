// spawn-api.js — the /spawn/ tool's link to the engine: read the visitor's game data (Mojang's jar, read in the browser and kept
// in this browser's cache, as the Explorer does) and ask a worker (spawn-worker.js) for the spawn and the strongholds.
//
//   import {loadSpawnData, SpawnWorker, SPAWN_VERSIONS} from '/demo/spawn-api.js';
//   const w = new SpawnWorker();
//   loadSpawnData({version: '26.3', onProgress: text => …, onPack: (pack, {templates}) => w.data(pack, templates)});
//   await w.ask({op: 'origin' | 'spawn' | 'rings' | 'portal', seed, …}, progress => …)
//
// onPack is called twice: first with the world generator's data (enough for the climate search and the strongholds), then
// with the structure templates too (the exact spawn block: villages and other buildings change the surface).
import {loadGameFiles} from './jar.js';
import {packWorldgen, worldgenVersionOf, unsupportedWorldgen} from './exact.js';

const MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
/** The game versions the exact generator ports. */
export const SPAWN_VERSIONS = ['26.3', '26.4'];

let manifest = null;
/** Mojang's id for a version: the release once it is out, else its newest pre-release or release candidate. */
async function mojangId(v) {
    manifest ??= fetch(MANIFEST, {cache: 'no-store'}).then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); });
    const m = await manifest.catch(e => { manifest = null; throw e; });
    if (m.versions.some(e => e.id === v)) return v;
    const pre = m.versions.find(e => e.id.startsWith(v + '-pre') || e.id.startsWith(v + '-rc'));
    if (pre) return pre.id;
    throw new Error(`Mojang lists no version ${v} yet`);
}

const pending = new Map();   // version → promise of the full load
/** Read a version's game data. onPack(pack, {templates, version, id}) as each stage arrives; resolves when the templates are in. */
export function loadSpawnData({version = '26.3', onProgress = () => {}, onPack = () => {}} = {}) {
    let p = pending.get(version);
    if (p) { p.listeners.push(onPack); for (const a of p.sent) onPack(...a); return p.done; }
    const L = [onPack], sent = [];
    const send = (files, templates, id) => {
        const dec = new TextDecoder(), json = n => { const b = files.get(n); if (!b) return null; try { return JSON.parse(dec.decode(b)); } catch { return null; } };
        const bad = unsupportedWorldgen(files, json, {legacy: true});   // older versions too, once checked (version.js EXACT_LEGACY_VERSIONS)
        if (bad) throw new Error(`Minecraft ${id}'s world generation isn't supported here (${bad})`);
        const a = [packWorldgen(files), {templates, version: worldgenVersionOf(json, files), id}];
        sent.push(a); for (const f of L) f(...a);
    };
    const done = (async () => {
        onProgress('Asking Mojang which jar that is…');
        const id = await mojangId(version);
        // the rest of the jar (textures and models, for the Explorer) carries on loading after the templates; it isn't waited for
        let stage = 0;
        return new Promise((resolve, reject) => {
            loadGameFiles({wantVersion: id, onProgress: t => { if (stage < 2) onProgress(t); }, onEarly: (files, _v, _k, s) => {
                try {
                    if (s === 'worldgen' && stage === 0) { stage = 1; send(files, false, id); onProgress('Reading the structure templates…'); }
                    if (s === 'structures' && stage < 2) { stage = 2; send(files, true, id); resolve({id}); }
                } catch (e) { stage = 2; reject(e); }
            }}).then(r => { if (stage < 2) { stage = 2; try { send(r.files, true, id); resolve({id}); } catch (e) { reject(e); } } }, e => { if (stage < 2) reject(e); });
        });
    })();
    p = {listeners: L, sent, done};
    pending.set(version, p);
    done.catch(() => pending.delete(version));
    return done;
}

/** One worker; questions are answered in order. */
export class SpawnWorker {
    constructor() {
        this.w = new Worker(new URL('./spawn-worker.js', import.meta.url), {type: 'module'});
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
    data(pack, templates) { this.w.postMessage({type: 'data', pack, templates}); }
    ask(q, progress = null) {
        const id = ++this.seq;
        return new Promise((resolve, reject) => { this.waiting.set(id, {resolve, reject, progress}); this.w.postMessage({...q, id}); });
    }
    terminate() { this.w.terminate(); }
}
