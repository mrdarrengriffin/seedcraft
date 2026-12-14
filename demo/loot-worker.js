// loot-worker.js — the /loot/ tool's worker (loot-api.js starts it): builds the exact generator for a seed and dimension and
// answers with loot-scan.js (every loot container in an area and its contents).
//
//   {type: 'data', pack, loot}       pack: the world generator's data with the structure templates (exact.js packWorldgen);
//                                    loot: the loot tables, enchantments and tags (packWorldgen of the loot files)
//   {id, op: 'scan', seed, dim, x, z, radius, dungeons}
//       → {chests: [...], chunks, starts, ms}; progress: {id, progress: {i, n}} as chunks are built
// Several workers on one area (LootPool):
//   {id, op: 'starts', seed, dim, x, z, radius, part: [i, n]}   → {starts}: the jigsaw starts of this worker's band (wired)
//   {id, op: 'addStarts', seed, dim, starts}                   → {}: the other workers' jigsaw starts
//   {id, op: 'blocks', seed, dim, x, z, radius, dungeons}       → {blocks: [{bx, bz, n}], chunks, starts}: the area's blocks of
//                                                                 8 x 8 chunks, in order
//   {id, op: 'block', seed, dim, x, z, radius, dungeons, bx, bz} → {chests, chunks}: one block's containers in the area
import {packLoader} from './exact.js';
import {createLootScan} from './loot-scan.js';

let pack = null, loot = null, seq = 0, current = null, queue = Promise.resolve();

function scanFor(seed, dim) {
    const key = seed + '|' + dim + '|' + seq;
    if (current?.key === key) return current.scan;
    current = null;   // let the last world go before building the next (memory)
    const L = packLoader(pack), LL = packLoader(loot);
    const lootJson = p => { try { return LL.has(p) ? LL.json(p) : L.has(p) ? L.json(p) : null; } catch { return null; } };
    current = {key, scan: createLootScan({seed, loader: L, lootJson, dim}), blocks: new Map()};
    return current.scan;
}

async function handle(m) {
    if (m.type === 'data') { pack = m.pack; loot = m.loot; seq++; current = null; return; }
    try {
        if (!pack || !loot) throw new Error('no game data yet');
        const scan = scanFor(String(m.seed), m.dim ?? 'overworld');
        const q = {x: m.x, z: m.z, radius: m.radius, dungeons: !!m.dungeons, maxChunks: m.maxChunks ?? 6000};
        let last = 0;
        const progress = p => {
            const now = performance.now();
            if (now - last > 150 || p.i === p.n - 1) { last = now; self.postMessage({id: m.id, progress: p}); }
        };
        // the area's blocks (kept for the area's 'block' questions)
        const blocksOf = () => { const k = [q.x, q.z, q.radius, q.dungeons].join(','); let b = current.blocks.get(k); if (!b) { current.blocks.clear(); b = scan.blocks(q); current.blocks.set(k, b); } return b; };
        if (m.op === 'starts') { self.postMessage({id: m.id, starts: scan.jigsawStarts(q, m.part)}); return; }
        if (m.op === 'addStarts') { scan.addStarts(m.starts); self.postMessage({id: m.id}); return; }
        if (m.op === 'blocks') {
            const bl = blocksOf();
            self.postMessage({id: m.id, blocks: bl.map(b => ({bx: b.bx, bz: b.bz, n: b.list.length})), chunks: bl.reduce((a, b) => a + b.list.length, 0), starts: scan.plan(q).starts.size});
            return;
        }
        if (m.op === 'block') {
            const b = blocksOf().find(b => b.bx === m.bx && b.bz === m.bz);
            if (!b) throw new Error('no such block');
            self.postMessage({id: m.id, ...scan.runBlock(q, b, progress)});
            return;
        }
        if (m.op !== 'scan') throw new Error('unknown op ' + m.op);
        self.postMessage({id: m.id, ...scan.run(q, progress)});
    } catch (e) {
        self.postMessage({id: m.id, failed: true, error: String(e?.message ?? e)});
    }
}
self.onmessage = e => { queue = queue.then(() => handle(e.data)); };
