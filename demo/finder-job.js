// finder-job.js — the finder's worker side (finder.js asks; world.js runJob hands 'find' jobs here). Runs on the worker's
// exact world (exact.js ExactWorld: its worldgen loader, noise generator and biome source) with a structure generator of
// its own that reads the structure templates (jigsaw starts need their sizes).
//
//   {op: 'cells', set, gx, gz, n}         → {starts}: an n×n block of a random_spread set's grid cells (locate.js cells)
//   {op: 'rings', set, i0, i1}            → {rings: [{ring, cx, cz, start}]}: concentric ring positions i0..i1-1, resolved
//   {op: 'detail', set, cx, cz}           → {detail: {bb, boxes, portal?} | null}: one start's pieces
//   {op: 'biome', ids, x, y, z, i0, i1}   → {hit: {i, x, y, z, biome} | null}: /locate biome over spiral positions [i0, i1)
//   {op: 'grid', tx, tz, bpp, S, y}       → {ids: Uint8Array(S*S)}: biome ids at block height y (point path, as the map's tiles)
import {gunzipSync} from './inflate.js';
import {parseNBT} from './nbt.js';

let mods = null;
const load = () => mods ??= Promise.all([import('./vanilla/structures/index.js'), import('./vanilla/structures/locate.js'), import('./vanilla/biome-locate.js')]);

// the last locator, kept across world rebuilds by the same generator (the block assets arriving rebuild the worker's world,
// but structure starts don't depend on them): its caches and parsed templates stay warm
let last = null;
async function locatorFor(world) {
    if (world.finderLocator) return world.finderLocator;
    if (last && last.id === world.genId) return world.finderLocator = last.L;
    const [{createStructureGenerator}, {createLocator}] = await load();
    const L = world.loader;
    const templates = id => { const [ns, p] = id.includes(':') ? id.split(':') : ['minecraft', id], f = `${ns}/structure/${p}.nbt`; return L.has(f) ? parseNBT(gunzipSync(L.bytes(f))) : null; };
    const sg = createStructureGenerator({seed: BigInt(world.seed), loader: L, generator: world.gen, biomeSource: world.bs, templates});
    world.finderLocator = createLocator(sg);
    last = {id: world.genId, L: world.finderLocator};
    return world.finderLocator;
}

export async function findJob(world, m) {
    const t0 = performance.now(), done = r => ({msg: {id: m.id, ...r, ms: performance.now() - t0}, transfer: r.ids ? [r.ids.buffer] : []});
    if (!world.exact) return done({failed: true, error: 'the finder needs the exact generator'});
    if (m.op === 'biome') {
        const [, , {searchRange}] = await load();
        return done({hit: searchRange(world.bs.getNoiseBiomeId, new Set(m.ids), m.x, m.y, m.z, m.i0, m.i1)});
    }
    if (m.op === 'grid') {
        const S = m.S, ids = new Uint8Array(S * S), x0 = m.tx * S * m.bpp, z0 = m.tz * S * m.bpp, qy = m.y >> 2;
        for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) ids[j * S + i] = world.bs.getNoiseBiomeId((x0 + i * m.bpp) >> 2, qy, (z0 + j * m.bpp) >> 2);
        return done({ids});
    }
    const L = await locatorFor(world);
    if (m.op === 'cells') return done({starts: L.cells(m.set, m.gx, m.gz, m.n)});
    if (m.op === 'nearest') {   // filter: {ids: [structure ids]} or {start: regex source} / {template: regex source} (variants)
        const f = m.filter, re = f?.re ? new RegExp(f.re) : null;
        const test = !f ? null : st => (!f.ids || f.ids.includes(st.id)) && (!re || re.test(st.info?.[f.field] ?? ''));
        return done(L.nearest(m.set, m.x, m.z, m.n, test, m.maxDist, m.timeLimit));
    }
    if (m.op === 'rings') {
        const all = L.sg.state.ringPositions(L.sg.sets.get(m.set).placement), out = [];
        for (let i = m.i0 ?? 0; i < Math.min(m.i1 ?? all.length, all.length); i++) {
            // box: only the rings whose first guess (before the biome search moves it, ≤ 112 blocks) is in [x0, z0, x1, z1)
            if (m.box) { const x = (all[i].ix << 4) + 8, z = (all[i].iz << 4) + 8; if (x < m.box[0] || z < m.box[1] || x >= m.box[2] || z >= m.box[3]) continue; }
            const [cx, cz] = all[i].resolve();
            out.push({ring: i, cx, cz, start: ann(L.startAt(m.set, cx, cz))});
        }
        return done({rings: out, count: all.length});
    }
    if (m.op === 'detail') {
        const st = L.startAt(m.set, m.cx, m.cz);
        return done({detail: st ? L.detail(st) : null});
    }
    return done({failed: true, error: 'unknown finder op ' + m.op});
}
