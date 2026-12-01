// structures.js — placing Minecraft's structure templates into the world, deterministically.
//
// Starts sit on a grid of regions (Minecraft's "spacing/separation" structure sets): one possible
// start per region, at a seeded random chunk. Any chunk can work out which structures overlap it
// from the seed alone, so chunks generate independently, in any order, on any worker.
//
// Jigsaw structures (villages, pillager outposts, trail ruins) grow from a start piece: every
// jigsaw block names a pool; a piece from that pool is attached through a jigsaw whose name
// matches the source's target, facing the opposite way, if its box doesn't collide with what's
// already placed. This is Minecraft's own algorithm, simplified (bounding boxes, FIFO order).
import {hash2, hashInt, SEA, HEIGHT, MINY} from './world.js';
// biome ids (as in world.js; repeated here because the two modules import each other)
const DEEP_OCEAN = 0, OCEAN = 1, BEACH = 2, PLAINS = 3, FOREST = 4, DESERT = 5, SNOWY_PLAINS = 6, TAIGA = 7, STONY_PEAKS = 8, SNOWY_PEAKS = 9;

let A = null, keysByPrefix = () => [];
const HOR = ['north', 'east', 'south', 'west'];
const DV = {north: [0, 0, -1], south: [0, 0, 1], east: [1, 0, 0], west: [-1, 0, 0], up: [0, 1, 0], down: [0, -1, 0]};
const OPP = {north: 'south', south: 'north', east: 'west', west: 'east', up: 'down', down: 'up'};
const strip = s => (s ?? '').replace('minecraft:', '');

export const DEFS = [
    {id: 'village', label: 'Village', spacing: 26, sep: 8, salt: 10387312, kind: 'jigsaw', depth: 6, maxDist: 80, flat: 7, carve: true,
        pools: {[PLAINS]: 'village/plains/town_centers', [DESERT]: 'village/desert/town_centers', [SNOWY_PLAINS]: 'village/snowy/town_centers', [TAIGA]: 'village/taiga/town_centers', [FOREST]: 'village/plains/town_centers'}},
    {id: 'outpost', label: 'Pillager outpost', spacing: 32, sep: 8, salt: 165745296, kind: 'jigsaw', depth: 7, maxDist: 80, flat: 8, carve: true,
        pools: {[PLAINS]: 'pillager_outpost/base_plates', [DESERT]: 'pillager_outpost/base_plates', [TAIGA]: 'pillager_outpost/base_plates', [SNOWY_PLAINS]: 'pillager_outpost/base_plates'}},
    {id: 'trail_ruins', label: 'Trail ruins (buried)', underground: true, spacing: 30, sep: 8, salt: 83469867, kind: 'jigsaw', depth: 7, maxDist: 80, bury: 14, ignoreAir: true,
        pools: {[TAIGA]: 'trail_ruins/tower', [FOREST]: 'trail_ruins/tower', [PLAINS]: 'trail_ruins/tower'}},
    {id: 'portal', label: 'Ruined portal', spacing: 28, sep: 10, salt: 34222645, kind: 'single', prefix: 'ruined_portal/portal_', land: true, sink: 3, ignoreAir: true},
    {id: 'igloo', label: 'Igloo', spacing: 24, sep: 8, salt: 14357618, kind: 'single', prefix: 'igloo/top', biomes: [SNOWY_PLAINS], carve: true},
    {id: 'well', label: 'Desert well', spacing: 16, sep: 4, salt: 30010, kind: 'single', prefix: 'desert_well/', biomes: [DESERT], carve: true, ignoreAir: true},
    {id: 'shipwreck', label: 'Shipwreck', spacing: 24, sep: 4, salt: 165745295, kind: 'single', prefix: 'shipwreck/', biomes: [OCEAN, DEEP_OCEAN, BEACH], floor: true, ignoreAir: true},
    {id: 'ocean_ruin', label: 'Ocean ruin', spacing: 20, sep: 8, salt: 14357621, kind: 'single', prefix: 'underwater_ruin/', biomes: [OCEAN, DEEP_OCEAN], floor: true, ignoreAir: true},
    {id: 'fossil', label: 'Fossil (underground)', underground: true, spacing: 10, sep: 3, salt: 14357921, kind: 'single', prefix: 'fossil/', exclude: '_coal', depthY: [-50, 30], ignoreAir: true},
];

