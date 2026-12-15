// node my-seed-loot-test.mjs [seed]
// "Search my seed"'s chest loot step (src/lib/my-seed.ts: lootCount on the loot tool's scan, demo/loot-scan.js) against the
// official server: the loot reference world's containers (TOOLS_DIR/server-loot-<seed>/loot-ref.json, made by
// tools/loot/ref.mjs: every container of its areas, opened by the server) next to the scan of the same areas. For every item
// any container table can give (demo/loot-catalog.js: the step's whole list), enchanted or not and with each enchantment it can
// have, each container either holds it or not: the step's answer must
// be the server's. A container whose loot depends on the game's chunk order (the scan's `order`) agrees if either of its two
// outcomes does, as the step counts it. And the catalog must allow every item the server put in each container (its "never"
// answers rest on that).
import fs from 'node:fs'; import path from 'node:path';
import { TOOLS } from './tools-dir.mjs';
import { nodeLootPool, nodeLootCatalog } from './my-seed-engine.mjs';
import { lootCount, tableStructure } from '../../src/lib/my-seed.ts';

const [seed = '20261130'] = process.argv.slice(2);
const dir = path.join(TOOLS, `server-loot-${seed}`);
const ref = JSON.parse(fs.readFileSync(path.join(dir, 'loot-ref.json'), 'utf8'));
const areas = JSON.parse(fs.readFileSync(path.join(dir, 'areas.json'), 'utf8'));
const DIMS = { overworld: 'overworld', the_nether: 'nether' };

// a server item → [id, count, stored or own enchantments]
const enchOf = it => { const c = it.components ?? {}; const e = c['minecraft:stored_enchantments'] ?? c['minecraft:enchantments']; return Object.keys(e?.levels ?? e ?? {}); };
const serverCount = (items, item, ench) => (items ?? []).filter(it => it.id === 'minecraft:' + item && (!ench || (ench === '*' ? enchOf(it).length > 0 : enchOf(it).includes('minecraft:' + ench)))).reduce((t, it) => t + (it.count ?? 1), 0);

