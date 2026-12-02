// loot-worker.js — the /loot/ tool's worker (loot-api.js starts it): builds the exact generator for a seed and dimension and
// answers with loot-scan.js (every loot container in an area and its contents).
//
//   {type: 'data', pack, loot}       pack: the world generator's data with the structure templates (exact.js packWorldgen);
//                                    loot: the loot tables, enchantments and tags (packWorldgen of the loot files)
//   {id, op: 'scan', seed, dim, x, z, radius, dungeons, part?: [i, n]}
//       → {chests: [...], chunks, starts, ms}; progress: {id, progress: {i, n}} as chunks are built
import {packLoader} from './exact.js';
import {createLootScan} from './loot-scan.js';

let pack = null, loot = null, seq = 0, current = null, queue = Promise.resolve();

function scanFor(seed, dim) {
    const key = seed + '|' + dim + '|' + seq;
    if (current?.key === key) return current.scan;
    current = null;   // let the last world go before building the next (memory)
    const L = packLoader(pack), LL = packLoader(loot);
    const lootJson = p => { try { return LL.has(p) ? LL.json(p) : L.has(p) ? L.json(p) : null; } catch { return null; } };
    current = {key, scan: createLootScan({seed, loader: L, lootJson, dim})};
    return current.scan;
}

async function handle(m) {
    if (m.type === 'data') { pack = m.pack; loot = m.loot; seq++; current = null; return; }
    try {
        if (!pack || !loot) throw new Error('no game data yet');
        if (m.op !== 'scan') throw new Error('unknown op ' + m.op);
        const scan = scanFor(String(m.seed), m.dim ?? 'overworld');
        let last = 0;
        const res = scan.run({x: m.x, z: m.z, radius: m.radius, dungeons: !!m.dungeons, maxChunks: m.maxChunks ?? 6000, part: m.part ?? null}, p => {
            const now = performance.now();
            if (now - last > 150 || p.i === p.n - 1) { last = now; self.postMessage({id: m.id, progress: p}); }
        });
        self.postMessage({id: m.id, ...res});
    } catch (e) {
        self.postMessage({id: m.id, failed: true, error: String(e?.message ?? e)});
    }
}
self.onmessage = e => { queue = queue.then(() => handle(e.data)); };
