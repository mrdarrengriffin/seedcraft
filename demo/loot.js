// loot.js — the game's loot tables, evaluated exactly as the 26.x server fills a container: LootTable.fill (getRandomItems,
// then the empty slots shuffled and the stacks split and shuffled into them) with the LootContext random the container's
// loot-table seed gives (RandomSource.create(seed): a LegacyRandomSource), the pools, rolls, weighted entries and conditions,
// and the item modifiers (set_count, enchant_randomly, enchant_with_levels, set_damage…). Everything comes from the game's
// own data, read in the visitor's browser: the loot tables, the enchantments and the item / enchantment / instrument tags.
// The few item properties that live in the game's code rather than its data (stack size, durability, enchantability) are in
// loot-items.js.
//
//   import {createLoot} from '/demo/loot.js';
//   const loot = createLoot(json);   // json(path under data/, e.g. 'minecraft/loot_table/chests/igloo_chest.json') → object | null
//   loot.fill('minecraft:chests/igloo_chest', seedBigInt, {size: 27, biome: 'minecraft:snowy_plains', map: tag => [x, z] | null})
//     → {slots: [stack | null × size], warnings: [...]}
//   loot.roll(table, seed, ctx) → [stack…] (the items alone, unshuffled: what a brushed suspicious block gives is the first)
//
// A stack: {id: 'minecraft:…', count, enchantments?: [[id, level]…], stored?: true (an enchanted book's), damage?, maxDamage?,
// potion?, name?, instrument?, stew?: [[effect, ticks]…], amplifier?, map?: {destination, decoration, target: [x, z]}}
import {Legacy} from './vanilla/random.js';
import {ITEMS, itemInfo} from './loot-items.js';

const ns = id => (id.includes(':') ? id : 'minecraft:' + id);
const pathOf = (id, kind) => { const [n, p] = ns(id).split(':'); return `${n}/${kind}/${p}.json`; };
const list = v => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
const f32 = Math.fround;

/** A loot table as 26.3 writes it. Before 26.3 the item modifiers were a `functions` list of {function: …} and the conditions a
 *  `conditions` list of {condition: …} (all of which must hold); 26.3 writes `modifier` / `condition` with a `type`, a list
 *  meaning the same. Inverted, all_of and any_of conditions nest the same way. Tables already in 26.3's form come back as
 *  they are. */
export function modernTable(v) {
    if (Array.isArray(v)) return v.map(modernTable);
    if (!v || typeof v !== 'object') return v;
    const o = {};
    for (const [k, x] of Object.entries(v)) {
        if (k === 'functions' && Array.isArray(x)) o.modifier = x.map(modernTable);
        else if (k === 'conditions' && Array.isArray(x)) o.condition = x.map(modernTable);
        else if (k === 'function' && typeof x === 'string' && v.type === undefined) o.type = x;
        else if (k === 'condition' && typeof x === 'string' && v.type === undefined) o.type = x;
        else o[k] = modernTable(x);
    }
    return o;
}

