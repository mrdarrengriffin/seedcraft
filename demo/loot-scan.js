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
    /** Loot containers within `radius` blocks (square) of x, z. dungeons: also every chunk's dungeons (decorates them all). */
    function run({x, z, radius = 256, dungeons = false, maxChunks = 4000, part = null}, progress = () => {}) {
        const t0 = performance.now();
        const cx0 = (x - radius) >> 4, cz0 = (z - radius) >> 4, cx1 = (x + radius) >> 4, cz1 = (z + radius) >> 4;
        const inArea = (bx, bz) => bx >= x - radius && bx <= x + radius && bz >= z - radius && bz <= z + radius;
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
    return {run, loot, sg, cg, locator, deco};
}
