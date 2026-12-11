// loot-scan.js — the /loot/ tool's search: every loot container that world generation places in an area of a seed, with the
// loot-table seed the game gives it (vanilla/loot-hook.js, reported by the exact generator while it decorates the chunks), and
// its contents when first opened (loot.js). Used by loot-worker.js in the browser and by tools/loot/verify.mjs in Node.
//
//   const scan = createLootScan({seed, loader, lootJson, dim});   // loader: exact.js packLoader-like {json, has, bytes}
//   scan.run({x, z, radius, dungeons}, progress) → {chests: [...], chunks, starts, ms}
//   chest: {kind, structure, x, y, z, table, seed (string), block, template, piece, slots: [stack|null…] | items (brushable:
//   the one item brushing gives), warnings, order?: 'seed' (another seed if the neighbouring chunks are decorated first: alt
//   is that chest) | 'alone' (only there if this chunk goes first) | 'shared' (only there if its neighbours go first)}
import {createChunkGenerator} from './vanilla/chunkgen.js';
import {createStructureGenerator} from './vanilla/structures/index.js';
import {createLocator} from './vanilla/structures/locate.js';
import {createPlacer} from './vanilla/structures/place.js';
import {createDecorator} from './vanilla/decorate.js';
import {LOOT} from './vanilla/loot-hook.js';
import {createLoot} from './loot.js';
import {gunzipSync} from './inflate.js';
import {parseNBT} from './nbt.js';

const T = n => 'minecraft:chests/' + n;
// StructurePiece.createChest / createDispenser callers: the piece type → the table the game passes
const PIECE_TABLES = {
    'minecraft:tedp': T('desert_pyramid'), 'minecraft:tejp': T('jungle_temple'), 'minecraft:btp': T('buried_treasure'),
    'minecraft:shcc': T('stronghold_corridor'), 'minecraft:shli': T('stronghold_library'), 'minecraft:shrc': T('stronghold_crossing'),
    'minecraft:nesclt': T('nether_bridge'), 'minecraft:nescrt': T('nether_bridge'),
};
const DISPENSER_TABLES = {'minecraft:tejp': T('jungle_temple_dispenser')};
// containers by block (getAvailableSlots: the container's size)
const SIZE = {chest: 27, trapped_chest: 27, barrel: 27, dispenser: 9, dropper: 9, crafter: 9, hopper: 5, minecart: 27, decorated_pot: 1};
const sizeOf = b => SIZE[(b ?? 'chest').replace('minecraft:', '')] ?? (/shulker_box$/.test(b) ? 27 : 27);
// pieces that can hold loot (so only their chunks are decorated)
const CODE_LOOT = new Set([...Object.keys(PIECE_TABLES), 'minecraft:mscorridor']);
const TEMPLATE_LOOT = new Set(['minecraft:iglu', 'minecraft:shipwreck', 'minecraft:orp', 'minecraft:rupo', 'minecraft:ecp', 'minecraft:wmp']);

