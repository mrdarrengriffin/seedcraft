// loot-catalog.js — what the game's container loot tables can hold, for the Seed finder's "Search my seed" chest step: every
// item each table can give and the enchantments it can come with, read from the tables themselves (their entries and item
// modifiers: enchant_randomly, enchant_with_levels, set_enchantments, filtered…), and the chance one container of a table
// holds an item, sampled with the loot engine (loot.js fill, as the loot tool opens a chest). No game data is kept here: the
// tables are the visitor's own (loot-api.js loadLootTables) or, in Node, the tools folder's.
//
//   const cat = createCatalog(json, names);   // json(path) → a data file ('minecraft/loot_table/…json'); names: the data
//                                              // files there are ('data/minecraft/…'), to list the tables and enchantments
//   cat.tables                  → ['chests/desert_pyramid', …] (containers' tables: chests, dispensers, pots, barrels)
//   cat.items()                 → [{id: 'minecraft:diamond_axe', tables: […], ench: Set of enchantment ids it can have}…]
//   cat.can(table, item, ench?) → whether a container of that table can ever hold the item (ench: '*' any enchantment, or one)
//   cat.tablesFor(item, ench?)  → the tables that can
//   cat.odds(table, item, ench?, minLevel?, n?) → the share of n containers (fixed loot seeds) that hold it
//   cat.maxLevel(ench)          → the enchantment's highest level
//
// Reading the tables over-approximates on purpose: conditions (a random chance, a biome) are taken as passing, and an
// enchant_with_levels allows every enchantment its level range can reach. So "can" may say yes to something very unlikely,
// but a "no" is certain: no roll of that table gives it.
import {createLoot} from './loot.js';
import {itemInfo} from './loot-items.js';

export const TABLE_FILE = /^data\/minecraft\/loot_table\/((?:chests|dispensers|pots|barrels)\/.+)\.json$/;
const ns = id => (id.includes(':') ? id : 'minecraft:' + id);
const list = v => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);

