// spawn-worker.js — the /spawn/ tool's worker (spawn-api.js starts it). It builds the exact generator for a seed (chunkgen.js, as
// exact.js does) and answers with demo/spawn.js (the world spawn) and the structure locator (strongholds). Nothing of the
// Explorer's renderer, block assets or chunk cache is loaded.
//
//   {type: 'data', pack, templates}                      the game data (exact.js packWorldgen); templates: whether the
//                                                        structure templates are in it (the exact spawn needs them)
//   {id, op: 'origin', seed}                             → {origin}: the climate search (worldgen data only, ~20 ms)
//   {id, op: 'spawn', seed}                              → {spawn}: the world spawn block (decorates the spawn chunk, a few s);
//                                                          progress: {id, progress: {i, cx, cz}} before each chunk
//   {id, op: 'rings', seed}                              → {rings: [{n, ring, cx, cz, x, z, lx, lz}…]}: all strongholds
//   {id, op: 'portal', seed, cx, cz}                     → {portal: [x, y, z] | null}: a stronghold's portal room
import {packLoader} from './exact.js';
import {createChunkGenerator} from './vanilla/chunkgen.js';
import {findSpawnOrigin, findWorldSpawn} from './spawn.js';
import {gunzipSync} from './inflate.js';
import {parseNBT} from './nbt.js';

let pack = null, hasTemplates = false, packSeq = 0, world = null, queue = Promise.resolve();
const STRONGHOLDS = 'minecraft:strongholds';

function worldFor(seed) {
    const key = seed + '|' + packSeq;
    if (world?.key === key) return world;
    const loader = packLoader(pack), cg = createChunkGenerator(seed, loader);
    world = {key, seed, loader, cg, origin: null, spawn: null, sg: null, locator: null, deco: null};
    return world;
}
const templatesOf = L => id => { const [ns, p] = id.includes(':') ? id.split(':') : ['minecraft', id], f = `${ns}/structure/${p}.nbt`; return L.has(f) ? parseNBT(gunzipSync(L.bytes(f))) : null; };
async function structures(w) {
    if (!w.sg) {
        const [{createStructureGenerator}, {createLocator}] = await Promise.all([import('./vanilla/structures/index.js'), import('./vanilla/structures/locate.js')]);
        w.sg = createStructureGenerator({seed: BigInt(w.seed), loader: w.loader, generator: w.cg.gen, biomeSource: w.cg.biomes, templates: templatesOf(w.loader)});
        w.locator = createLocator(w.sg);
    }
    return w.sg;
}
/** The concentric ring each stronghold index is on (ChunkGeneratorStructureState: ring sizes grow with the spread). */
function ringOf(count, spread0) {
    const out = [];
    let pos = 0, circle = 0, spread = spread0;
    for (let i = 0; i < count; i++) {
        out.push(circle);
        if (++pos === spread) { circle++; pos = 0; spread += 2 * spread / (circle + 1) | 0; spread = Math.min(spread, count - i); }
    }
    return out;
}

async function handle(m) {
    if (m.type === 'data') { pack = m.pack; hasTemplates = !!m.templates; packSeq++; world = null; return; }
    try {
        if (!pack) throw new Error('no game data yet');
        const w = worldFor(String(m.seed)), t0 = performance.now();
        if (m.op === 'origin') {
            w.origin ??= findSpawnOrigin(w.cg.gen);
            self.postMessage({id: m.id, origin: w.origin, ms: performance.now() - t0});
            return;
        }
        if (m.op === 'spawn') {
            if (!hasTemplates) throw new Error('the structure templates are still loading');
            if (!w.spawn) {
                const sg = await structures(w);
                if (!w.deco) {
                    const [{createDecorator}, {createPlacer}] = await Promise.all([import('./vanilla/decorate.js'), import('./vanilla/structures/place.js')]);
                    // small caches: a spawn needs one decorated chunk (5×5 terrain chunks), rarely a few more
                    w.deco = createDecorator(w.cg, w.loader, {mode: 'shared', cacheChunks: 64, hot: 12, finalsCache: 2});
                    w.deco.setStructures({sg, placer: createPlacer(sg, w.deco.B)});
                }
                w.origin ??= findSpawnOrigin(w.cg.gen);
                const r = await findWorldSpawn({gen: w.cg.gen, B: w.deco.B, origin: w.origin, chunkAt: (cx, cz) => w.deco.decorateChunk(cx, cz),
                    onChunk: (i, cx, cz) => self.postMessage({id: m.id, progress: {i, cx, cz}})});
                // the surface around the spawn (for the page's picture): the spawn chunk's top blocks and heights
                const c = w.deco.decorateChunk(r.chunk[0], r.chunk[1]), top = [];
                for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) { const h = c.heightmaps.MOTION_BLOCKING[z * 16 + x]; top.push(h - 1 >= c.minY ? c.blockAt(x, h - 1, z).replace(/^minecraft:|\[.*$/g, '') : 'air'); }
                const [sx, sy, sz] = r.pos;
                w.spawn = {...r, standOn: c.blockAt(sx & 15, sy - 1, sz & 15).replace(/^minecraft:/, ''), biome: c.biomeAt(sx & 15, sy, sz & 15), top};
                w.deco = null;   // its chunk records (a few MB) aren't needed again for this seed
            }
            self.postMessage({id: m.id, spawn: w.spawn, ms: performance.now() - t0});
            return;
        }
        if (m.op === 'rings') {
            await structures(w);
            // the game's ring order (locate.js rings()), resolved one at a time: each one's biome search (~25 ms) is most of the
            // work, so the page gets every finished ring as a progress message and draws the inner rings first
            const set = w.sg.sets.get(STRONGHOLDS), p = set.placement, ringNo = ringOf(p.count, p.spread), all = w.sg.state.ringPositions(p), out = [];
            for (let i = 0; i < all.length; i++) {
                const [cx, cz] = all[i].resolve(), st = w.locator.startAt(STRONGHOLDS, cx, cz);
                out.push({n: i + 1, ring: ringNo[i] + 1, cx, cz, x: st?.x ?? (cx << 4), z: st?.z ?? (cz << 4), lx: st?.lx ?? cx << 4, lz: st?.lz ?? cz << 4, ok: !!st});
                if (i + 1 < all.length && ringNo[i + 1] !== ringNo[i]) self.postMessage({id: m.id, progress: {rings: out.slice()}});
            }
            self.postMessage({id: m.id, rings: out, distance: p.distance, spread: p.spread, count: p.count, ms: performance.now() - t0});
            return;
        }
        if (m.op === 'portal') {
            await structures(w);
            const st = w.locator.startAt(STRONGHOLDS, m.cx, m.cz);
            self.postMessage({id: m.id, portal: st ? w.locator.detail(st)?.portal ?? null : null, ms: performance.now() - t0});
            return;
        }
        throw new Error('unknown op ' + m.op);
    } catch (e) {
        self.postMessage({id: m.id, failed: true, error: String(e?.message ?? e)});
    }
}
self.onmessage = e => { queue = queue.then(() => handle(e.data)); };
