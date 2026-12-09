// finder-job.js — the finder's worker side (finder.js asks; world.js runJob hands 'find' jobs here). Runs on the worker's
// exact world (exact.js ExactWorld: its worldgen loader, noise generator and biome source) with a structure generator of
// its own that reads the structure templates (jigsaw starts need their sizes).
//
//   {op: 'cells', set, gx, gz, n}         → {starts}: an n×n block of a random_spread set's grid cells (locate.js cells)
//   {op: 'rings', set, i0, i1}            → {rings: [{ring, cx, cz, start}]}: concentric ring positions i0..i1-1, resolved
//   {op: 'detail', set, cx, cz}           → {detail: {bb, boxes, portal?} | null}: one start's pieces
//   {op: 'biome', ids, x, y, z, i0, i1, skip?, onlyY?} → {hit: {i, x, y, z, biome} | null}: /locate biome over spiral positions
//                                         [i0, i1); skip: patch cells (patchKey) whose columns, and those next to them, don't count;
//                                         onlyY: sample that one Y instead of the game's 64-block steps up and down
//   {op: 'patch', ids, x, y, z, onlyY?}   → {cells: Float64Array, mid: {x, y, z}, samples, capped}: the patch around a hit and its
//                                         middle, filled every 32 blocks at the Ys the search samples (onlyY, or every 64 up and down)
//   {op: 'grid', tx, tz, bpp, S, y}       → {ids: Uint8Array(S*S)}: biome ids at block height y (point path, as the map's tiles)
//   {op: 'slime' | 'heights', …}            → my-seed-ops.js (the Seed finder's "Search my seed": slime chunks, terrain heights)
import {gunzipSync} from './inflate.js';
import {parseNBT} from './nbt.js';

let mods = null;
const load = () => mods ??= Promise.all([import('./vanilla/structures/index.js'), import('./vanilla/structures/locate.js'), import('./vanilla/biome-locate.js'), import('./vanilla/structures/types.js')]);

// the last locator, kept across world rebuilds by the same generator (the block assets arriving rebuild the worker's world,
// but structure starts don't depend on them): its caches and parsed templates stay warm
let last = null;
async function locatorFor(world) {
    if (world.finderLocator) return world.finderLocator;
    if (last && last.id === world.genId) return world.finderLocator = last.L;
    const [{createStructureGenerator}, {createLocator}] = await load();
    const L = world.loader;
    const templates = id => { const [ns, p] = id.includes(':') ? id.split(':') : ['minecraft', id], f = `${ns}/structure/${p}.nbt`; return L.has(f) ? parseNBT(gunzipSync(L.bytes(f))) : null; };
    // the world's own dimension: its structure sets (nether complexes, end cities…), generator and biome source
    const sg = createStructureGenerator({seed: BigInt(world.seed), loader: L, generator: world.gen, biomeSource: world.bs, templates, dimension: world.dim ?? 'overworld'});
    world.finderLocator = createLocator(sg);
    last = {id: world.genId, L: world.finderLocator};
    return world.finderLocator;
}

// biome patches (finder.js: the Biomes section's next patch): 32-block cells, one number each; the fill stops 8000 blocks out or
// at 65,536 cells (an ocean), and a column counts as in a patch when its cell or one next to it is
const PATCH_STEP = 32, PATCH_R = 250, PATCH_MAX = 65536;
const patchKey = (x, z) => (Math.floor(x / PATCH_STEP) + 2 ** 20) * 2 ** 21 + Math.floor(z / PATCH_STEP) + 2 ** 20;
function nearPatch(skip, x, z) {
    const cx = Math.floor(x / PATCH_STEP) + 2 ** 20, cz = Math.floor(z / PATCH_STEP) + 2 ** 20;
    for (let i = -1; i <= 1; i++) for (let k = -1; k <= 1; k++) if (skip.has((cx + i) * 2 ** 21 + cz + k)) return true;
    return false;
}

