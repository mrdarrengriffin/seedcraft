// worker.js — one of N identical module workers; each one does a job (generate, light, mesh) end to end.
// 'setup' brings the compiled block states/quads/structures; results go back as transferables.
// With the game's worldgen data ('setup' brings it packed), jobs flagged `exact` run the real 26.3 generator (exact.js).
// A job flagged `exact` is never answered by the approximate generator: if the exact one can't be built here, every job
// fails with `exactUnavailable` (world.js makeWorld) and the page decides (it switches the whole world, never mixes).
import {makeWorld, runJob, setAssets, flushCaches} from './world.js';
import {packLoader, generatorId, mapKeyOf, dimKey} from './exact.js';

let world = null, genPack = null;
// Jobs run one after another: a job's async part (exact: reading finished chunks from IndexedDB) must not interleave with
// another job's synchronous part, which could evict the chunks just read and regenerate them.
let queue = Promise.resolve();
// 'cancel' (map tiles that left the view) is read at once, not queued: a cancelled job still waiting here is answered without work
const cancelled = new Set();
self.onmessage = e => { if (e.data.type === 'cancel') { cancelled.add(e.data.id); return; } queue = queue.then(() => handle(e)); };
const handle = async ({data: m}) => {
    if (cancelled.delete(m.id)) { self.postMessage({id: m.id, failed: true, cancelled: true}); return; }
    if (m.type === 'setup') { setAssets(m.payload); genPack = m.gen ?? null; world = null; return; }
    if (m.type === 'worldgen') {   // the world generator's data before the block assets: 2D map (and finder) jobs only
        // more of the same game data (structure templates arriving, main.js installWorldgen): the map-only world stays, with
        // the new files (no rebuild, so the finder's next jobs don't pay for a new generator)
        if (world?.exact && !world.A && genPack && !world.unavailable && world.mapKey === mapKeyOf(m.gen, world.seed, world.dim)) {
            world.loader = packLoader(m.gen);
            world.ckey = world.genId = generatorId(m.gen, world.seed, world.features, world.structures, dimKey(world.dim, world.cut));
            world.finderLocator = null; world.sgP = null; if (world.sg !== undefined) world.sg = undefined;
        } else world = null;
        genPack = m.gen; return;
    }
    if (m.type === 'flush') { world = null; flushCaches(); return; }   // cold-start benchmark: forget generated chunks
    if (!world || world.seedKey !== String(m.seed) || !!world.exact !== !!m.exact || !!world.features !== !!m.features || (m.features && !!world.structures !== !!m.structures)
        || (m.exact && ((world.dim ?? 'overworld') !== (m.dim ?? 'overworld') || (m.dim === 'nether' && world.cut !== undefined && world.cut !== m.cut))))   // #dim: nether / end (exact generator only)
        world = makeWorld(m.seed, m.exact, genPack, {features: !!m.features, structures: m.structures !== false, persist: m.persist !== false, dim: m.dim ?? 'overworld', cut: m.cut ?? 100});
    let out;
    try { out = await runJob(world, m); }
    catch (e) { out = {msg: {id: m.id, failed: true, error: String(e?.stack ?? e)}, transfer: []}; }   // the job is dropped, not the worker
    cancelled.delete(m.id);   // called off while it ran: answered anyway
    self.postMessage(out.msg, out.transfer);
};
