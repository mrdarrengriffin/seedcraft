// src/lib/enchant.ts — the enchant-order tool's model: the game's enchantment definitions (read in the browser from Mojang's
// jar by demo/jar.js; nothing of Mojang's is in this file) and an exact search for the cheapest anvil order.
//
// Anvil rules (Java Edition, AnvilMenu.createResult), for an item or book (left) and an enchanted book (right):
//   cost = left's prior work penalty + right's prior work penalty + Σ over the right's enchantments of level × multiplier,
//   where the multiplier is the enchantment's `anvil_cost`, halved (rounded down, at least 1) when the right is a book;
//   a prior work penalty is 2^uses − 1, and the result has max(uses of left, uses of right) + 1 uses.
//   A step costing 40 levels or more is "Too Expensive!" (outside Creative).
// Every book here carries enchantments no other book has (one book per enchantment), so levels never merge (V + V → VI).

export interface Enchantment {
    id: string;              // 'minecraft:sharpness'
    name: string;            // 'Sharpness' (the game's English name, from en_us.json; else made from the id)
    maxLevel: number;
    anvilCost: number;
    supported: Set<string>;  // item ids an anvil may put it on
    exclusive: Set<string>;  // enchantment ids it can't sit with (its exclusive_set)
    curse: boolean;
    order: number;           // the game's tooltip order
}
export interface Item { id: string; name: string; enchantments: string[] }
export interface GameData { enchantments: Map<string, Enchantment>; items: Item[] }

type Files = Map<string, Uint8Array>;
const dec = new TextDecoder();
const json = (files: Files, name: string): any => { const b = files.get(name); if (!b) return null; try { return JSON.parse(dec.decode(b)); } catch { return null; } };
const full = (id: string) => id.includes(':') ? id : 'minecraft:' + id;
const path = (id: string) => { const [ns, p] = full(id).split(':'); return {ns, p}; };

/** Every id in a tag (nested tags followed; optional entries {id, required:false} included when listed). */
function tagValues(files: Files, kind: string, ref: string, seen = new Set<string>()): string[] {
    const tag = full(ref.replace(/^#/, ''));
    if (seen.has(tag)) return [];
    seen.add(tag);
    const {ns, p} = path(tag), t = json(files, `data/${ns}/tags/${kind}/${p}.json`);
    const out: string[] = [];
    for (const v of t?.values ?? []) {
        const id = typeof v === 'string' ? v : v?.id;
        if (typeof id !== 'string') continue;
        if (id.startsWith('#')) out.push(...tagValues(files, kind, id, seen)); else out.push(full(id));
    }
    return out;
}
/** A holder set as the game writes it: '#tag', 'id' or ['id', …]. */
function holders(files: Files, kind: string, v: unknown): string[] {
    if (typeof v === 'string') return v.startsWith('#') ? tagValues(files, kind, v) : [full(v)];
    if (Array.isArray(v)) return v.flatMap(x => holders(files, kind, x));
    return [];
}
const titleCase = (s: string) => s.split('_').map(w => w[0].toUpperCase() + w.slice(1)).join(' ');

/** Build the model from the jar's files: data/minecraft/enchantment/*.json, tags/enchantment, tags/item, and (optional)
 *  assets/minecraft/lang/en_us.json for names. */
export function readGameData(files: Files): GameData {
    const lang = json(files, 'assets/minecraft/lang/en_us.json') ?? {};
    const name = (key: string, id: string) => typeof lang[key] === 'string' ? lang[key] : titleCase(path(id).p);
    const order = tagValues(files, 'enchantment', '#minecraft:tooltip_order'), curses = new Set(tagValues(files, 'enchantment', '#minecraft:curse'));
    const enchantments = new Map<string, Enchantment>();
    for (const [file] of files) {
        const m = /^data\/([a-z0-9_.-]+)\/enchantment\/([a-z0-9_/.-]+)\.json$/.exec(file);
        if (!m) continue;
        const id = `${m[1]}:${m[2]}`, e = json(files, file);
        if (!e || typeof e.max_level !== 'number') continue;
        const key = e.description?.translate ?? `enchantment.${m[1]}.${m[2]}`, i = order.indexOf(id);
        enchantments.set(id, {
            id, name: name(key, id), maxLevel: e.max_level, anvilCost: e.anvil_cost ?? 1,
            supported: new Set(holders(files, 'item', e.supported_items)), exclusive: new Set(holders(files, 'enchantment', e.exclusive_set ?? [])),
            curse: curses.has(id), order: i < 0 ? 1e6 : i,
        });
    }
    const byItem = new Map<string, string[]>();
    for (const e of [...enchantments.values()].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id)))
        for (const it of e.supported) { if (!byItem.has(it)) byItem.set(it, []); byItem.get(it)!.push(e.id); }
    const itemName = (id: string) => { const {ns, p} = path(id); return lang[`item.${ns}.${p}`] ?? lang[`block.${ns}.${p}`] ?? titleCase(p); };
    const items = [...byItem].map(([id, list]) => ({id, name: itemName(id), enchantments: list})).sort((a, b) => a.name.localeCompare(b.name));
    return {enchantments, items};
}

/** Enchantment.areCompatible: not the same, and neither lists the other in its exclusive set. */
export const compatible = (a: Enchantment, b: Enchantment) => a.id !== b.id && !a.exclusive.has(b.id) && !b.exclusive.has(a.id);

