// finds-job.js — the Seed finder's "Search my seed" decoration finds (dungeons and their spawner's mob, desert wells, fossils,
// amethyst geodes): the Explorer's own exact pipeline (exact.js ExactWorld with features and structures, decorate.js), which
// reports them as decoration places them (ExactWorld.takeFinds). Run in finds-worker.js; tools/vtest/my-seed-engine.mjs runs it
// in Node. No chunks are kept or saved: only the decoration's own records, as in the Explorer's workers.
//
//   setPack(pack)                               the game data, templates included (exact.js packWorldgen)
//   await findsJob({seed, chunks: [[cx, cz]…]}) → {finds: [[feature id, x, y, z, mob?]…]}: what the decoration of those chunks
//                                                (and the neighbours it needs) placed since the last job
import {ExactWorld} from './exact.js';

let pack = null, world = null;
export function setPack(p) { pack = p; world = null; }

export async function findsJob(m) {
    if (!pack) throw new Error('no game data yet');
    if (!world || world.seed !== String(m.seed)) {
        world = new ExactWorld(String(m.seed), pack, null, {features: true, structures: true, persist: false});
        await world.ready();
        if (!world.deco) throw new Error('the decoration stage could not be set up' + (world.setupLast ? ` (${world.setupLast})` : ''));
    }
    for (const [cx, cz] of m.chunks) world.deco.decorateChunk(cx, cz);
    return {finds: world.takeFinds()};
}