export function createLootScan({seed, loader, lootJson, dim = 'overworld', cacheChunks = 400, hot = 16, protoCache = 300}) {
    seed = String(seed);
    const cg0 = createChunkGenerator(seed, loader, {dimension: dim});
    // the no-features chunks, kept (least recently used out) so the second decoration order below needn't build them again
    const protos = new Map();
    const cg = Object.assign(Object.create(Object.getPrototypeOf(cg0)), cg0, {
        generateChunkNoFeatures(cx, cz, opts) {
            const k = cx + ',' + cz;
            let c = protos.get(k);
            if (c) { protos.delete(k); protos.set(k, c); }
            else {
                c = cg0.generateChunkNoFeatures(cx, cz, opts);
                c = {...c, blocks: c.blocks.slice(), heightmap: c.heightmap.slice()};
                protos.set(k, c);
                while (protos.size > protoCache) protos.delete(protos.keys().next().value);
            }
            return {...c, blocks: c.blocks.slice(), heightmap: c.heightmap.slice()};
        },
    });
    const templates = id => { const [ns, p] = id.includes(':') ? id.split(':') : ['minecraft', id], f = `${ns}/structure/${p}.nbt`; return loader.has(f) ? parseNBT(gunzipSync(loader.bytes(f))) : null; };
    const sg = createStructureGenerator({seed: BigInt(seed), loader, generator: cg.gen, biomeSource: cg.biomes, templates, dimension: dim});
    const locator = createLocator(sg);
    const deco = createDecorator(cg, loader, {cacheChunks, hot, finalsCache: 1});
    const placer = createPlacer(sg, deco.B);
    deco.setStructures({sg, placer});
    // The game decorates a chunk once its neighbours have terrain, in whatever order its threads get there, and a neighbour that
    // was decorated first can change what this chunk's decoration finds (a tree beside a temple, a lake beside a mineshaft).
    // So each chunk is decorated twice: on the shared world after its neighbours in this list ("shared"), and on its own, before
    // any neighbour ("alone"). Where the two disagree, the chest depends on that order and is marked as such.
    // (its own structure generator: pieces remember what they placed, such as a temple's height and its chests, per world)
    const sgSolo = createStructureGenerator({seed: BigInt(seed), loader, generator: cg.gen, biomeSource: cg.biomes, templates, dimension: dim});
    const solo = createDecorator(cg, loader, {cacheChunks: 12, hot: 12, finalsCache: 1});
    solo.setStructures({sg: sgSolo, placer: createPlacer(sgSolo, solo.B)});
    const loot = createLoot(lootJson);
    const lootTemplates = new Map();   // template id → whether it can hold loot (a container with a LootTable, a data marker)
    function templateLoot(id) {
        let v = lootTemplates.get(id);
        if (v === undefined) {
            const t = placer.template(id);
            v = t.lists.some(l => l.some(b => b.nbt && (b.nbt.LootTable || (b.nbt.mode === 'DATA'))));
            lootTemplates.set(id, v);
        }
        return v;
    }
    function elementLoot(el) {
        if (!el) return false;
        if (el.elements) return el.elements.some(elementLoot);
        const j = el.json ?? {};
        if (JSON.stringify(j.processors ?? '').includes('append_loot')) return true;
        if (typeof j.processors === 'string') { try { if (JSON.stringify(loader.json(`minecraft/worldgen/processor_list/${j.processors.replace('minecraft:', '')}.json`)).includes('append_loot')) return true; } catch { /* none */ } }
        return !!el.location && templateLoot(el.location);
    }
    const pieceLoot = p => CODE_LOOT.has(p.type) || TEMPLATE_LOOT.has(p.type) || (p.type === 'minecraft:jigsaw' && elementLoot(p.element));

    // treasure and explorer maps: what ExplorationMapFunction finds (ServerLevel.findNearestMapStructure: the destination's
    // structures, set by set, within 50 chunks, skip_existing_chunks false), as the game's /locate search does it
    const setOf = new Map();
    for (const set of sg.sets.values()) for (const e of set.structures) setOf.set(e.id, set.id);
    function mapTarget(x, y, z) {
        return dest => {
            const ids = dest.startsWith('#') ? loot.tag('worldgen/structure', dest.slice(1)) : [dest];
            const bySet = new Map();
            for (const id of ids) { const set = setOf.get(id); if (set) { if (!bySet.has(set)) bySet.set(set, new Set()); bySet.get(set).add(id); } }
            let best = null;
            for (const [set, want] of bySet) {
                const r = locator.locate(set, want, x, y, z, 50);
                if (r && (!best || r.dist < best.dist)) best = r;
            }
            return best ? best.pos : null;
        };
    }

    function label(e) {
        const st = e.start;
        if (e.kind === 'dungeon') return 'dungeon';
        return st?.structure?.replace('minecraft:', '') ?? 'feature';
    }
    function tableOf(e) {
        if (e.table) return e.table;
        if (e.kind === 'chest') return PIECE_TABLES[e.piece?.type] ?? null;
        if (e.kind === 'dispenser') return DISPENSER_TABLES[e.piece?.type] ?? null;
        if (e.kind === 'minecart') return T('abandoned_mineshaft');
        return null;
    }

    const reported = new Map(), reportedSolo = new Map();   // chunk 'cx,cz' → the loot events of its decoration
    /** The chunks to decorate for an area (this worker's share of them, part [i, n]), nearest each other in turn, and the
     *  structure starts that reach the area. */
    function plan({x, z, radius = 256, dungeons = false, maxChunks = 4000, part = null}) {
        const cx0 = (x - radius) >> 4, cz0 = (z - radius) >> 4, cx1 = (x + radius) >> 4, cz1 = (z + radius) >> 4;
        // starts that reach the area (pieces assembled), and the chunks of their loot pieces
        const want = new Set(), starts = new Map();
        for (let sx = cx0 - 8; sx <= cx1 + 8; sx++) for (let sz = cz0 - 8; sz <= cz1 + 8; sz++) {
            for (const st of sg.startsInChunk(sx, sz)) {
                for (const p of st.pieces) {
                    if (!pieceLoot(p)) continue;
                    const b = p.bb;
                    for (let qx = Math.max(cx0, b.minX >> 4); qx <= Math.min(cx1, b.maxX >> 4); qx++)
                        for (let qz = Math.max(cz0, b.minZ >> 4); qz <= Math.min(cz1, b.maxZ >> 4); qz++) want.add(qx + ',' + qz);
                }
                starts.set(st.structure + '|' + st.cx + '|' + st.cz, st);
            }
        }
        // dungeons: every chunk, and the ring around the area (a dungeon of the chunk next door can put its chests inside)
        if (dungeons && dim === 'overworld') for (let qx = cx0 - 1; qx <= cx1 + 1; qx++) for (let qz = cz0 - 1; qz <= cz1 + 1; qz++) want.add(qx + ',' + qz);
        let list = [...want].map(k => k.split(',').map(Number));
        if (list.length > maxChunks) throw new Error(`that's ${list.length} chunks to build; make the area smaller`);
        // part [i, n]: this worker's share, in blocks of 8 x 8 chunks (several workers split an area between them)
        if (part) list = list.filter(([qx, qz]) => ((((qx >> 3) * 7919 + (qz >> 3)) % part[1]) + part[1]) % part[1] === part[0]);
        // nearby chunks one after another (they share their neighbours' terrain): rows of 4-chunk strips
        list.sort((a, b) => (a[0] >> 2) - (b[0] >> 2) || a[1] - b[1] || a[0] - b[0]);
        return {list, starts};
    }

    // ---- several workers on one area (loot-api.js LootPool): the work that doesn't depend on decoration order is shared out
    // first, so no worker makes it again: the jigsaw starts (the slow ones) a band of the area each, then the no-features
    // chunks every worker's decorations need, each made once. Both are pure functions of the seed (structures/index.js
    // addSharedStarts; the same chunk the worker would make), so every worker's answer is the one it gives on its own.
    // The "alone" decorations' structure generator (sgSolo) needs its own start objects (pieces remember what they placed), but
    // not its own jigsaw assembly: the shared generator's starts, wired and unwired (a copy, the same as making it again)
    const wired = new Set();
    /** Worker i of n: the jigsaw starts of its band of the area (and the 9 chunks around it: the structure references of the
     *  regions around the chunks decorated), wired for the others. */
    function jigsawStarts({x, z, radius = 256}, [i, n]) {
        const cx0 = ((x - radius) >> 4) - 9, cx1 = ((x + radius) >> 4) + 9, cz0 = ((z - radius) >> 4) - 9, cz1 = ((z + radius) >> 4) + 9;
        const rows = cx1 - cx0 + 1, a = cx0 + Math.floor(rows * i / n), b = cx0 + Math.floor(rows * (i + 1) / n);
        const out = [];
        for (let sx = a; sx < b; sx++) for (let sz = cz0; sz <= cz1; sz++) {
            for (const s of sg.jigsawStartsIn(sx, sz, 1)) out.push(s);
            wired.add(sx + ',' + sz);
        }
        sgSolo.addSharedStarts(out);
        return out;
    }
    /** The other workers' jigsaw starts (both decoration orders' structure generators take them). */
    function addStarts(list) { sg.addSharedStarts(list); sgSolo.addSharedStarts(list); }
    function startsToSolo(list) {
        let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
        for (const [qx, qz] of list) { x0 = Math.min(x0, qx); x1 = Math.max(x1, qx); z0 = Math.min(z0, qz); z1 = Math.max(z1, qz); }
        const out = [];
        for (let sx = x0 - 9; sx <= x1 + 9; sx++) for (let sz = z0 - 9; sz <= z1 + 9; sz++) {
            const k = sx + ',' + sz;
            if (wired.has(k)) continue;
            wired.add(k);
            for (const s of sg.jigsawStartsIn(sx, sz, 1)) out.push(s);
        }
        if (wired.size > 30000) wired.clear();
        sgSolo.addSharedStarts(out);
    }
    /** The no-features chunks this worker's share of an area will read (the 3 x 3 around each chunk it decorates): 'cx,cz'. */
    function protoKeys(q) {
        const keys = new Set();
        for (const [qx, qz] of plan(q).list) for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) keys.add((qx + dx) + ',' + (qz + dz));
        return [...keys];
    }
    /** Makes these no-features chunks (kept here too) and returns those in `send` as {k, blocks, heightmap} (copies). */
    function makeProtos(keys, send = []) {
        const out = [], give = new Set(send);
        for (const k of keys) {
            const [cx, cz] = k.split(',').map(Number);
            const c = cg.generateChunkNoFeatures(cx, cz, {keepChunk: false, beardifier: sg.beardifier(cx, cz)});   // (as features/world.js newRecord)
            if (give.has(k)) out.push({k, blocks: c.blocks, heightmap: c.heightmap});
        }
        return out;
    }
    /** No-features chunks another worker made. */
    function addProtos(list) {
        for (const {k, blocks, heightmap} of list) {
            if (protos.has(k)) continue;
            const [cx, cz] = k.split(',').map(Number);
            protos.set(k, {cx, cz, blocks, heightmap});
            while (protos.size > protoCache) protos.delete(protos.keys().next().value);
        }
    }

    /** Loot containers within `radius` blocks (square) of x, z. dungeons: also every chunk's dungeons (decorates them all). */
    function run({x, z, radius = 256, dungeons = false, maxChunks = 4000, part = null}, progress = () => {}) {
        const t0 = performance.now();
        const inArea = (bx, bz) => bx >= x - radius && bx <= x + radius && bz >= z - radius && bz <= z + radius;
        const {list, starts} = plan({x, z, radius, dungeons, maxChunks, part});
        startsToSolo(list);
        // each chunk is decorated once per world (a later search reuses what its decoration reported)
        const shared = [], alone = [];
        let mine = null;
        LOOT.on = e => mine.push({...e, start: LOOT.start});
        const decorate = (cache, W, qx, qz) => {
            const k = qx + ',' + qz;
            let ev = cache.get(k);
            if (!ev) { mine = ev = []; (W === deco.world ? deco : solo).decorateOnly(W, qx, qz); cache.set(k, ev); }
            return ev;
        };
        try {
            list.forEach(([qx, qz], i) => {
                progress({i, n: list.length, cx: qx, cz: qz});
                shared.push(...decorate(reported, deco.world, qx, qz));
                alone.push(...decorate(reportedSolo, reportedSolo.has(qx + ',' + qz) ? null : solo.newWorld(), qx, qz));
            });
        } finally { LOOT.on = null; LOOT.start = null; }
        // a container's seed is the last one it was given
        const lastOf = events => { const m = new Map(); for (const e of events) if (inArea(e.x, e.z)) { const k = e.x + ',' + e.y + ',' + e.z; m.delete(k); m.set(k, e); } return m; };
        const A = lastOf(alone), S = lastOf(shared), chests = [];
        const roll = e => {
            const table = tableOf(e);
            if (!table) return null;
            const c = {kind: e.kind, structure: label(e), x: e.x, y: e.y, z: e.z, table, seed: String(e.seed), block: e.kind === 'minecart' ? 'minecraft:chest_minecart' : e.block ?? 'minecraft:' + (e.kind === 'dispenser' ? 'dispenser' : 'chest'),
                template: e.template ?? e.piece?.templateId ?? null, piece: e.piece?.type ?? null};
            try {
                const ctx = {size: sizeOf(e.kind === 'minecart' ? 'minecart' : c.block), biome: biomeAt(e.x, e.y, e.z), map: mapTarget(e.x, e.y, e.z)};
                if (e.kind === 'brushable') { const r = loot.roll(table, e.seed, ctx); c.items = r.items.slice(0, 1); c.warnings = r.warnings; }
                else { const r = loot.fill(table, e.seed, ctx); c.slots = r.slots; c.warnings = r.warnings; }
            } catch (err) { c.error = String(err?.message ?? err); }
            return c;
        };
        for (const [k, e] of A) {
            const c = roll(e); if (!c) continue;
            const o = S.get(k);
            if (!o) c.order = 'alone';                                                  // only when this chunk goes first
            else if (String(o.seed) !== c.seed || tableOf(o) !== c.table) { c.order = 'seed'; c.alt = roll(o); }   // another seed otherwise
            chests.push(c);
        }
        for (const [k, e] of S) if (!A.has(k)) { const c = roll(e); if (c) { c.order = 'shared'; chests.push(c); } }   // only after its neighbours
        return {chests, chunks: list.length, starts: starts.size, ms: performance.now() - t0};
    }
    const biomeAt = (x, y, z) => cg.biomes.biomeAt(x, y, z) ?? null;
    return {run, plan, jigsawStarts, addStarts, protoKeys, makeProtos, addProtos, protoCache, loot, sg, cg, locator, deco};
}