export function createCatalog(json, names) {
    const loot = createLoot(json);
    const tables = names.map(n => n.match(TABLE_FILE)?.[1]).filter(t => t && !/spawn_bonus_chest/.test(t)).sort();
    const allEnch = names.map(n => n.match(/^data\/minecraft\/enchantment\/([^/]+)\.json$/)?.[1]).filter(Boolean).map(ns);
    const holders = (kind, v) => typeof v === 'string' ? (v.startsWith('#') ? loot.tag(kind, v.slice(1)) : [ns(v)]) : list(v).map(ns);
    const num = v => typeof v === 'number' ? v : v?.value ?? (v?.max !== undefined ? num(v.max) : v?.n !== undefined ? num(v.n) : 0);

    // a stack as it may come out: its item, and the enchantments it may carry (plain: whether it can come with none)
    const st = (id, ench = new Set(), plain = true) => ({id, ench, plain});
    const toBook = s => s.id === 'minecraft:book' ? {...s, id: 'minecraft:enchanted_book'} : s;
    function modify(mods, states) {
        for (const m of list(mods)) states = states.flatMap(s => modifier(m, s));
        return states;
    }
    function modifier(m, s) {
        switch (m.type.replace('minecraft:', '')) {
            case 'enchant_randomly': {
                const book = s.id === 'minecraft:book', check = !book && m.only_compatible !== false;
                const opts = (m.options !== undefined ? holders('enchantment', m.options) : allEnch).map(loot.ench).filter(e => e && (!check || e.supported.has(s.id)));
                if (!opts.length) return [s];
                return [{...toBook(s), ench: new Set([...s.ench, ...opts.map(e => e.id)]), plain: false}];
            }
            case 'enchant_with_levels': {
                const ev = itemInfo(s.id).enchantable;
                if (!ev) return [s];
                // the most the level can reach: the table's levels + 1 + two rolls of enchantability / 4, then up to 15% more
                const reach = Math.round((num(m.levels) + 1 + 2 * (ev >> 2)) * 1.15) + 1, book = s.id === 'minecraft:book';
                const opts = (m.options !== undefined ? holders('enchantment', m.options) : allEnch).map(loot.ench)
                    .filter(e => e && (book || (e.supported.has(s.id) && (!e.primary || e.primary.has(s.id)))) && e.minCost.base <= reach);
                return [{...toBook(s), ench: new Set([...s.ench, ...opts.map(e => e.id)])}];
            }
            case 'set_enchantments': {
                const ids = Object.keys(m.enchantments ?? {}).map(ns).filter(id => loot.ench(id));
                return [{...toBook(s), ench: new Set([...s.ench, ...ids]), plain: s.plain && ids.length === 0}];
            }
            case 'filtered': {
                const p = m.item_filter ?? {}, maybe = p.items === undefined || holders('item', p.items).includes(s.id), sure = maybe && !Object.keys(p.predicates ?? {}).length;
                const pass = maybe ? (m.on_pass ? modify(m.on_pass, [s]) : [s]) : [];
                const fail = sure ? [] : (m.on_fail ? modify(m.on_fail, [s]) : [s]);
                return [...pass, ...fail];
            }
            case 'sequence': return modify(m.functions ?? m.modifiers, [s]);
            case 'exploration_map': return s.id === 'minecraft:map' ? [s, {...s, id: 'minecraft:filled_map'}] : [s];
            default: return [s];   // counts, damage, names, potions… (and discard: it may still be there otherwise)
        }
    }
    // an entry's stacks (conditions taken as passing)
    function entry(e, seen) {
        switch (e.type.replace('minecraft:', '')) {
            case 'item': return modify(e.modifier, [st(ns(e.name))]);
            case 'tag': return modify(e.modifier, loot.tag('item', e.name.replace(/^#/, '')).map(id => st(id)));
            case 'loot_table': return modify(e.modifier, list(typeof e.value === 'string' && e.value.startsWith('#') ? [] : e.value ?? e.name).flatMap(v => typeOf(v) ? tableStacks(v, seen) : []));
            case 'alternatives': case 'group': case 'sequence': return e.children.flatMap(c => entry(c, seen));
            default: return [];
        }
    }
    const typeOf = v => typeof v === 'string' || (v && typeof v === 'object');
    function tableStacks(v, seen = new Set()) {
        const key = typeof v === 'string' ? v : JSON.stringify(v);
        if (seen.has(key)) return [];
        seen = new Set([...seen, key]);
        const t = loot.table(v);
        if (!t) return [];
        return modify(t.modifier, (t.pools ?? []).flatMap(p => modify(p.modifier, p.entries.flatMap(e => entry(e, seen)))));
    }
    // each table: item → {ench: Set, plain}
    const byTable = new Map();
    for (const t of tables) {
        const m = new Map();
        let stacks = [];
        try { stacks = tableStacks('minecraft:' + t); } catch { /* a table this engine can't read: nothing claimed */ }
        for (const s of stacks) {
            const o = m.get(s.id) ?? {ench: new Set(), plain: false};
            for (const e of s.ench) o.ench.add(e);
            o.plain ||= s.plain || !s.ench.size;
            m.set(s.id, o);
        }
        byTable.set(t, m);
    }
    function can(table, item, ench) {
        const o = byTable.get(table)?.get(ns(item));
        if (!o) return false;
        return !ench ? true : ench === '*' ? o.ench.size > 0 : o.ench.has(ns(ench));
    }
    const tablesFor = (item, ench) => tables.filter(t => can(t, item, ench));
    function items() {
        const all = new Map();
        for (const [t, m] of byTable) for (const [id, o] of m) {
            const a = all.get(id) ?? {id, tables: [], ench: new Set()};
            a.tables.push(t); for (const e of o.ench) a.ench.add(e);
            all.set(id, a);
        }
        return [...all.values()].sort((a, b) => a.id < b.id ? -1 : 1);
    }
    // odds: the loot engine over a fixed sequence of loot seeds (xorshift), so a number comes out the same every time
    const oddsCache = new Map();
    function odds(table, item, ench, minLevel = 1, n = 400) {
        if (!can(table, item, ench)) return 0;
        const key = [table, item, ench, minLevel, n].join('|');
        if (oddsCache.has(key)) return oddsCache.get(key);
        let s = 0x2545f4914f6cdd1dn, hit = 0;
        const next = () => { s ^= s << 13n; s &= (1n << 64n) - 1n; s ^= s >> 7n; s ^= s << 17n; s &= (1n << 64n) - 1n; return BigInt.asIntN(64, s); };
        for (let i = 0; i < n; i++) {
            let slots;
            try { slots = loot.fill('minecraft:' + table, next(), {size: 27, map: () => null}).slots; } catch { break; }
            if (holds(slots, item, ench, minLevel)) hit++;
        }
        oddsCache.set(key, hit / n);
        return hit / n;
    }
    const maxLevel = e => loot.ench(ns(e))?.max ?? 1;
    return {tables, items, can, tablesFor, odds, maxLevel, loot};
}

/** Whether a container's stacks (loot.js: {id, count, enchantments?: [[id, level]…]}) hold an item: ench '*' with any
 *  enchantment, or with that one at minLevel or more. */
export function holds(slots, item, ench, minLevel = 1) { return countOf(slots, item, ench, minLevel).n > 0; }
/** How many of it they hold, and the levels of the asked enchantment among them. */
export function countOf(slots, item, ench, minLevel = 1) {
    let n = 0; const levels = [];
    for (const s of slots ?? []) {
        if (!s || s.id !== ns(item)) continue;
        if (ench === '*') { if (!s.enchantments?.length) continue; }
        else if (ench) {
            const e = (s.enchantments ?? []).find(x => x[0] === ns(ench));
            if (!e || e[1] < minLevel) continue;
            levels.push(e[1]);
        }
        n += s.count ?? 1;
    }
    return {n, levels};
}
