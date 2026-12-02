// finder-worker.js — a light worker for pages other than the Explorer (finder-api.js starts it): structure finding only.
// It builds just the world generator's noise and biome source for a seed and dimension (chunkgen.js, as exact.js does) and
// answers with the Explorer's own finder code (finder-job.js: nearest N, cells, rings, detail) plus the game's /locate
// (vanilla/structures/locate.js). No block assets, meshing or chunk cache: nothing else of the Explorer is loaded.
//
//   {type: 'data', pack}                                     the game data (exact.js packWorldgen)
//   {id, op: 'nearest' | 'cells' | 'rings' | 'detail', seed, dim, …}   → finder-job.js findJob's answer
//   {id, op: 'locate', seed, dim, set, ids, x, y, z}         → {hit: {start, pos: [x, z], dist} | null}  (/locate structure)
import {packLoader, VBIOMES} from './exact.js';
import {createChunkGenerator} from './vanilla/chunkgen.js';
import {findJob} from './finder-job.js';

let pack = null, packSeq = 0, world = null, queue = Promise.resolve();

function worldFor(seed, dim) {
    const key = seed + '|' + dim;
    if (world?.key === key) return world;
    const loader = packLoader(pack), cg = createChunkGenerator(seed, loader, {dimension: dim});
    world = {key, exact: true, seed, dim, loader, gen: cg.gen, bs: cg.biomes, genId: `finder|${packSeq}|${key}`,
        gid: Uint8Array.from(cg.biomes.names, n => VBIOMES.indexOf(n))};
    return world;
}

async function handle(m) {
    if (m.type === 'data') { pack = m.pack; packSeq++; world = null; return; }
    try {
        if (!pack) throw new Error('no game data yet');
        const w = worldFor(String(m.seed), m.dim ?? 'overworld');
        if (m.op === 'locate') {
            // builds (and keeps) the world's locator: an empty 'cells' job (it throws for ring sets, after the locator is made)
            if (!w.finderLocator) try { await findJob(w, {id: m.id, op: 'cells', set: m.set, gx: 0, gz: 0, n: 0}); } catch { /* ring set */ }
            const t0 = performance.now(), hit = w.finderLocator.locate(m.set, m.ids ? new Set(m.ids) : null, m.x, m.y ?? 64, m.z, m.radius ?? 100);
            if (hit) delete hit.start._stub;
            self.postMessage({id: m.id, hit, ms: performance.now() - t0});
            return;
        }
        const out = await findJob(w, m);
        self.postMessage(out.msg, out.transfer);
    } catch (e) {
        self.postMessage({id: m.id, failed: true, error: String(e?.message ?? e)});
    }
}
self.onmessage = e => { queue = queue.then(() => handle(e.data)); };
