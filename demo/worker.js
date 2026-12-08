// worker.js — one of N identical module workers; each one does a job (generate, light, mesh) end to end.
// 'setup' brings the compiled block states/quads/structures; results go back as transferables.
// With the game's worldgen data ('setup' brings it packed), jobs flagged `exact` run the real 26.3 / 26.4 generator (exact.js).
// A job flagged `exact` is never answered by the approximate generator: if the exact one can't be built here, every job
// fails with `exactUnavailable` (world.js makeWorld) and the page decides (it switches the whole world, never mixes).
import {makeWorld, runJob, setAssets, flushCaches} from './world.js';
import {packLoader, generatorId, mapKeyOf, dimKey, addSharedStarts} from './exact.js';
import {STATES} from './vanilla/surface.js';
import {sharedFlatTree, adoptFlatTree} from './vanilla/biomes.js';

let world = null, genPack = null, before = null;   // before: the world the game data's arrival replaced (what it made ahead carries over)
// Cancelling a started job (main.js Pool.cancel / setEpoch): with a shared Int32Array (cross-origin isolated page) slot 0 is the
// page's epoch and slot 1 + (id & 4095) a cancelled job's id, read between the job's stages, even mid-job; without one,
// 'cancel' and 'epoch' messages are taken at once (outside the job queue) and seen at the job's asynchronous stage boundaries.
let ctl = null, pageEpoch = 0;
const cancelled = new Set();
const CANCELLABLE = new Set(['chunk', 'gen', 'terrain', 'lod', 'biome']);
// map tiles ('biome') outlive the page's epoch (the map has its own: the same tiles stay valid when the assets arrive); only a
// cancel stops them
const staleFn = m => () => {
    const ep = m.type === 'biome' ? false : ctl ? Atomics.load(ctl, 0) !== m.ep : pageEpoch !== m.ep;
    if (ctl) return ep || Atomics.load(ctl, 1 + (m.id & 4095)) === m.id || cancelled.has(m.id);
    return ep || cancelled.has(m.id);
};
// Jobs run one after another: a job's async part (exact: reading finished chunks from IndexedDB) must not interleave with
// another job's synchronous part, which could evict the chunks just read and regenerate them.
let queue = Promise.resolve();
// 'cancel' (a job not wanted any more: map tiles that left the view, chunks beyond the render radius) is read at once, not
// queued: a cancelled job still waiting here is answered without work, a running one stops at its next stage (staleFn)
self.onmessage = e => {
    const m = e.data;
    if (m.type === 'ctl') { ctl = m.ctl; mapOnly = !!m.mapOnly; if (m.reg) globalThis.__sharedStates = STATES.share(m.reg); return; }
    if (m.type === 'cancel') { cancelled.add(m.id); if (cancelled.size > 4096) cancelled.delete(cancelled.values().next().value); return; }
    if (m.type === 'epoch') { pageEpoch = m.epoch; if (m.mapOnly !== undefined) mapOnly = !!m.mapOnly; return; }
    // jigsaw starts another worker made (main.js): taken at once, ahead of the jobs that need them (they were sent after this)
    if (m.type === 'sstarts') { addSharedStarts(m.key, m.list); return; }
    // the biome tree: built here once for the page (main.js asks one worker) and handed back, or one built elsewhere to use
    if (m.type === 'tree') { try { if (m.data) adoptFlatTree(m.data); else self.postMessage({tree: sharedFlatTree(m.version)}); } catch (e) { console.warn('biome tree', e); } return; }
    queue = queue.then(() => handle(e));
};
// The feature stage (decorator, structure generator with every template, their modules) is set up as soon as the data for it
// is here, between this worker's jobs, not when the first proto chunk is wanted (that job would wait ~0.5 s for it). Only with
// every structure template in: a feature stage set up without them would keep a structure generator that has none.
let mapOnly = false;   // one of the page's map-only workers (main.js mapPool): map tiles only, never a feature stage
function warmUp() {
    if (!mapOnly && world?.exact && world.features && !world.unavailable && !world.readyP && (genPack?.templates ?? 0) >= 2) world.ready?.();
}
const handle = async ({data: m}) => {
    if (cancelled.delete(m.id)) { self.postMessage({id: m.id, failed: true, cancelled: true}); return; }
    if (m.type === 'setup') {
        setAssets(m.payload);
        // the block assets for the world generator this worker already runs (same game data and code): the world stays, with
        // the renderer's ids (its generator, feature stage, structure starts and warmed-up code would otherwise be made again,
        // ~0.3-0.9 s per worker, just as the first chunks are wanted)
        if (world?.exact && !world.unavailable && m.gen && world.adoptAssets
            && world.genId === generatorId(m.gen, world.seed, world.features, world.structures, dimKey(world.dim, world.cut))) {
            world.adoptAssets(m.payload); genPack = m.gen; warmUp(); return;
        }
        genPack = m.gen ?? null; before = world; world = null; return;
    }
    if (m.type === 'worldgen') {   // the world generator's data before the block assets: 2D map (and finder) jobs only
        // more of the same game data (structure templates arriving, main.js installWorldgen): the map-only world stays, with
        // the new files (no rebuild, so the finder's next jobs don't pay for a new generator)
        if (world?.exact && !world.A && genPack && !world.unavailable && world.mapKey === mapKeyOf(m.gen, world.seed, world.dim)) {
            world.loader = packLoader(m.gen);
            world.ckey = world.genId = generatorId(m.gen, world.seed, world.features, world.structures, dimKey(world.dim, world.cut));
            world.finderLocator = null; world.sgP = null; if (world.sg !== undefined) world.sg = undefined;
        } else world = null;
        genPack = m.gen; warmUp(); return;
    }
    if (m.type === 'flush') { world = null; flushCaches(); return; }   // cold-start benchmark: forget generated chunks
    if (m.type === 'saved-drop') { world?.savedChunks?.delete(m.cx + ',' + m.cz); flushCaches(); return; }   // one of them changed (a live server)
    if (m.type === 'saved-clear') { world?.savedChunks?.clear(); flushCaches(); return; }   // a save's blocks on or off (world.js): its chunks and the meshes' volumes go
    if (!world || world.seedKey !== String(m.seed) || !!world.exact !== !!m.exact || !!world.features !== !!m.features || (m.features && !!world.structures !== !!m.structures)
        || (m.exact && (world.dim ?? 'overworld') !== (m.dim ?? 'overworld')))   // #dim: nether / end (exact generator only)
    {
        world = makeWorld(m.seed, m.exact, genPack, {features: !!m.features, structures: m.structures !== false, persist: m.persist !== false, dim: m.dim ?? 'overworld', cut: m.cut ?? 100});
        // the same world generator as before the game data came: the far terrain's voxels made ahead, its tree features, its key list
        if (before?.mapKey && before.mapKey === world.mapKey && before.cut === world.cut) for (const k of ['lodMem', 'treeCtx', 'lodKnown', 'lodPool']) if (before[k] !== undefined) world[k] = before[k];
        before = null;
        // the feature stage (decorator, structure templates, their modules) set up now, between this worker's jobs, not when the
        // first proto chunk is wanted (that job would wait for it)
        warmUp();
    }
    let out; const t0 = performance.now();
    // a cancellable job checks world.stale() between its stages (world.js runJob, exact.js padded): stale → it throws {cancelled}
    world.stale = CANCELLABLE.has(m.type) && m.ep !== undefined ? staleFn(m) : null;
    try { out = await runJob(world, m); }
    catch (e) {   // the job is dropped, not the worker
        out = {msg: e?.cancelled ? {id: m.id, failed: true, cancelled: true} : {id: m.id, failed: true, error: String(e?.stack ?? e)}, transfer: []};
    }
    finally { if (world) world.stale = null; cancelled.delete(m.id); }   // called off while it ran without a stage check: answered anyway
    if (out.msg) out.msg.wms = performance.now() - t0;   // the job's time here (main.js stats.jobMs)
    self.postMessage(out.msg, out.transfer);
};