export const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
export const levelName = (e: {name: string; maxLevel: number}, level: number) => e.maxLevel === 1 && level === 1 ? e.name : `${e.name} ${ROMAN[level] ?? level}`;
/** Experience points to go from level 0 to `level` (what one anvil step of that cost takes, from an empty bar). */
export function xpForLevel(level: number) {
    if (level <= 16) return level * level + 6 * level;
    if (level <= 31) return 2.5 * level * level - 40.5 * level + 360;
    return 4.5 * level * level - 162.5 * level + 2220;
}
export const penalty = (uses: number) => 2 ** uses - 1;
export const bookMultiplier = (anvilCost: number) => Math.max(1, Math.floor(anvilCost / 2));
export const TOO_EXPENSIVE = 40;

// ---- the search ----------------------------------------------------------------------------------------------------------
export interface Book { id: string; name: string; level: number; anvilCost: number }
/** One node of an anvil plan: a leaf (the item or a single book) or a step (left + right on the anvil). */
export type Node =
    | {kind: 'item'; uses: number; books: number}
    | {kind: 'book'; index: number; uses: 0; books: number}
    | {kind: 'step'; left: Node; right: Node; uses: number; books: number; cost: number; penaltyCost: number; enchantCost: number};
export interface Plan { root: Node; levels: number; xp: number; steps: number; maxStep: number }
export interface SearchOptions { itemUses?: number; objective?: 'levels' | 'xp'; ignoreTooExpensive?: boolean }

interface Best { node: Node; levels: number; xp: number; max: number }
const better = (a: Best, b: Best | undefined, xpFirst: boolean) => !b
    || (xpFirst ? a.xp < b.xp || (a.xp === b.xp && (a.levels < b.levels || (a.levels === b.levels && a.max < b.max)))
                : a.levels < b.levels || (a.levels === b.levels && (a.xp < b.xp || (a.xp === b.xp && a.max < b.max))));

/** The cheapest way to put every book onto the item: an exact search over all orders (dynamic programming over subsets of
 *  books and the result's prior work, which is all a later step depends on). null when every order has a step that is Too
 *  Expensive. Books: one per enchantment, at the wanted level. */
export function cheapestOrder(books: Book[], opts: SearchOptions = {}): Plan | null {
    const n = books.length, itemUses = opts.itemUses ?? 0, xpFirst = opts.objective === 'xp', cap = opts.ignoreTooExpensive ? Infinity : TOO_EXPENSIVE;
    if (n > 16) throw new Error('Too many books');
    const all = (1 << n) - 1;
    // value[mask]: what the books in mask cost when they go onto the anvil as the right-hand book
    const value = new Int32Array(1 << n);
    for (let m = 1; m <= all; m++) { const i = 31 - Math.clz32(m & -m); value[m] = value[m & (m - 1)] + books[i].level * bookMultiplier(books[i].anvilCost); }
    // bookBest[mask]: uses → best plan for one book holding exactly those books; withItem[mask]: the item plus those books
    const bookBest: Map<number, Best>[] = Array.from({length: 1 << n}, () => new Map());
    const withItem: Map<number, Best>[] = Array.from({length: 1 << n}, () => new Map());
    const pop = (m: number) => { let c = 0; while (m) { m &= m - 1; c++; } return c; };
    const masks = Array.from({length: all + 1}, (_, m) => m).sort((a, b) => pop(a) - pop(b));
    const put = (table: Map<number, Best>, uses: number, b: Best) => { if (better(b, table.get(uses), xpFirst)) table.set(uses, b); };
    const join = (l: Best, r: Best, table: Map<number, Best>, rMask: number) => {
        const lu = l.node.uses, ru = r.node.uses, pen = penalty(lu) + penalty(ru), cost = pen + value[rMask];
        if (cost >= cap) return;
        const uses = Math.max(lu, ru) + 1;
        const node: Node = {kind: 'step', left: l.node, right: r.node, uses, books: l.node.books + r.node.books, cost, penaltyCost: pen, enchantCost: value[rMask]};
        put(table, uses, {node, levels: l.levels + r.levels + cost, xp: l.xp + r.xp + xpForLevel(cost), max: Math.max(l.max, r.max, cost)});
    };
    withItem[0].set(itemUses, {node: {kind: 'item', uses: itemUses, books: 0}, levels: 0, xp: 0, max: 0});
    for (const m of masks) {
        if (!m) continue;
        if ((m & (m - 1)) === 0) bookBest[m].set(0, {node: {kind: 'book', index: 31 - Math.clz32(m), uses: 0, books: 1}, levels: 0, xp: 0, max: 0});
        else for (let s = (m - 1) & m; s; s = (s - 1) & m) {   // a book of m: left book t + right book s
            const t = m ^ s;
            for (const l of bookBest[t].values()) for (const r of bookBest[s].values()) join(l, r, bookBest[m], s);
        }
        for (let s = m; s; s = (s - 1) & m) {   // the item with m: (item with t) + book s
            const t = m ^ s;
            for (const l of withItem[t].values()) for (const r of bookBest[s].values()) join(l, r, withItem[m], s);
        }
    }
    let best: Best | undefined;
    for (const b of withItem[all].values()) if (better(b, best, xpFirst)) best = b;
    if (!best) return null;
    let steps = 0; const count = (x: Node): void => { if (x.kind === 'step') { steps++; count(x.left); count(x.right); } }; count(best.node);
    return {root: best.node, levels: best.levels, xp: best.xp, steps, maxStep: best.max};
}

/** The plan's anvil steps in an order you can do them (each step's inputs before it). */
export function stepsOf(root: Node): Extract<Node, {kind: 'step'}>[] {
    const out: Extract<Node, {kind: 'step'}>[] = [];
    const walk = (x: Node) => { if (x.kind !== 'step') return; walk(x.left); walk(x.right); out.push(x); };
    walk(root);
    return out;
}
/** The books (indexes) a node holds. */
export function booksIn(x: Node): number[] {
    return x.kind === 'book' ? [x.index] : x.kind === 'step' ? [...booksIn(x.left), ...booksIn(x.right)] : [];
}