const pool = await nodeLootPool();
// every item a container table can give (the step's whole list), and for one it can enchant: enchanted, and each enchantment
const cat = await nodeLootCatalog();
const keys = cat.items().filter(x => x.tables.some(tableStructure)).flatMap(x => { const id = x.id.replace('minecraft:', ''), e = [...x.ench].map(q => q.replace('minecraft:', '')); return [[id], ...(e.length && id !== 'enchanted_book' ? [[id, '*']] : []), ...e.map(q => [id, q])]; });
console.log(`${keys.length} item questions (${cat.items().filter(x => x.tables.some(tableStructure)).length} items)`);
let impossible = 0;   // server items the catalog says that container's table can never give (it must say every one can)
const tally = new Map(keys.map(k => [k.join(':'), { both: 0, onlyMine: 0, onlyServer: 0 }]));
let containers = 0, unmatched = 0, fails = 0, shifted = 0, ordered = 0;
for (const [d, rects] of Object.entries(areas)) {
    const dim = DIMS[d]; if (!dim) continue;
    for (const [cx0, cz0, cx1, cz1] of rects) {
        const x = (cx0 + cx1 + 1) * 8, z = (cz0 + cz1 + 1) * 8, radius = Math.max(cx1 - cx0 + 1, cz1 - cz0 + 1) * 8 + 16;
        const t0 = performance.now(), { chests } = await pool.scan({ seed, dim, x, z, radius, dungeons: true });
        // containers by block (a chest minecart's entity position rounded down); a piece whose height comes from the ground
        // (a jungle temple) can be a block higher or lower in a smaller scan (loot-scan.js decorates in blocks of 8 x 8 chunks,
        // and the piece takes the height of the first chunk that places it): matched a block up or down, and counted
        const at = new Map(chests.filter(c => c.slots).map(c => [`${Math.floor(c.x)},${Math.floor(c.y)},${Math.floor(c.z)}`, c]));
        const theirs = ref.filter(r => r.dim === d && Math.floor(r.x) >> 4 >= cx0 && Math.floor(r.x) >> 4 <= cx1 && Math.floor(r.z) >> 4 >= cz0 && Math.floor(r.z) >> 4 <= cz1 && r.items && !/brush|suspicious/.test(r.id ?? ''));
        for (const r of theirs) {
            const [rx, ry, rz] = [r.x, r.y, r.z].map(Math.floor);
            let c = at.get(`${rx},${ry},${rz}`);
            if (!c) { c = at.get(`${rx},${ry - 1},${rz}`) ?? at.get(`${rx},${ry + 1},${rz}`); if (c) { shifted++; console.log(`a block off: ${rx}, ${ry}, ${rz} reported at Y ${c.y} (${r.table})`); } }
            // a chest minecart is an entity: on the server it can roll a little along its rails before it's saved
            if (!c && r.x !== rx) { c = chests.find(q => q.kind === 'minecart' && q.table === r.table && Math.hypot(q.x - r.x, q.z - r.z) <= 4 && Math.abs(q.y - r.y) <= 1); if (c) { shifted++; console.log(`a minecart that rolled: ${r.x}, ${r.y}, ${r.z} reported at ${c.x}, ${c.y}, ${c.z}`); } }
            containers++;
            if (!c) { unmatched++; console.log(`no container reported at ${rx}, ${ry}, ${rz} (${r.table})`); continue; }
            // a container whose loot depends on the chunk order: scored against the outcome the server took
            const key = slots => (slots ?? []).filter(Boolean).map(s => s.id + ' ' + s.count).sort().join(';');
            const serverKey = r.items.map(it => it.id + ' ' + (it.count ?? 1)).sort().join(';');
            const took = c.order === 'seed' && c.alt?.slots && key(c.alt.slots) === serverKey ? c.alt : c;
            if (c.order) { ordered++; console.log(`chunk order (${c.order}) at ${rx}, ${ry}, ${rz}: the server took ${took === c ? 'the first' : 'the other'} outcome`); }
            // the catalog must allow everything the server put there (its "never" answers rest on that)
            const tbl = String(r.table).replace('minecraft:', '');
            for (const it of r.items) { const id = it.id.replace('minecraft:', ''); for (const e of [undefined, ...enchOf(it)]) if (!cat.can(tbl, id, e?.replace('minecraft:', ''))) { impossible++; console.log(`catalog says ${tbl} can never give ${id}${e ? ' with ' + e : ''}, but the server's has it at ${rx}, ${ry}, ${rz}`); } }
            for (const k of keys) {
                const mine = lootCount(took.slots, k[0], k[1]).n > 0;
                const server = serverCount(r.items, k[0], k[1]) > 0, t = tally.get(k.join(':'));
                if (mine && server) t.both++; else if (mine) { t.onlyMine++; console.log(`only reported: ${k.join(':')} at ${r.x}, ${r.y}, ${r.z}${c.order ? ' (chunk order: ' + c.order + ')' : ''}`); }
                else if (server) { t.onlyServer++; console.log(`only the server's: ${k.join(':')} at ${r.x}, ${r.y}, ${r.z}${c.order ? ' (chunk order: ' + c.order + ')' : ''}`); }
            }
        }
        console.log(`${d} ${[cx0, cz0, cx1, cz1].join(',')}: ${theirs.length} server containers, ${chests.length} reported in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
    }
}
for (const [k, t] of tally) {
    if (!t.both && !t.onlyMine && !t.onlyServer) continue;
    const ok = !t.onlyMine && !t.onlyServer; if (!ok) fails++;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${k}: ${t.both} containers hold it in both, ${t.onlyMine} only reported, ${t.onlyServer} only the server's`);
}
const items = [...tally.values()].reduce((a, t) => a + t.both, 0);
console.log(`catalog: ${impossible} server items it says that table can never give`);
console.log(`${containers} server containers: ${unmatched} not reported, ${shifted} a block up or down, ${ordered} depend on the chunk order; ${items} container-item pairs agree; ${fails} items differ`);
process.exitCode = fails || impossible ? 1 : 0;   // (containers the loot tool misses are its own check's business: tools/loot/verify.mjs)