export function createLoot(json) {
    // ---- tags (TagLoader: entries in file order, nested tags expanded in place, duplicates kept once, optional entries skipped)
    const tagCache = new Map();
    function tag(kind, id, seen = new Set()) {
        const key = kind + '#' + ns(id);
        let out = tagCache.get(key);
        if (out) return out;
        if (seen.has(key)) return [];
        seen.add(key);
        const j = json(pathOf(id, 'tags/' + kind)), set = new Set();
        for (const e of j?.values ?? []) {
            const ref = typeof e === 'string' ? e : e.id, required = typeof e === 'string' || e.required !== false;
            if (ref.startsWith('#')) { for (const x of tag(kind, ref.slice(1), seen)) set.add(x); }
            else if (!required && kind === 'enchantment' && !json(pathOf(ref, 'enchantment'))) continue;
            else set.add(ns(ref));
        }
        out = [...set];
        tagCache.set(key, out);
        return out;
    }
    // a HolderSet in JSON: '#tag', 'id' or ['id'…]
    const holders = (kind, v) => typeof v === 'string' ? (v.startsWith('#') ? tag(kind, v.slice(1)) : [ns(v)]) : list(v).map(ns);
    const itemSetCache = new Map();
    const itemSet = v => { const k = JSON.stringify(v); let s = itemSetCache.get(k); if (!s) itemSetCache.set(k, s = new Set(holders('item', v))); return s; };

    // ---- enchantments (data/minecraft/enchantment/*.json)
    const enchCache = new Map();
    function ench(id) {
        id = ns(id);
        let e = enchCache.get(id);
        if (e === undefined) {
            const j = json(pathOf(id, 'enchantment'));
            e = j && {id, weight: j.weight, max: j.max_level, minCost: j.min_cost, maxCost: j.max_cost, supported: itemSet(j.supported_items),
                primary: j.primary_items !== undefined ? itemSet(j.primary_items) : null, exclusive: j.exclusive_set !== undefined ? new Set(holders('enchantment', j.exclusive_set)) : new Set()};
            enchCache.set(id, e);
        }
        return e;
    }
    const cost = (c, lvl) => c.base + c.per_level_above_first * (lvl - 1);
    const compatible = (a, b) => a.id !== b.id && !a.exclusive.has(b.id) && !b.exclusive.has(a.id);

    // ---- loot tables
    const tableCache = new Map();
    const table = v => {
        if (typeof v !== 'string') return v;
        let t = tableCache.get(v);
        if (t === undefined) { t = modernTable(json(pathOf(v, 'loot_table'))); tableCache.set(v, t); }
        return t;
    };

    // ---- number providers
    const Mth = {nextInt: (r, a, b) => (a >= b ? a : r.nextIntBound(b - a + 1) + a), randomBetween: (r, a, b) => f32(f32(r.nextFloat() * f32(b - a)) + a)};
    function getFloat(n, c) {
        if (typeof n === 'number') return f32(n);
        switch ((n.type ?? (n.min !== undefined ? 'minecraft:uniform' : 'minecraft:constant')).replace('minecraft:', '')) {
            case 'constant': return f32(n.value);
            case 'uniform': { const a = getFloat(n.min, c), b = getFloat(n.max, c); return a >= b ? a : f32(f32(c.random.nextFloat() * f32(b - a)) + a); }   // Mth.nextFloat
            case 'binomial': { const t = getInt(n.n, c), p = getFloat(n.p, c); let k = 0; for (let i = 0; i < t; i++) if (c.random.nextFloat() < p) k++; return k; }
            default: throw new Error('number provider ' + n.type);
        }
    }
    function getInt(n, c) {
        if (typeof n === 'number') return Math.round(n);   // ConstantValue.getInt: Mth.floor? (a whole number in every table)
        switch ((n.type ?? (n.min !== undefined ? 'minecraft:uniform' : 'minecraft:constant')).replace('minecraft:', '')) {
            case 'constant': return Math.round(n.value);
            case 'uniform': return Mth.nextInt(c.random, Math.floor(getFloat(n.min, c)), Math.floor(getFloat(n.max, c)));
            case 'binomial': return getFloat(n, c);
            default: throw new Error('number provider ' + n.type);
        }
    }

    // ---- conditions
    function test(cond, c) {
        for (const k of list(cond)) {
            switch (k.type.replace('minecraft:', '')) {
                case 'random_chance': if (!(c.random.nextFloat() < getFloat(k.chance, c))) return false; break;
                case 'inverted': if (test(k.term, c)) return false; break;
                case 'all_of': if (!test(k.terms, c)) return false; break;
                case 'any_of': if (!list(k.terms).some(t => test(t, c))) return false; break;
                case 'location_check': {
                    const p = k.predicate ?? {};
                    if (p.biomes !== undefined) {
                        if (!c.biome) { c.warnings.add('biome'); return false; }
                        if (!holders('worldgen/biome', p.biomes).includes(c.biome)) return false;
                    }
                    break;
                }
                default: throw new Error('loot condition ' + k.type);
            }
        }
        return true;
    }

    // ---- item modifiers (LootItemFunction): run(stack, ctx) → stack (null: discarded)
    function modify(mods, s, c) {
        for (const m of list(mods)) {
            if (!s) return null;
            if (m.condition !== undefined && !test(m.condition, c)) continue;
            s = modifier(m, s, c);
        }
        return s;
    }
    function enchantRandomly(m, s, c) {
        const isBook = s.id === 'minecraft:book', check = !isBook && m.only_compatible !== false;
        let opts = m.options !== undefined ? holders('enchantment', m.options) : allEnchantments();
        opts = opts.map(ench).filter(e => e && (!check || e.supported.has(s.id)));
        if (!opts.length) { c.warnings.add('no enchantment for ' + s.id); return s; }
        const e = opts[c.random.nextIntBound(opts.length)];
        const lvl = Mth.nextInt(c.random, 1, e.max);
        if (isBook) s = {id: 'minecraft:enchanted_book', count: s.count};
        addEnchantment(s, e.id, lvl);
        return s;
    }
    function addEnchantment(s, id, lvl) {
        s.enchantments ??= [];
        if (s.id === 'minecraft:enchanted_book') s.stored = true;
        const had = s.enchantments.find(x => x[0] === id);
        if (had) had[1] = Math.max(had[1], lvl); else s.enchantments.push([id, lvl]);
    }
    let allEnch = null;
    const allEnchantments = () => allEnch ??= (json('minecraft/enchantment/_list') ?? []).map(ns);   // registry order: only when a table names no options
    function selectEnchantment(r, s, level, opts) {
        const out = [], ev = itemInfo(s.id).enchantable;
        if (!ev) return out;
        level += 1 + r.nextIntBound((ev >> 2) + 1) + r.nextIntBound((ev >> 2) + 1);
        const f = f32(f32(f32(r.nextFloat() + r.nextFloat()) - 1) * f32(0.15));
        level = Math.max(1, Math.floor(f32(f32(level + f32(level * f)) + 0.5)));   // Math.round(float)
        const isBook = s.id === 'minecraft:book';
        let avail = [];
        for (const e of opts) {
            if (!(isBook || (e.supported.has(s.id) && (!e.primary || e.primary.has(s.id))))) continue;   // isPrimaryItem
            for (let l = e.max; l >= 1; l--) if (level >= cost(e.minCost, l) && level <= cost(e.maxCost, l)) { avail.push({e, lvl: l}); break; }
        }
        const pick = () => {
            const total = avail.reduce((a, x) => a + x.e.weight, 0);
            if (total <= 0) return null;
            let i = r.nextIntBound(total);
            for (const x of avail) { i -= x.e.weight; if (i < 0) return x; }
            return null;
        };
        if (avail.length) {
            const first = pick(); if (first) out.push(first);
            while (r.nextIntBound(50) <= level) {
                if (out.length) { const last = out[out.length - 1].e; avail = avail.filter(x => compatible(last, x.e)); }
                if (!avail.length) break;
                const x = pick(); if (x) out.push(x);
                level = Math.trunc(level / 2);
            }
        }
        return out;
    }
    function modifier(m, s, c) {
        const r = c.random;
        switch (m.type.replace('minecraft:', '')) {
            case 'set_count': {
                const n = getInt(m.count, c);
                s.count = (m.add ? s.count : 0) + n;
                return s;
            }
            case 'enchant_randomly': return enchantRandomly(m, s, c);
            case 'enchant_with_levels': {
                const lv = getInt(m.levels, c), opts = (m.options !== undefined ? holders('enchantment', m.options) : allEnchantments()).map(ench).filter(Boolean);
                const picked = selectEnchantment(r, s, lv, opts);
                if (s.id === 'minecraft:book') s = {id: 'minecraft:enchanted_book', count: s.count};
                for (const x of picked) addEnchantment(s, x.e.id, x.lvl);
                return s;
            }
            case 'set_enchantments': {
                const isBook = s.id === 'minecraft:book';
                if (isBook) s = {id: 'minecraft:enchanted_book', count: s.count};
                for (const [id, lv] of Object.entries(m.enchantments ?? {})) {
                    const n = getInt(lv, c), e = ench(id);
                    if (!e) continue;
                    s.enchantments ??= [];
                    if (s.id === 'minecraft:enchanted_book') s.stored = true;
                    const had = s.enchantments.find(x => x[0] === e.id), v = m.add ? (had?.[1] ?? 0) + n : n;
                    if (had) had[1] = v; else s.enchantments.push([e.id, v]);
                    s.enchantments = s.enchantments.filter(x => x[1] > 0);
                }
                return s;
            }
            case 'set_damage': {
                const info = itemInfo(s.id);
                if (!info.durability) { c.warnings.add('set_damage on ' + s.id); return s; }
                const base = m.add ? f32(1 - f32(s.damage ?? 0) / info.durability) : 0;
                const v = Math.min(1, Math.max(0, f32(base + getFloat(m.damage, c))));
                s.damage = Math.floor(f32(f32(1 - v) * info.durability));
                s.maxDamage = info.durability;
                return s;
            }
            case 'set_potion': s.potion = ns(m.id); return s;
            case 'set_name': s.name = m.name; return s;
            case 'set_instrument': { const o = holders('instrument', m.options); if (o.length) s.instrument = o[r.nextIntBound(o.length)]; return s; }
            case 'set_ominous_bottle_amplifier': s.amplifier = Math.min(4, Math.max(0, getInt(m.amplifier, c))); return s;
            case 'set_stew_effect': {
                if (s.id !== 'minecraft:suspicious_stew' || !m.effects?.length) return s;
                const e = m.effects[r.nextIntBound(m.effects.length)];
                let d = getInt(e.duration, c);
                if (!INSTANT.has(ns(e.type))) d *= 20;
                s.stew = [[ns(e.type), d]];
                return s;
            }
            case 'exploration_map': {
                const target = c.map ? c.map(m.destination ?? '#minecraft:on_treasure_maps', m) : undefined;
                if (target === undefined) c.warnings.add('map');
                if (!target) return s;
                s.map = {destination: m.destination, decoration: m.decoration, target};
                if (s.id === 'minecraft:map') s.id = 'minecraft:filled_map';   // before 26.3 the tables name an empty map, which this fills
                return s;
            }
            case 'filtered': {
                const ok = itemPredicate(m.item_filter, s);
                return ok ? (m.on_pass ? modify(m.on_pass, s, c) : s) : (m.on_fail ? modify(m.on_fail, s, c) : s);
            }
            case 'discard': return null;
            case 'sequence': return modify(m.functions ?? m.modifiers, s, c);
            default: throw new Error('loot modifier ' + m.type);
        }
    }
    function itemPredicate(p, s) {
        if (p?.items !== undefined && !holders('item', p.items).includes(s.id)) return false;
        for (const k of Object.keys(p?.predicates ?? {})) {
            if (k === 'minecraft:map_id') { if (!s.map) return false; }
            else throw new Error('item predicate ' + k);
        }
        return true;
    }

    // ---- entries and pools
    // LootPoolEntryContainer.expand → candidates (singletons), each createItemStack(output, ctx)
    function expand(e, c, out) {
        if (e.condition !== undefined && !test(e.condition, c)) return;
        switch (e.type.replace('minecraft:', '')) {
            case 'item': case 'empty': case 'loot_table': out.push(e); return;
            case 'tag':
                if (e.expand) { for (const id of tag('item', e.name.replace(/^#/, ''))) out.push({type: 'minecraft:item', name: id, weight: e.weight, quality: e.quality, modifier: e.modifier}); }
                else out.push(e);
                return;
            case 'alternatives': for (const ch of e.children) { const before = out.length; expand(ch, c, out); if (out.length > before) return; } return;   // first child that runs
            case 'group': for (const ch of e.children) expand(ch, c, out); return;
            case 'sequence': for (const ch of e.children) { const before = out.length; expand(ch, c, out); if (out.length === before) return; } return;
            default: throw new Error('loot entry ' + e.type);
        }
    }
    const weightOf = (e, luck) => Math.max(Math.floor((e.weight ?? 1) + (e.quality ?? 0) * luck), 0);
    function create(e, c, emit) {
        const out = s => { const m = modify(e.modifier, s, c); if (m) emit(m); else emit(null); };
        switch (e.type.replace('minecraft:', '')) {
            case 'item': out({id: ns(e.name), count: 1}); return;
            case 'tag': for (const id of tag('item', e.name.replace(/^#/, ''))) out({id, count: 1}); return;
            case 'empty': return;
            case 'loot_table': {   // NestedLootTable: each table's items, through the entry's modifier as they come
                for (const v of typeof e.value === 'string' && e.value.startsWith('#') ? [] : list(e.value ?? e.name)) {
                    const t = table(v);
                    if (!t) { c.warnings.add('no table ' + v); continue; }
                    rawItems(t, c, s => (s ? out(s) : emit(null)));
                }
                return;
            }
        }
    }
    function addRandomItem(pool, c, emit) {
        const cand = [];
        for (const e of pool.entries) expand(e, c, cand);
        let total = 0; const live = [];
        for (const e of cand) { const w = weightOf(e, c.luck); if (w > 0) { live.push(e); total += w; } }
        if (!total || !live.length) return;
        if (live.length === 1) { create(live[0], c, emit); return; }
        let j = c.random.nextIntBound(total);
        for (const e of live) { j -= weightOf(e, c.luck); if (j < 0) { create(e, c, emit); return; } }
    }
    function addPool(pool, c, emit) {
        if (pool.condition !== undefined && !test(pool.condition, c)) return;
        const out = pool.modifier !== undefined ? s => emit(s && modify(pool.modifier, s, c)) : emit;
        const n = getInt(pool.rolls, c) + Math.floor(f32(getFloat(pool.bonus_rolls ?? 0, c) * c.luck));
        for (let i = 0; i < n; i++) addRandomItem(pool, c, out);
    }
    function rawItems(t, c, emit) {
        const out = t.modifier !== undefined ? s => emit(s && modify(t.modifier, s, c)) : emit;
        for (const p of t.pools ?? []) addPool(p, c, out);
    }
    // LootTable.getRandomItems: stacks over their size are split into full stacks (createStackSplitter)
    function items(t, c) {
        const out = [];
        rawItems(t, c, s => {
            if (!s || s.count <= 0) { out.push(null); return; }
            const max = maxStack(s);
            if (s.count < max) out.push(s);
            else { let n = s.count; while (n > 0) { const k = Math.min(max, n); out.push({...s, count: k}); n -= k; } }
        });
        return out;
    }
    const maxStack = s => itemInfo(s.id).stack;

    function context(seed, ctx) {
        return {random: Legacy.fromSeed(BigInt.asIntN(64, BigInt(seed))), luck: ctx.luck ?? 0, biome: ctx.biome ?? null, map: ctx.map ?? null, warnings: new Set()};
    }
    /** LootTable.fill: the container's slots after it is opened for the first time. */
    function fill(id, seed, ctx = {}) {
        const t = table(id);
        if (!t) throw new Error('no loot table ' + id);
        const c = context(seed, ctx), size = ctx.size ?? 27, r = c.random;
        let stacks = items(t, c);
        // getAvailableSlots: the empty slots, shuffled
        const slots = [];
        for (let i = 0; i < size; i++) slots.push(i);
        shuffle(slots, r);
        // shuffleAndSplitItems
        const split = [];
        stacks = stacks.filter(s => { if (!s || s.count <= 0) return false; if (s.count > 1) { split.push(s); return false; } return true; });
        while (slots.length - stacks.length - split.length > 0 && split.length) {
            const s = split.splice(Mth.nextInt(r, 0, split.length - 1), 1)[0];
            const k = Mth.nextInt(r, 1, s.count >> 1), part = {...s, count: k, enchantments: s.enchantments?.map(x => [...x])};
            s.count -= k;
            if (s.count > 1 && r.nextBoolean()) split.push(s); else stacks.push(s);
            if (part.count > 1 && r.nextBoolean()) split.push(part); else stacks.push(part);
        }
        stacks.push(...split);
        shuffle(stacks, r);
        const out = new Array(size).fill(null);
        for (const s of stacks) { if (!slots.length) { c.warnings.add('overfilled'); break; } out[slots.pop()] = s; }
        return {slots: out, warnings: [...c.warnings]};
    }
    /** The table's items in the order rolled (what a brushed suspicious block gives: the first). */
    function roll(id, seed, ctx = {}) {
        const t = table(id);
        if (!t) throw new Error('no loot table ' + id);
        const c = context(seed, ctx);
        return {items: items(t, c).filter(s => s && s.count > 0), warnings: [...c.warnings]};
    }
    return {fill, roll, table, tag, ench, items: ITEMS};
}

// Util.shuffle
function shuffle(a, r) { for (let i = a.length; i > 1; i--) { const j = r.nextIntBound(i); const t = a[i - 1]; a[i - 1] = a[j]; a[j] = t; } return a; }
const INSTANT = new Set(['minecraft:instant_health', 'minecraft:instant_damage', 'minecraft:saturation']);