export function setStructureAssets(payload) {
    A = payload; planCache.clear();   // plans made with other game data (the procedural stand-ins) no longer apply
    const names = Object.keys(A.templates ?? {});
    keysByPrefix = (p, ex) => names.filter(n => n.startsWith(p) && !(ex && n.includes(ex))).sort();
    A.byName = new Map(A.blockNames.map((n, i) => [n, i]));
    A.voidId = A.terrain.structureVoid; A.jigsawBlock = A.byName.get('minecraft:jigsaw');
    for (const t of Object.values(A.templates ?? {})) {
        t.jig = new Map(t.jigsaws.map(j => [j.x + ',' + j.y + ',' + j.z, j.final]));
        t.mins = [0, 0, 0];
    }
}
export const structuresAvailable = () => !!A && Object.keys(A.templates ?? {}).length > 0;

function rng(seed) { let s = seed | 0 || 1; return {next: () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; },
    int(n) { return Math.floor(this.next() * n); }}; }
const topEst = (world, x, z) => world.surfaceY(x, z);

// local template position -> rotated offset inside the piece's box
function rotXZ(lx, lz, r, sx, sz) {
    switch (r) { case 1: return [sz - 1 - lz, lx]; case 2: return [sx - 1 - lx, sz - 1 - lz]; case 3: return [lz, sx - 1 - lx]; default: return [lx, lz]; }
}
const rotFacing = (f, r) => HOR.includes(f) ? HOR[(HOR.indexOf(f) + r) % 4] : f;

function makePiece(name, rot, x, y, z, opts) {
    const t = A.templates[name], [sx, sy, sz] = t.size, w = rot % 2 ? sz : sx, d = rot % 2 ? sx : sz;
    return {name, rot, x, y, z, w, h: sy, d, ...opts};
}
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.z < b.z + b.d && b.z < a.z + a.d && a.y < b.y + b.h && b.y < a.y + a.h;

/** The start position of a def's structure in region (rx, rz), or null when it doesn't generate there. */
export function startOf(def, world, rx, rz) {
    const r = rng(hashInt(hashInt(world.seed, def.salt), rx * 73856093 ^ rz * 19349663));
    const cx = rx * def.spacing + r.int(def.spacing - def.sep), cz = rz * def.spacing + r.int(def.spacing - def.sep);
    const x = cx * 16 + 8, z = cz * 16 + 8, h = world.sample(x, z), b = world.b;
    if (def.kind === 'jigsaw' && !def.pools[b]) return null;
    if (def.biomes && !def.biomes.includes(b)) return null;
    if (def.land && (h < SEA + 1 || b === BEACH || b === STONY_PEAKS || b === SNOWY_PEAKS)) return null;
    if (def.flat) { let lo = h, hi = h; for (const [dx, dz] of [[-24, 0], [24, 0], [0, -24], [0, 24], [-16, -16], [16, 16]]) { const v = world.sample(x + dx, z + dz); lo = Math.min(lo, v); hi = Math.max(hi, v); } if (hi - lo > def.flat || lo < SEA) return null; }
    if (def.floor && h > SEA - 6) return null;
    if (def.id !== 'village' && (def.carve || def.id === 'portal') && nearVillage(world, x, z, 160)) return null;
    return {x, z, h, b, r};
}