export async function findJob(world, m) {
    const t0 = performance.now(), done = r => ({msg: {id: m.id, ...r, ms: performance.now() - t0}, transfer: r.ids ? [r.ids.buffer] : []});
    if (!world.exact) return done({failed: true, error: 'the finder needs the exact generator'});
    if (m.op === 'biome') {
        const [, , {searchRange}] = await load();
        // the page's biome ids (exact.js VBIOMES) → this dimension's generator ids (world.gid maps them the other way)
        const want = new Set(); world.gid.forEach((page, g) => { if (m.ids.includes(page)) want.add(g); });
        let get = world.bs.getNoiseBiomeId, opts = m.onlyY !== undefined ? {minY: m.onlyY - 1, maxY: m.onlyY - 1} : {};
        if (m.skip?.length) {   // "next patch": columns in or next to a visited patch answer no biome (one check a column)
            const skip = new Set(m.skip), bs = world.bs;
            let lx = NaN, lz = NaN, out = false;
            get = (qx, qy, qz) => {
                if (qx !== lx || qz !== lz) { lx = qx; lz = qz; out = nearPatch(skip, qx << 2, qz << 2); }
                return out ? -1 : bs.getNoiseBiomeId(qx, qy, qz);
            };
        }
        return done({hit: searchRange(get, want, m.x, m.y, m.z, m.i0, m.i1, opts)});
    }
    if (m.op === 'patch') {   // flood fill from the hit, 4-connected, on a 32-block grid through it (as the search steps)
        const [, , {sampleYs, LOCATE_BIOME: LB}] = await load();
        const want = new Set(); world.gid.forEach((page, g) => { if (m.ids.includes(page)) want.add(g); });
        // a column is in the patch when the biome is at any of the Ys the search samples (the layer's one Y, or every 64 blocks
        // up and down): the same test as the search, so a column it could answer next to the patch is in it. A layer's first find
        // is /locate's, which may be at another Y: its own Y too
        const ys = m.onlyY !== undefined ? [...new Set([m.onlyY, m.y])] : sampleYs(m.y, LB.minY + 1, LB.maxY + 1, LB.stepY), qys = ys.map(v => v >> 2);
        const yAt = (qx, qz) => { for (let k = 0; k < qys.length; k++) if (want.has(world.bs.getNoiseBiomeId(qx, qys[k], qz))) return ys[k]; return null; };
        const seen = new Set([0]), cells = [patchKey(m.x, m.z)], queue = [0, 0], pys = [m.y];   // pys: the Y each filled sample has the biome at
        let capped = false;
        for (let q = 0; q < queue.length; q += 2) {
            for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                const i = queue[q] + dx, k = queue[q + 1] + dz, id = (i + PATCH_R) * (2 * PATCH_R + 1) + k + PATCH_R;
                if (Math.abs(i) > PATCH_R || Math.abs(k) > PATCH_R) { capped = true; continue; }
                if (seen.has(id)) continue;
                seen.add(id);
                const bx = m.x + i * PATCH_STEP, bz = m.z + k * PATCH_STEP;
                const y = yAt(bx >> 2, bz >> 2);
                if (y === null) continue;
                if (cells.length >= PATCH_MAX) { capped = true; break; }
                cells.push(patchKey(bx, bz)); queue.push(i, k); pys.push(y);
            }
            if (cells.length >= PATCH_MAX) break;
        }
        // the patch's middle: the filled sample nearest the mean of them all, so it is in the biome even for a crescent or a ring
        let mi = 0, mk = 0;
        for (let q = 0; q < queue.length; q += 2) { mi += queue[q]; mk += queue[q + 1]; }
        mi /= queue.length / 2; mk /= queue.length / 2;
        let best = 0, bd = Infinity;
        for (let q = 0; q < queue.length; q += 2) { const d = (queue[q] - mi) ** 2 + (queue[q + 1] - mk) ** 2; if (d < bd) { bd = d; best = q; } }
        const mid = {x: m.x + queue[best] * PATCH_STEP, y: pys[best / 2], z: m.z + queue[best + 1] * PATCH_STEP};
        return done({cells: Float64Array.from(cells), mid, samples: cells.length, capped});
    }
    if (m.op === 'grid') {
        const S = m.S, ids = new Uint8Array(S * S), x0 = m.tx * S * m.bpp, z0 = m.tz * S * m.bpp, qy = m.y >> 2;
        for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) ids[j * S + i] = world.gid[world.bs.getNoiseBiomeId((x0 + i * m.bpp) >> 2, qy, (z0 + j * m.bpp) >> 2)];   // page ids
        return done({ids});
    }
    if (m.op === 'slime' || m.op === 'heights') {   // the Seed finder's "Search my seed" steps (my-seed-ops.js)
        const ops = await import('./my-seed-ops.js');
        if (m.op === 'slime') return done(ops.slimeJob({...m, seed: world.seed}));
        const r = ops.heightsJob(world, m);
        return {msg: {id: m.id, ...r, ms: performance.now() - t0}, transfer: [r.top.buffer, r.wet.buffer]};
    }
    const L = await locatorFor(world), [, , , {STRUCTURE_TYPES}] = await load();
    // end cities: whether the city has a ship (its pieces, generated here: a few ms a city) goes into the start's info
    const ann = st => {
        if (!st || st.id !== 'minecraft:end_city' || st.info?.ship !== undefined) return st;
        const s = L.sg.getStructure(st.id), stub = STRUCTURE_TYPES[s.type]?.(L.sg.makeContext(s, st.cx, st.cz), s.def);
        const pieces = typeof stub?.pieces === 'function' ? stub.pieces() : stub?.pieces ?? [];
        st.info = {...st.info, ship: pieces.some(q => /end_city\/ship/.test(q.templateId ?? '')) ? 'ship' : ''};
        return st;
    };
    // a set this world doesn't place (a superflat world places only its own few): nothing anywhere
    if (m.set && !L.sg.sets.has(m.set)) return done(m.op === 'rings' ? {rings: [], count: 0} : m.op === 'detail' ? {detail: null} : m.op === 'nearest' ? {starts: [], reach: m.maxDist ?? 0} : {starts: []});
    if (m.op === 'cells') return done({starts: L.cells(m.set, m.gx, m.gz, m.n).map(ann)});
    if (m.op === 'nearest') {   // filter: {ids: [structure ids]} and/or {field, re} (variants: a village's start piece, a portal's template, a ship)
        const f = m.filter, re = f?.re ? new RegExp(f.re) : null;
        const test = !f ? null : st => (!f.ids || f.ids.includes(st.id)) && (!re || re.test(ann(st).info?.[f.field] ?? ''));
        const r = L.nearest(m.set, m.x, m.z, m.n, test, m.maxDist, m.timeLimit);
        r.starts.forEach(ann);
        return done(r);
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
        const st = ann(L.startAt(m.set, m.cx, m.cz));
        return done({detail: st ? {...L.detail(st), ship: st.info?.ship === 'ship'} : null});
    }
    return done({failed: true, error: 'unknown finder op ' + m.op});
}
