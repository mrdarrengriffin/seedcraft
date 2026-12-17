// loot-scan.js — the /loot/ tool's search: every loot container that world generation places in an area of a seed, with the
// loot-table seed the game gives it (vanilla/loot-hook.js, reported by the exact generator while it decorates the chunks), and
// its contents when first opened (loot.js). Used by loot-worker.js in the browser and by tools/loot/verify.mjs in Node.
//
//   const scan = createLootScan({seed, loader, lootJson, dim});   // loader: exact.js packLoader-like {json, has, bytes}
//                                                                 // (neighbourFirst: false leaves out the third order, below)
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

export function createLootScan({seed, loader, lootJson, dim = 'overworld', cacheChunks = 400, hot = 16, protoCache = 300, neighbourFirst = true}) {
    seed = String(seed);
    const cg0 = createChunkGenerator(seed, loader, {dimension: dim});
    // the no-features chunks, kept (least recently used out) so the second decoration order below needn't build them again
    const protos = new Map();
    let protosBuilt = 0;
    const cg = Object.assign(Object.create(Object.getPrototypeOf(cg0)), cg0, {
        generateChunkNoFeatures(cx, cz, opts) {
            const k = cx + ',' + cz;
            let c = protos.get(k);
            if (c) { protos.delete(k); protos.set(k, c); }
            else {
                c = cg0.generateChunkNoFeatures(cx, cz, opts); protosBuilt++;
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
    // the "alone" decoration order (blockEvents below): a decorator of its own, on a fresh world for every chunk
    const solo = createDecorator(cg, loader, {cacheChunks: 12, hot: 12, finalsCache: 1});
    solo.setStructures({sg, placer: createPlacer(sg, solo.B)});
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

    /** The chunks to decorate for an area, nearest each other in turn, and the structure starts that reach the area. */
    function plan({x, z, radius = 256, dungeons = false, maxChunks = 4000}) {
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
        const list = [...want].map(k => k.split(',').map(Number));
        if (list.length > maxChunks) throw new Error(`that's ${list.length} chunks to build; make the area smaller`);
        // nearby chunks one after another (they share their neighbours' terrain): rows of 4-chunk strips
        list.sort((a, b) => (a[0] >> 2) - (b[0] >> 2) || a[1] - b[1] || a[0] - b[0]);
        return {list, starts};
    }
    /** The area's chunks in blocks of 8 x 8 chunks: [{bx, bz, list}], in the order of their first chunk in plan()'s list. */
    function blocks(q) {
        const by = new Map();
        for (const c of plan(q).list) { const k = (c[0] >> 3) + ',' + (c[1] >> 3); let b = by.get(k); if (!b) by.set(k, b = {bx: c[0] >> 3, bz: c[1] >> 3, list: []}); b.list.push(c); }
        return [...by.values()];
    }

    // ---- the jigsaw starts (the slow ones), made once. Several workers (loot-api.js LootPool) make a band of the area each and
    // hand them round; every decoration world's structure generator then takes them, wired and unwired (structures/index.js
    // addSharedStarts: a copy, the same as making it again; pieces remember what they placed, so each world needs its own).
    const wiredIn = new Map();   // chunk 'cx,cz' → its wired jigsaw starts (this worker's generator, made or handed in)
    const wiredAt = (sx, sz) => { const k = sx + ',' + sz; let w = wiredIn.get(k); if (!w) { w = sg.jigsawStartsIn(sx, sz, 1); wiredIn.set(k, w); if (wiredIn.size > 40000) wiredIn.delete(wiredIn.keys().next().value); } return w; };
    /** Worker i of n: the jigsaw starts of its band of the area (and the 9 chunks around it: the structure references of the
     *  regions around the chunks decorated), wired for the others. */
    function jigsawStarts({x, z, radius = 256}, [i, n]) {
        const cx0 = ((x - radius) >> 4) - 9, cx1 = ((x + radius) >> 4) + 9, cz0 = ((z - radius) >> 4) - 9, cz1 = ((z + radius) >> 4) + 9;
        const rows = cx1 - cx0 + 1, a = cx0 + Math.floor(rows * i / n), b = cx0 + Math.floor(rows * (i + 1) / n);
        const out = [];
        for (let sx = a; sx < b; sx++) for (let sz = cz0; sz <= cz1; sz++) for (const s of wiredAt(sx, sz)) out.push(s);
        return out;
    }
    /** The other workers' jigsaw starts. */
    function addStarts(list) { sg.addSharedStarts(list); }

    // ---- decoration, a block of 8 x 8 chunks at a time.
    // The game decorates a chunk once its neighbours have terrain, in whatever order its threads get there, and a neighbour that
    // was decorated first can change what this chunk's decoration finds (a tree beside a temple, a lake beside a mineshaft).
    // So each chunk is decorated twice: on a shared world after its neighbours in the list ("shared"), and on its own, before any
    // neighbour ("alone"). Where the two disagree, the chest depends on that order and is marked as such. The shared world is
    // the chunk's block (8 x 8 chunks) with fresh structure generators, so a block's answer is the same whichever worker makes
    // it, after whichever other blocks: blocks are shared out between any number of workers, as they come free.
    //
    // A third order: a chest can also come out differently when one neighbour is decorated first on its own (a mega jungle tree
    // whose trunk lifts a temple's ground, a mineshaft corridor that opens a dungeon's wall), which neither of the two orders
    // above tries when that neighbour comes later in the list (or is in another block), or when the neighbour's own decoration
    // was changed by chunks decorated before it. So where a neighbour's decoration (alone) writes into a container's reach (its
    // structure piece within the chunk; a dungeon's room; a dungeon try whose walls or open floor a neighbour's blocks could
    // change), the pair is decorated again, the neighbour first and alone, then the chunk (on the alone order's own world where
    // it can). A neighbour not decorated here (in another block, or without loot) is decorated alone only where one of its
    // code-built structure pieces meets a reach, or next to a piece fitted to the ground (other trees there aren't looked for).
    // What that order changes is marked as the other two orders' differences are: a container only there after it 'shared',
    // one gone after it 'alone', another seed 'seed' (alt). Measured on the standard areas (tools/vtest/NOTES.md "Loot scan:
    // three decoration orders", #78): 1 to 4% more work, a pair per 10 to 50 chunks.
    const pair = createDecorator(cg, loader, {cacheChunks: 16, hot: 16, finalsCache: 1});
    pair.setStructures({sg, placer: createPlacer(sg, pair.B)});
    let pairUses = 0, attempts = null;
    const stats = {pairs: 0, skipped: 0};   // pairs decorated in the third order; neighbours in other blocks decorated for nothing
    const SOLID = id => solo.B.solid(id), AIR = id => solo.B.isAir(id), minY = cg.gen.minY, BITS = cg.gen.height * 256;
    // a dungeon try (MonsterRoomFeature at x, y, z) in the shared order: its room is at most 9 x 6 x 9, with a solid floor and
    // ceiling and one to five openings in its walls (air two blocks high). A try with its floor and ceiling closed can be changed
    // by a neighbour opening or closing its walls (ring: the wall blocks of either size, at y and y + 1): with no opening there,
    // only by one opening a wall block at both heights; with more than five, only by one closing an opening; one with open
    // floor or ceiling blocks (at most 24 kept) only by a neighbour that writes every one of them
    {
        const cf = deco.K.compileFeature;
        deco.K.compileFeature = j => {
            const f = cf(j);
            if (j !== 'minecraft:monster_room') return f;
            return (L, r, x, y, z) => {
                if (attempts) {
                    const open = [];
                    for (let dx = -4; dx <= 4 && open.length <= 24; dx++) for (let dz = -4; dz <= 4; dz++)
                        for (const yy of [y - 1, y + 4]) if (!SOLID(L.getBlock(x + dx, yy, z + dz))) open.push([x + dx, yy, z + dz]);
                    if (open.length > 24) return f(L, r, x, y, z);
                    const holes = [];
                    for (let dx = -4; dx <= 4; dx++) for (let dz = -4; dz <= 4; dz++)
                        if ((Math.abs(dx) >= 3 || Math.abs(dz) >= 3) && AIR(L.getBlock(x + dx, y, z + dz)) && AIR(L.getBlock(x + dx, y + 1, z + dz))) holes.push([x + dx, z + dz]);
                    attempts.push({box: [x - 4, y, z - 4, x + 4, y + 1, z + 4], open, ring: [x, z], holes});
                }
                return f(L, r, x, y, z);
            };
        };
    }
    let reach = new Map();   // chunk 'cx,cz' → its containers' and dungeon tries' reach (the block being decorated)
    const reachOf = C => { let l = reach.get(C); if (!l) reach.set(C, l = []); return l; };
    function addReach(list, e) {
        const b = e.piece?.bb;
        if (b && (e.kind === 'chest' || e.kind === 'dispenser' || e.kind === 'minecart')) {
            // a piece built in code: its box within the chunk that places it (all a piece reads there: its checks, a fitted
            // piece's ground; one fitted to the ground: every height), and the blocks round the container (its walls)
            const [cx, cz] = e.from.split(',').map(Number), X0 = Math.max(b.minX, cx << 4), X1 = Math.min(b.maxX, (cx << 4) + 15), Z0 = Math.max(b.minZ, cz << 4), Z1 = Math.min(b.maxZ, (cz << 4) + 15);
            if (X0 <= X1 && Z0 <= Z1) list.push(e.piece.heightPosition !== undefined ? {box: [X0, minY, Z0, X1, minY + cg.gen.height - 1, Z1], open: [], fit: b}
                : {box: [X0, b.minY, Z0, X1, b.maxY, Z1], open: []});
            list.push({box: [e.x - 1, e.y - 1, e.z - 1, e.x + 1, e.y + 1, e.z + 1], open: []});
        }
        else if (e.kind === 'dungeon') list.push({box: [e.x - 7, e.y - 2, e.z - 7, e.x + 7, e.y + 5, e.z + 7], open: []});
        // (a template's container, a data marker's chest, suspicious sand or gravel: where it is and its seed come from the piece
        // and its random alone, whatever the world around holds, so a neighbour can't change them)
    }
    // a decoration's writes on world W: a bit per block, per chunk written into (blocks that turned solid or not, air or not)
    function recordWrites(W, w) {
        const region = W.region;
        W.region = (ccx, ccz) => {
            const L = region(ccx, ccz), set = L.setBlock;
            L.setBlock = (x, y, z, id, flags) => {
                const was = L.getBlock(x, y, z), ok = set(x, y, z, id, flags);
                // (only a write that opens or closes the block: an ore for stone can't change a room or a piece's ground)
                if (ok && y >= minY && y < minY + cg.gen.height && (SOLID(was) !== SOLID(id) || AIR(was) !== AIR(id))) {
                    const k = (x >> 4) + ',' + (z >> 4);
                    let bits = w.get(k); if (!bits) w.set(k, bits = new Uint8Array(BITS >> 3));
                    const i = ((y - minY) * 16 + (z & 15)) * 16 + (x & 15); bits[i >> 3] |= 1 << (i & 7);
                }
                return ok;
            };
            return L;
        };
    }
    const wrote = (w, x, y, z) => { const bits = w.get((x >> 4) + ',' + (z >> 4)); if (!bits || y < minY || y >= minY + cg.gen.height) return false; const i = ((y - minY) * 16 + (z & 15)) * 16 + (x & 15); return (bits[i >> 3] & (1 << (i & 7))) !== 0; };
    // whether neighbour writes w meet a reach: a write inside its box (a dungeon try's ring), or every open block of a try written
    function writesMeet(w, boxes) {
        if (!w) return false;
        for (const {box: [x0, y0, z0, x1, y1, z1], open, ring, holes} of boxes) {
            if (open.length) { if (open.every(([x, y, z]) => wrote(w, x, y, z))) return true; continue; }
            if (holes && !holes.length) {   // no opening: a wall block opened at both heights
                for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) if ((Math.abs(x - ring[0]) >= 3 || Math.abs(z - ring[1]) >= 3) && wrote(w, x, y0, z) && wrote(w, x, y0 + 1, z)) return true;
                continue;
            }
            if (holes?.length > 5) { if (holes.some(([x, z]) => wrote(w, x, y0, z) || wrote(w, x, y0 + 1, z))) return true; continue; }   // an opening closed
            for (const [k, bits] of w) {
                const [cx, cz] = k.split(',').map(Number), ax = Math.max(x0, cx << 4), bx = Math.min(x1, (cx << 4) + 15), az = Math.max(z0, cz << 4), bz = Math.min(z1, (cz << 4) + 15);
                if (ax > bx || az > bz) continue;
                for (let y = Math.max(y0, minY); y <= Math.min(y1, minY + cg.gen.height - 1); y++) for (let z = az; z <= bz; z++) for (let x = ax; x <= bx; x++) {
                    if (ring && Math.abs(x - ring[0]) < 3 && Math.abs(z - ring[1]) < 3) continue;
                    const i = ((y - minY) * 16 + (z & 15)) * 16 + (x & 15);
                    if (bits[i >> 3] & (1 << (i & 7))) return true;
                }
            }
        }
        return false;
    }
    // a neighbour outside the block: whether a structure piece built in code that it places (inside its own chunk: mineshafts,
    // strongholds, fortresses…) meets a reach. (Template pieces are left out: their boxes are whole buildings, and measured,
    // a neighbour's template pieces almost never reached a container or a dungeon try's walls, for many extra decorations.)
    function piecesMeet(nx, nz, boxes) {
        const X0 = nx << 4, Z0 = nz << 4;
        for (const list of sg.referencesForChunk(nx, nz).values()) for (const st of list) for (const p of st.pieces ?? []) {
            const b = p.bb;
            if (!b || p.type === 'minecraft:jigsaw' || TEMPLATE_LOOT.has(p.type) || b.maxX < X0 || b.minX > X0 + 15 || b.maxZ < Z0 || b.minZ > Z0 + 15) continue;
            for (const {box: [x0, y0, z0, x1, y1, z1], open} of boxes) {
                if (open.length) continue;   // (a dungeon try with open floor or ceiling: a piece carves, it doesn't close them)
                if (b.maxX >= Math.max(x0, X0) && b.minX <= Math.min(x1, X0 + 15) && b.maxZ >= Math.max(z0, Z0) && b.minZ <= Math.min(z1, Z0 + 15) && b.maxY >= y0 && b.minY <= y1) return true;
            }
        }
        return false;
    }
    const blockCache = new Map();   // 'bx,bz' → {sig, shared, alone, first}: a block's loot events (a later search with the same chunks)
    function blockEvents(b, progress = () => {}, i0 = 0, n = b.list.length) {
        const sig = b.list.map(c => c[0] + ',' + c[1]).join(';'), key = b.bx + ',' + b.bz, had = blockCache.get(key);
        if (had?.sig === sig) return had;
        let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
        for (const [qx, qz] of b.list) { x0 = Math.min(x0, qx); x1 = Math.max(x1, qx); z0 = Math.min(z0, qz); z1 = Math.max(z1, qz); }
        const wiredList = [];
        for (let sx = x0 - 9; sx <= x1 + 9; sx++) for (let sz = z0 - 9; sz <= z1 + 9; sz++) for (const s of wiredAt(sx, sz)) wiredList.push(s);
        const fresh = d => { const g = createStructureGenerator({seed: BigInt(seed), loader, generator: cg.gen, biomeSource: cg.biomes, templates, dimension: dim}); g.addSharedStarts(wiredList); d.setStructures({sg: g, placer: createPlacer(g, d.B)}); };
        fresh(deco); fresh(solo);
        const shared = [], alone = [], first = [];
        let mine = null, from = null;
        LOOT.on = e => mine?.push({...e, start: LOOT.start, from});
        // what each chunk's decoration writes, alone (block by block, in its 3 x 3), and where its containers could be changed by
        // a neighbour's writes (reach): the third order below runs only where the two meet
        const inBlock = new Set(b.list.map(c => c[0] + ',' + c[1]));
        reach = new Map();
        const around = (cx, cz, f) => { for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) if (dx || dz) f(cx + dx, cz + dz); };
        // the third order on a world of its own: neighbour N decorated alone, then chunk C (a fresh set of structure pieces);
        // with boxes, C only if N's writes meet them
        const pairWorld = (N, C, [nx, nz], [cx, cz], boxes) => {
            if (pairUses++ > 0) fresh(pair);
            const W = pair.newWorld(), region = W.region, w = boxes ? new Map() : null;
            if (w) recordWrites(W, w);
            from = null; mine = null; pair.decorateOnly(W, nx, nz);
            W.region = region;
            if (w && !writesMeet(w, boxes)) { stats.skipped++; return; }
            stats.pairs++;
            from = C; mine = []; pair.decorateOnly(W, cx, cz);
            first.push({from: C, by: N, events: mine});
        };
        try {
            // the shared order (and where each chunk's containers and dungeon tries reach)
            b.list.forEach(([qx, qz], i) => {
                progress({i: i0 + i, n, cx: qx, cz: qz});
                from = qx + ',' + qz; mine = shared;
                if (neighbourFirst) attempts = reachOf(from);
                deco.decorateOnly(deco.world, qx, qz);
                attempts = null;
            });
            if (neighbourFirst) { for (const e of shared) addReach(reachOf(e.from), e); fresh(pair); pairUses = 0; }
            // each chunk alone; then, where its writes meet a neighbour's reach, that neighbour on the same world (N alone, then C)
            b.list.forEach(([qx, qz]) => {
                const N = qx + ',' + qz, W = solo.newWorld(), region = W.region, w = neighbourFirst ? new Map() : null;
                if (w) recordWrites(W, w);
                from = N; mine = alone; solo.decorateOnly(W, qx, qz);
                if (!w) return;
                W.region = region;
                let used = false;
                around(qx, qz, (cx, cz) => {
                    const C = cx + ',' + cz, boxes = reach.get(C);
                    if (!inBlock.has(C) || !boxes?.length || !writesMeet(w, boxes)) return;
                    // a ground-fitted piece that N places too takes its height from N's world in the game: a world of its own;
                    // so does a second chunk C (it mustn't see the first one's writes)
                    const X0 = qx << 4, Z0 = qz << 4;
                    if (used || boxes.some(r => r.fit && r.fit.maxX >= X0 && r.fit.minX <= X0 + 15 && r.fit.maxZ >= Z0 && r.fit.minZ <= Z0 + 15)) { pairWorld(N, C, [qx, qz], [cx, cz], null); return; }
                    used = true;
                    if (pairUses++ > 0) fresh(pair);
                    stats.pairs++;
                    from = C; mine = []; pair.decorateOnly(W, cx, cz);
                    first.push({from: C, by: N, events: mine});
                });
            });
            // a neighbour not decorated here (in another block, or a chunk without loot when dungeons aren't asked for): where one
            // of its code-built pieces meets a reach, or next to a piece fitted to the ground (a tree there can lift it), it's
            // decorated alone, and its writes decide
            if (neighbourFirst) for (const [cx, cz] of b.list) {
                const C = cx + ',' + cz, boxes = reach.get(C);
                if (!boxes?.length) continue;
                const fit = boxes.some(r => r.fit);
                around(cx, cz, (nx, nz) => { if (!inBlock.has(nx + ',' + nz) && (fit || piecesMeet(nx, nz, boxes))) pairWorld(nx + ',' + nz, C, [nx, nz], [cx, cz], boxes); });
            }
        } finally { LOOT.on = null; LOOT.start = null; attempts = null; mine = null; }
        const r = {sig, shared, alone, first};
        blockCache.set(key, r); if (blockCache.size > 64) blockCache.delete(blockCache.keys().next().value);
        return r;
    }
    /** A block's loot containers within the area: {chests, chunks}. */
    function runBlock(q, b, progress) {
        const {x, z, radius = 256} = q, inArea = (bx, bz) => bx >= x - radius && bx <= x + radius && bz >= z - radius && bz <= z + radius;
        const {shared, alone, first} = blockEvents(b, progress);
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
        // the third order (a neighbour first, alone): what it changes in the chunk's containers
        const at = new Map(chests.map(c => [c.x + ',' + c.y + ',' + c.z, c]));
        for (const {from, events} of first) {
            const F = lastOf(events);
            for (const [k, e] of F) {
                const c = at.get(k);
                if (!c) { const n = roll(e); if (n) { n.order = 'shared'; chests.push(n); at.set(k, n); } }   // only after that neighbour
                else if (!c.order && (String(e.seed) !== c.seed || tableOf(e) !== c.table)) { c.order = 'seed'; c.alt = roll(e); }
            }
            for (const e of alone) if (e.from === from) { const k = e.x + ',' + e.y + ',' + e.z, c = at.get(k); if (c && !c.order && !F.has(k)) c.order = 'alone'; }   // not there after it
        }
        return {chests, chunks: b.list.length};
    }
    /** Blocks' answers merged in block order (a container two blocks report: the first block's). */
    function merge(parts) {
        const seen = new Set(), chests = [];
        for (const r of parts) for (const c of r.chests) { const k = c.x + ',' + c.y + ',' + c.z; if (!seen.has(k)) { seen.add(k); chests.push(c); } }
        return chests;
    }

    /** Loot containers within `radius` blocks (square) of x, z, on this thread. dungeons: also every chunk's dungeons (decorates them all). */
    function run(q, progress = () => {}) {
        const t0 = performance.now(), {starts} = plan(q), bl = blocks(q), n = bl.reduce((a, b) => a + b.list.length, 0);
        let i0 = 0;
        const parts = bl.map(b => { const r = runBlock(q, b, p => progress({...p, i: i0 + p.i, n})); i0 += b.list.length; return r; });
        return {chests: merge(parts), chunks: n, starts: starts.size, ms: performance.now() - t0};
    }
    const biomeAt = (x, y, z) => cg.biomes.biomeAt(x, y, z) ?? null;
    /** The work done so far: no-features chunks built, and decorations in each order (tools/loot cost measurements). */
    const work = () => ({protos: protosBuilt, shared: deco.stats.decorations, alone: solo.stats.decorations, third: pair.stats.decorations, ...stats});
    return {run, plan, blocks, runBlock, merge, jigsawStarts, addStarts, loot, sg, cg, locator, deco, stats, work};
}