function nearVillage(world, x, z, dist) {
    const v = DEFS[0], span = v.spacing * 16;
    for (let rz = Math.floor((z - dist) / span); rz <= Math.floor((z + dist) / span); rz++)
        for (let rx = Math.floor((x - dist) / span); rx <= Math.floor((x + dist) / span); rx++) {
            const s = startOf(v, world, rx, rz); if (s && Math.hypot(s.x - x, s.z - z) < dist) return true; }
    return false;
}
const planCache = new Map();
function plan(def, world, rx, rz) {
    const key = world.seed + ':' + def.id + ':' + rx + ':' + rz;
    if (planCache.has(key)) return planCache.get(key);
    let out = null;
    try { out = buildPlan(def, world, rx, rz); } catch (e) { console.warn('structure', def.id, e); }
    planCache.set(key, out);
    if (planCache.size > 600) planCache.delete(planCache.keys().next().value);
    return out;
}
function buildPlan(def, world, rx, rz) {
    const s = startOf(def, world, rx, rz);
    if (!s) return null;
    const {x, z, r} = s;
    if (def.kind === 'single') {
        const names = keysByPrefix(def.prefix, def.exclude);
        if (!names.length) return null;
        const name = names[r.int(names.length)], rot = r.int(4), t = A.templates[name];
        const w = rot % 2 ? t.size[2] : t.size[0], d = rot % 2 ? t.size[0] : t.size[2];
        let y;
        if (def.depthY) y = def.depthY[0] + r.int(def.depthY[1] - def.depthY[0]);
        else { y = Math.min(topEst(world, x - (w >> 1), z - (d >> 1)), topEst(world, x + (w >> 1), z + (d >> 1)), topEst(world, x, z));
            if (def.sink) y -= r.int(def.sink + 1); if (def.floor) y += 1; }
        return {def, pieces: [makePiece(name, rot, x - (w >> 1), y, z - (d >> 1), {proj: 'rigid', proc: null, ignoreAir: !!def.ignoreAir, carve: !!def.carve})]};
    }
    // jigsaw
    const startPool = A.pools[def.pools[s.b]];
    if (!startPool) return null;
    const pickFrom = pool => { const list = []; for (const e of pool.elements) for (let i = 0; i < e.w; i++) list.push(e);
        for (let i = list.length - 1; i > 0; i--) { const j = r.int(i + 1); [list[i], list[j]] = [list[j], list[i]]; } return [...new Set(list)]; };
    const startEl = pickFrom(startPool).find(e => e.locs.length && A.templates[e.locs[0]]);
    if (!startEl) return null;
    const rot0 = r.int(4), t0 = A.templates[startEl.locs[0]], w0 = rot0 % 2 ? t0.size[2] : t0.size[0], d0 = rot0 % 2 ? t0.size[0] : t0.size[2];
    const y0 = topEst(world, x, z) - (def.bury ?? 0);
    const pieces = [], queue = [];
    const add = (el, rot, px, py, pz, depth, usedJ) => {
        el.locs.forEach((loc, i) => { if (!A.templates[loc]) return;
            const p = makePiece(loc, rot, px, py, pz, {proj: el.proj, proc: el.proc, ignoreAir: !!def.ignoreAir || el.type === 'legacy_single_pool_element', carve: !!def.carve && el.proj === 'rigid', depth, usedJ});
            pieces.push(p); if (i === 0) queue.push(p); });
    };
    add(startEl, rot0, x - (w0 >> 1), y0, z - (d0 >> 1), 0, -1);
    while (queue.length && pieces.length < 160) {
        const piece = queue.shift(), t = A.templates[piece.name], [sx, , sz] = t.size;
        t.jigsaws.forEach((J, ji) => {
            if (ji === piece.usedJ) return;
            const poolName = strip(J.pool);
            if (!poolName || poolName === 'empty') return;
            const [ox, oz] = rotXZ(J.x, J.z, piece.rot, sx, sz), facing = rotFacing(J.facing, piece.rot), dv = DV[facing];
            const jx = piece.x + ox, jz = piece.z + oz, jy = piece.proj === 'terrain_matching' ? topEst(world, jx, jz) + J.y : piece.y + J.y;
            const pool = A.pools[poolName];
            const tries = piece.depth + 1 <= def.depth ? [pool, A.pools[pool?.fallback]] : [A.pools[pool?.fallback]];
            for (const P of tries) {
                if (!P) continue;
                for (const el of pickFrom(P)) {
                    if (el.type === 'empty_pool_element') return;
                    const ct = A.templates[el.locs[0]];
                    if (!ct) continue;
                    const rots = [0, 1, 2, 3].sort(() => r.next() - 0.5);
                    for (const rot of rots) {
                        const [csx, csy, csz] = ct.size;
                        for (let ci = 0; ci < ct.jigsaws.length; ci++) {
                            const C = ct.jigsaws[ci];
                            if (strip(C.name) !== strip(J.target) || rotFacing(C.facing, rot) !== OPP[facing]) continue;
                            const [cox, coz] = rotXZ(C.x, C.z, rot, csx, csz);
                            const px = jx + dv[0] - cox, pz = jz + dv[2] - coz;
                            const py = el.proj === 'terrain_matching' ? topEst(world, px, pz) : jy + dv[1] - C.y;
                            const cand = makePiece(el.locs[0], rot, px, py, pz, {});
                            // buildings stay on dry land (streets may cross water: their processors turn paths over water into planks)
                            if (el.proj === 'rigid' && [[0, 0], [cand.w - 1, 0], [0, cand.d - 1], [cand.w - 1, cand.d - 1], [cand.w >> 1, cand.d >> 1]].some(([ox, oz]) => world.surfaceY(cand.x + ox, cand.z + oz) < SEA - 1)) continue;
                            if (Math.abs(cand.x + cand.w / 2 - x) > def.maxDist || Math.abs(cand.z + cand.d / 2 - z) > def.maxDist) continue;
                            if (pieces.some(p => overlaps(p, cand))) continue;
                            add(el, rot, px, py, pz, piece.depth + 1, ci);
                            return;
                        }
                    }
                }
            }
        });
    }
    return {def, pieces};
}

