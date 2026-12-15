// finds-job.js — the Seed finder's "Search my seed" decoration finds (dungeons and their spawner's mob, desert wells, fossils,
// amethyst geodes, lava lakes): the Explorer's own exact pipeline (exact.js ExactWorld with features and structures,
// decorate.js), which reports them as decoration places them (ExactWorld.takeFinds). Run in finds-worker.js;
// tools/vtest/my-seed-engine.mjs runs it in Node. No chunks are kept or saved: only the decoration's own records, as in the
// Explorer's workers.
//
//   setPack(pack)                               the game data, templates included (exact.js packWorldgen)
//   await findsJob({seed, chunks: [[cx, cz]…]}) → {finds: [[feature id, x, y, z, mob?, alone?, blocks?]…]}: what the decoration
//                                                of those chunks (and the neighbours it needs) placed since the last job
//
// Lava lakes (lake_lava_underground, lake_lava_surface) aren't among the Explorer's finds, so they're picked up here, beside
// exact.js's own reporting (decoration's K.onPlaced, wrapped): each at the middle of its lava, y its top layer, with how many
// lava blocks it has in the finished chunks (each lake once, however often a rebuilt chunk's decoration places it again). Like a dungeon, a lake is checked
// against its chunk decorated before any neighbour (vanilla/alone.js): alone '' when it isn't there then (it depends on the
// order the game decorates the chunks around it).
import {ExactWorld} from './exact.js';
import {createAlone} from './vanilla/alone.js';
import {createPlacer} from './vanilla/structures/place.js';
import {LAVA_ID} from './vanilla/surface.js';
import {atLeast} from './vanilla/version.js';

export const LAKE_IDS = new Set(['minecraft:lake_lava_underground', 'minecraft:lake_lava_surface']);

let pack = null, world = null, lakes = [], alone = null, seenLakes = new Set();
export function setPack(p) { pack = p; world = null; }

/** The lava a lake left in the finished chunks (finalOf(cx, cz) → decorate.js's final chunk): its blocks in the lake's
 *  16 × 8 × 16 box (LakeFeature: from the origin −8, −4, −8 since 26.1, before that from the origin's corner), as
 *  [x, top y, z, count] (x, z: the middle of the lava), or null if none. */
function lavaOf(finalOf, legacy, ox, oy, oz) {
    const x0 = legacy ? ox : ox - 8, z0 = legacy ? oz : oz - 8, y0 = oy - 4;
    let n = 0, sx = 0, sz = 0, top = -Infinity;
    for (let x = x0; x < x0 + 16; x++) for (let z = z0; z < z0 + 16; z++) {
        const c = finalOf(x >> 4, z >> 4);
        for (let y = y0; y < y0 + 8; y++) {
            if (y < c.minY || y >= c.minY + c.height || c.blocks[((y - c.minY) * 16 + (z & 15)) * 16 + (x & 15)] !== LAVA_ID) continue;
            n++; sx += x; sz += z; if (y > top) top = y;
        }
    }
    return n ? [Math.round(sx / n), top, Math.round(sz / n), n] : null;
}

export async function findsJob(m) {
    if (!pack) throw new Error('no game data yet');
    if (!world || world.seed !== String(m.seed)) {
        world = new ExactWorld(String(m.seed), pack, null, {features: true, structures: true, persist: false});
        await world.ready();
        if (!world.deco) throw new Error('the decoration stage could not be set up' + (world.setupLast ? ` (${world.setupLast})` : ''));
        const K = world.deco.K, own = K.onPlaced;
        lakes = []; alone = null; seenLakes = new Set();
        K.onPlaced = (id, x, y, z, r) => {
            own?.(id, x, y, z, r);
            const k = id + x + ',' + y + ',' + z;
            if (LAKE_IDS.has(id) && !seenLakes.has(k)) { seenLakes.add(k); lakes.push({id, x, y, z}); }
        };
    }
    const finals = new Map(), finalOf = (cx, cz) => { const k = cx + ',' + cz; let c = finals.get(k); if (!c) finals.set(k, c = world.deco.decorateChunk(cx, cz)); return c; };
    for (const [cx, cz] of m.chunks) finalOf(cx, cz);
    const finds = world.takeFinds(), K = world.deco.K, legacy = !!K.legacy && !atLeast(K.version, '26.1');
    // (a lake's box can reach chunks not asked for: finishing them decorates more, and any lake that turns up then is
    // reported with the next job)
    const todo = lakes; lakes = [];
    for (const {id, x, y, z} of todo) {
        const l = lavaOf(finalOf, legacy, x, y, z);
        if (!l) continue;
        // the same lake when the chunk is decorated before its neighbours (an order the game can take too)?
        alone ??= createAlone({cg: world.cg, loader: world.loader, setup: d => {
            const sg = world.newStructureGen(), p = createPlacer(sg, d.B);
            d.setStructures({sg, placer: p});
        }});
        const there = alone.placed(x >> 4, z >> 4, (i, ax, ay, az) => LAKE_IDS.has(i) ? [i, ax, ay, az] : undefined).some(a => a[0] === id && a[1] === x && a[2] === y && a[3] === z);
        finds.push([id, l[0], l[1], l[2], undefined, there ? undefined : '', l[3]]);
    }
    return {finds};
}
