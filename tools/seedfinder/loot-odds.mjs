// node tools/seedfinder/loot-odds.mjs [rolls] — the chance that one container of each chest loot table holds each item "Search
// my seed"'s chest step offers (src/lib/my-seed.ts LOOT_ITEMS, and an enchanted book of each BOOK_ENCHANTMENTS), from the loot
// engine itself (demo/loot.js fill, as the loot tool opens a chest) over many random loot seeds, on TOOLS_DIR/vanilla/data's
// tables. Prints the LOOT_ODDS table my-seed.ts keeps (chances of 0.0005 or more).
import fs from 'node:fs'; import path from 'node:path';
import { createLoot } from '../../demo/loot.js';
import { toolsPath } from '../vtest/tools-dir.mjs';
import { LOOT_ITEMS, BOOK_ENCHANTMENTS, lootCount } from '../../src/lib/my-seed.ts';

const N = +(process.argv[2] ?? 4000);
const DATA = toolsPath('vanilla/data'), cache = new Map();
const json = p => { if (!cache.has(p)) { const f = path.join(DATA, p); cache.set(p, fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null); } return cache.get(p); };
const loot = createLoot(json);
const root = path.join(DATA, 'minecraft/loot_table/chests'), tables = [];
const walk = (d, pre) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name), pre + e.name + '/'); else if (e.name.endsWith('.json')) tables.push(pre + e.name.slice(0, -5)); } };
walk(root, '');
const keys = [...Object.keys(LOOT_ITEMS).map(k => [k]), ...BOOK_ENCHANTMENTS.map(e => ['enchanted_book', e])];
let s = 0x2545f4914f6cdd1dn;   // a fixed sequence of loot seeds (xorshift), so the table comes out the same every run
const next = () => { s ^= s << 13n; s &= (1n << 64n) - 1n; s ^= s >> 7n; s ^= s << 17n; s &= (1n << 64n) - 1n; return BigInt.asIntN(64, s); };
const out = {};
for (const t of tables.sort()) {
    if (/dispenser|spawn_bonus/.test(t)) continue;
    const hits = new Map();
    for (let i = 0; i < N; i++) {
        let slots;
        try { slots = loot.fill('minecraft:chests/' + t, next(), { size: 27, map: () => null }).slots; } catch { break; }
        for (const k of keys) if (lootCount(slots, k[0], k[1]).n) hits.set(k.join(':'), (hits.get(k.join(':')) ?? 0) + 1);
    }
    const row = Object.fromEntries([...hits].map(([k, v]) => [k, +(v / N).toFixed(4)]).filter(([, p]) => p >= 0.0005));
    if (Object.keys(row).length) out[t] = row;
}
console.log(JSON.stringify(out, null, 1));