/** Every structure piece whose box touches the given block rectangle. */
export function piecesIn(world, x0, z0, x1, z1) {
    if (!structuresAvailable()) return [];
    const out = [];
    for (const def of DEFS) {
        const span = def.spacing * 16, reach = def.kind === 'jigsaw' ? def.maxDist + 48 : 48;
        for (let rz = Math.floor((z0 - reach) / span); rz <= Math.floor((z1 + reach) / span); rz++)
            for (let rx = Math.floor((x0 - reach) / span); rx <= Math.floor((x1 + reach) / span); rx++) {
                const p = plan(def, world, rx, rz);
                if (p) for (const pc of p.pieces) if (pc.x <= x1 && pc.x + pc.w > x0 && pc.z <= z1 && pc.z + pc.d > z0) out.push(pc);
            }
    }
    return out;
}

/** Write pieces into a chunk's padded volume. tops(px,pz) = the column's surface y (for terrain-matching streets). */
export function stampPieces(vol, pieces, bx, bz, P, LAYER, tops, seed, topBlock) {
    const AIR = 0, DIRT = A.terrain.dirt, WATER = A.terrain.water;
    const inPad = (wx, wz) => wx >= bx - 1 && wx <= bx + 16 && wz >= bz - 1 && wz <= bz + 16;
    // "beard", like Minecraft's: under and around each rigid surface piece the ground is levelled to the
    // piece's floor, sloping back to the natural terrain one block per block of distance: higher ground is
    // cut away, lower ground built up. The new surface gets the column's own top block (grass, sand, snow).
    const R = 6, at = (col, y) => col + LAYER * (y - MINY + 1);
    for (const pc of pieces) if (pc.carve) {
        for (let wz = pc.z - R; wz < pc.z + pc.d + R; wz++) for (let wx = pc.x - R; wx < pc.x + pc.w + R; wx++) {
            if (!inPad(wx, wz)) continue;
            const d = Math.max(pc.x - wx, 0, wx - (pc.x + pc.w - 1), pc.z - wz, 0, wz - (pc.z + pc.d - 1));
            if (d > R) continue;
            const px = wx - bx + 1, pz = wz - bz + 1, col = px + P * pz, floor = pc.y - 1;
            const cutFrom = (d ? floor + d : floor) + 1, cutTo = Math.min(MINY + HEIGHT - 1, pc.y + pc.h + 6);
            let changed = false;
            // never open an air pocket under the sea or a river: below sea level, a wet column is cut to water
            const wet = tops(px, pz) < SEA - 1;
            for (let y = cutFrom; y <= cutTo; y++) { const i = at(col, y); if (vol[i] && (vol[i] !== WATER || y >= SEA)) { vol[i] = y < SEA && wet ? WATER : AIR; changed = true; } }
            for (let y = floor - d; y > MINY && y >= floor - d - 14; y--) { const i = at(col, y); if (A.stateFlags[vol[i]] & 1) break; vol[i] = DIRT; changed = true; }
            if (!changed) continue;
            // resurface: the column's new top solid block, if it now has air above it
            for (let y = Math.min(cutFrom, cutTo) - 1; y > MINY && y >= floor - d - 15; y--) {
                const i = at(col, y); if (!(A.stateFlags[vol[i]] & 1)) continue;
                if (!vol[i + LAYER]) vol[i] = topBlock?.(px, pz) ?? A.terrain.grass;
                break;
            }
        }
    }
    const blockName = id => A.blockNames[A.stateBlock[id]];
    for (const pc of pieces) {
        const t = A.templates[pc.name], [sx, , sz] = t.size, n = t.state.length;
        const procs = pc.proc ? A.processors[pc.proc] ?? [] : [];
        for (let i = 0; i < n; i++) {
            const lx = t.pos[i * 3], ly = t.pos[i * 3 + 1], lz = t.pos[i * 3 + 2];
            const [ox, oz] = rotXZ(lx, lz, pc.rot, sx, sz), wx = pc.x + ox, wz = pc.z + oz;
            if (!inPad(wx, wz)) continue;
            const px = wx - bx + 1, pz = wz - bz + 1;
            const wy = pc.proj === 'terrain_matching' ? tops(px, pz) + ly : pc.y + ly;
            if (wy <= MINY || wy >= MINY + HEIGHT) continue;
            let id = t.ids[t.state[i]];
            if (A.stateBlock[id] === A.jigsawBlock) id = t.jig.get(lx + ',' + ly + ',' + lz) ?? AIR;
            if (id === A.voidId) continue;
            if (id === AIR && pc.ignoreAir) continue;
            const vi = px + P * (pz + P * (wy - MINY + 1));
            let skip = false;
            for (const pr of procs) {
                const h = hash2(seed ^ 0x5bd1e995, wx * 31 + wy, wz * 17 - wy);
                if (pr.kind === 'rot') { if (h > pr.integrity) { skip = true; break; } continue; }
                if (pr.kind === 'ignore') { if (pr.blocks.includes(blockName(id))) { skip = true; break; } continue; }
                for (const rule of pr.rules) {
                    const inOk = rule.in.t === 'always_true' || rule.in.t === 'always' ? true
                        : rule.in.t === 'block_match' ? blockName(id) === rule.in.block
                        : rule.in.t === 'random_block_match' ? blockName(id) === rule.in.block && h < rule.in.p : false;
                    if (!inOk) continue;
                    const locOk = rule.loc.t === 'always_true' || rule.loc.t === 'always' ? true : rule.loc.t === 'block_match' ? blockName(vol[vi]) === rule.loc.block : false;
                    if (locOk) { id = rule.out; break; }
                }
            }
            if (skip) continue;
            vol[vi] = A.stateRot[id * 4 + pc.rot];
        }
    }
}

/** Nearest generating starts of a def to (x,z), searching outward ring by ring. */
export function findNearest(world, defId, x, z, maxRings = 12) {
    const def = DEFS.find(d => d.id === defId), span = def.spacing * 16, rx0 = Math.floor(x / span), rz0 = Math.floor(z / span);
    let best = null;
    for (let ring = 0; ring <= maxRings; ring++) {
        for (let rz = rz0 - ring; rz <= rz0 + ring; rz++) for (let rx = rx0 - ring; rx <= rx0 + ring; rx++) {
            if (Math.max(Math.abs(rx - rx0), Math.abs(rz - rz0)) !== ring) continue;
            const s = startOf(def, world, rx, rz);
            if (s) { const d = Math.hypot(s.x - x, s.z - z); if (!best || d < best.d) best = {x: s.x, z: s.z, d, y: Math.max(SEA, Math.ceil(s.h))}; }
        }
        if (best && best.d < (ring) * span) break;
    }
    return best;
}
/** Starts inside a rectangle (for the 2D map's icons). */
export function startsIn(world, x0, z0, x1, z1, limit = 400) {
    const out = [];
    for (const def of DEFS) {
        const span = def.spacing * 16;
        if ((x1 - x0) / span * (z1 - z0) / span > limit) continue;
        for (let rz = Math.floor(z0 / span); rz <= Math.floor(z1 / span); rz++) for (let rx = Math.floor(x0 / span); rx <= Math.floor(x1 / span); rx++) {
            const s = startOf(def, world, rx, rz); if (s) out.push({id: def.id, label: def.label, x: s.x, z: s.z});
        }
    }
    return out;
}
