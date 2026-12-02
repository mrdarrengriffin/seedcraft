// tools/calc-test.mjs — checks for the calculator tools' models (src/lib/enchant.ts, portal.ts, shapes.ts).
//   node tools/calc-test.mjs
// The enchantment checks read the game's data from Mojang's 26.3 client jar (demo/jar.js, Range requests, ~190 KB), as the
// page does; nothing of Mojang's is stored in the repository. Needs Node 23.6+ (it imports the .ts files directly).
import assert from 'node:assert/strict';
import {readJarFiles} from '../demo/jar.js';
import {readGameData, cheapestOrder, compatible, bookMultiplier, penalty, xpForLevel, stepsOf, booksIn} from '../src/lib/enchant.ts';
import {toNether, toOverworld, linkTarget, portalBlocks, overlaps} from '../src/lib/portal.ts';
import {shape, outline} from '../src/lib/shapes.ts';

let passed = 0;
const ok = (name, fn) => { fn(); passed++; console.log('ok  ' + name); };

// ---- enchant order -------------------------------------------------------------------------------------------------------
const MATCH = /^(data\/minecraft\/(enchantment\/[^/]+|tags\/enchantment\/.+|tags\/item\/.+)\.json|assets\/minecraft\/lang\/en_us\.json)$/;
const {files} = await readJarFiles({version: '26.3', tag: 'enchant', match: MATCH});
const data = readGameData(files);
const E = id => data.enchantments.get('minecraft:' + id);
const book = (id, level = E(id).maxLevel) => ({id, name: E(id).name, level, anvilCost: E(id).anvilCost});

ok('26.3 data: names, levels, costs, items, exclusions', () => {
    assert.equal(data.enchantments.size, 43);
    assert.equal(E('sharpness').name, 'Sharpness'); assert.equal(E('sharpness').maxLevel, 5); assert.equal(E('sharpness').anvilCost, 1);
    assert.equal(E('mending').anvilCost, 4); assert.equal(bookMultiplier(E('mending').anvilCost), 2);
    assert.equal(E('binding_curse').name, 'Curse of Binding'); assert.ok(E('binding_curse').curse);
    assert.ok(E('sharpness').supported.has('minecraft:netherite_sword') && E('sharpness').supported.has('minecraft:diamond_axe'));
    assert.ok(!E('sweeping_edge').supported.has('minecraft:diamond_axe'));
    assert.ok(!compatible(E('sharpness'), E('smite'))); assert.ok(!compatible(E('fortune'), E('silk_touch')));
    assert.ok(!compatible(E('mending'), E('infinity')), 'mending/infinity (listed only on infinity\'s side)');
    assert.ok(!compatible(E('loyalty'), E('riptide'))); assert.ok(compatible(E('loyalty'), E('channeling')));
    assert.ok(compatible(E('sharpness'), E('looting')));
    const sword = data.items.find(i => i.id === 'minecraft:netherite_sword');
    assert.equal(sword.name, 'Netherite Sword');
    for (const e of ['sharpness', 'smite', 'bane_of_arthropods', 'looting', 'fire_aspect', 'knockback', 'sweeping_edge', 'unbreaking', 'mending', 'vanishing_curse'])
        assert.ok(sword.enchantments.includes('minecraft:' + e), e);
    assert.ok(!sword.enchantments.includes('minecraft:efficiency'));
});

ok('anvil arithmetic (wiki values)', () => {
    assert.deepEqual([0, 1, 2, 3, 4, 5].map(penalty), [0, 1, 3, 7, 15, 31]);
    assert.deepEqual([1, 2, 4, 8].map(bookMultiplier), [1, 1, 2, 4]);
    assert.equal(xpForLevel(30), 1395); assert.equal(xpForLevel(16), 352); assert.equal(xpForLevel(17), 394); assert.equal(xpForLevel(39), 2727); assert.equal(xpForLevel(40), 2920);
});

ok('one book: Sharpness V costs 5, Mending 2, Silk Touch 4', () => {
    assert.equal(cheapestOrder([book('sharpness')]).levels, 5);
    assert.equal(cheapestOrder([book('mending')]).levels, 2);
    assert.equal(cheapestOrder([book('silk_touch')]).levels, 4);
    assert.equal(cheapestOrder([book('sharpness')], {itemUses: 2}).levels, 8, 'item already used twice: +3');
});

ok('two books: Efficiency V + Unbreaking III', () => {
    // item+E (5), then +U (1 penalty + 3) = 9; or E+U onto a book (3 or 5) then onto the item (1 + 8) — 9 is best: 5 + 4
    const p = cheapestOrder([book('efficiency'), book('unbreaking')]);
    assert.equal(p.levels, 9); assert.equal(p.steps, 2);
});

// an independent brute force: every way to combine the item and the books, two at a time, in any order (the item is never
// the right-hand input), counting levels as the anvil does; for n ≤ 6 books
function brute(books, itemUses = 0, cap = 40) {
    const val = i => books[i].level * bookMultiplier(books[i].anvilCost);
    let best = Infinity;
    const go = (forest, spent) => {
        if (spent >= best) return;
        if (forest.length === 1) { best = spent; return; }
        for (let a = 0; a < forest.length; a++) for (let b = 0; b < forest.length; b++) {
            if (a === b || forest[b].item) continue;
            const L = forest[a], R = forest[b], cost = penalty(L.uses) + penalty(R.uses) + R.books.reduce((s, i) => s + val(i), 0);
            if (cost >= cap) continue;
            const rest = forest.filter((_, i) => i !== a && i !== b);
            go([...rest, {item: L.item, uses: Math.max(L.uses, R.uses) + 1, books: [...L.books, ...R.books]}], spent + cost);
        }
    };
    go([{item: true, uses: itemUses, books: []}, ...books.map((_, i) => ({item: false, uses: 0, books: [i]}))], 0);
    return best;
}
const SETS = [
    ['sharpness', 'looting', 'unbreaking', 'mending'],
    ['efficiency', 'fortune', 'unbreaking', 'mending'],
    ['protection', 'thorns', 'unbreaking', 'mending', 'respiration'],
    ['sharpness', 'looting', 'fire_aspect', 'sweeping_edge', 'unbreaking', 'mending'],
    ['power', 'punch', 'flame', 'infinity', 'unbreaking'],
    ['protection', 'feather_falling', 'depth_strider', 'soul_speed', 'unbreaking', 'mending'],
];
ok('exact search = brute force over every order (6 sets, prior work 0 and 1)', () => {
    for (const s of SETS) for (const uses of [0, 1]) {
        const bs = s.map(id => book(id)), p = cheapestOrder(bs, {itemUses: uses}), b = brute(bs, uses);
        assert.equal(p ? p.levels : Infinity, b, `${s.join('+')} uses ${uses}`);
        if (p) assert.deepEqual(booksIn(p.root).sort(), bs.map((_, i) => i), 'every book used once');
    }
});

ok('steps add up and stay under 40', () => {
    const bs = ['sharpness', 'looting', 'fire_aspect', 'sweeping_edge', 'knockback', 'unbreaking', 'mending'].map(id => book(id));
    const p = cheapestOrder(bs);
    const st = stepsOf(p.root);
    assert.equal(st.length, 7);
    assert.equal(st.reduce((s, x) => s + x.cost, 0), p.levels);
    assert.ok(st.every(x => x.cost < 40));
    console.log(`    netherite sword, 7 books: ${p.levels} levels, ${p.xp} XP, max step ${p.maxStep}`);
});

ok('too expensive: an item already used 6 times (penalty 63) takes nothing', () => {
    assert.equal(cheapestOrder([book('sharpness'), book('mending')], {itemUses: 6}), null);
    assert.ok(cheapestOrder([book('sharpness'), book('mending')], {itemUses: 6, ignoreTooExpensive: true}).levels > 40);
});

// ---- nether portals ------------------------------------------------------------------------------------------------------
ok('coordinates: ÷8 and ×8, floored like the game', () => {
    assert.deepEqual(toNether({x: 100, y: 64, z: -200}), {x: 12, y: 64, z: -25});
    assert.deepEqual(toNether({x: -1, y: 64, z: 7}), {x: -1, y: 64, z: 0});
    assert.deepEqual(toNether({x: -8, y: 64, z: -9}), {x: -1, y: 64, z: -2});
    assert.deepEqual(toOverworld({x: 12, y: 70, z: -25}), {x: 100, y: 70, z: -196});   // the block's middle (12.5 × 8)
});

const P = (dim, x, y, z, extra = {}) => ({dim, x, y, z, axis: 'x', width: 2, height: 3, ...extra});
ok('link: nearest portal block by 3D distance, square search (128 / 16)', () => {
    const owFrom = P('overworld', 800, 64, 800);   // → Nether 100, 64, 100
    const nether = [P('nether', 116, 64, 100), P('nether', 117, 64, 100), P('nether', 100, 120, 100)];
    // first: blocks 116..117 x, distance 16 in x → inside the 16 square (|dx| ≤ 16), dist² 256; third: dy 56 → 3136
    assert.equal(linkTarget(owFrom, nether).index, 0);
    assert.equal(linkTarget(owFrom, [nether[1]]).index, -1, 'x 117: outside ±16');
    assert.equal(linkTarget(owFrom, [nether[2]]).index, 0, 'any Y inside the square counts');
    // corner of the square: |dx| = |dz| = 16 is still inside (Chebyshev), even though the 3D distance is 22.6
    assert.equal(linkTarget(owFrom, [P('nether', 116, 64, 116, {width: 1, height: 1})]).index, 0);
    // Nether → Overworld: radius 128
    const nFrom = P('nether', 10, 70, 10);   // → 84, 70, 84 (10.5 × 8)
    assert.equal(linkTarget(nFrom, [P('overworld', 212, 70, 84, {width: 1, height: 1})]).index, 0);
    assert.equal(linkTarget(nFrom, [P('overworld', 213, 70, 84, {width: 1, height: 1})]).index, -1);
});

ok('link: ties go to the lower portal', () => {
    const from = P('overworld', 0, 64, 0);   // → 0, 64, 0
    const r = linkTarget(from, [P('nether', 0, 70, 4, {width: 1, height: 1}), P('nether', 0, 58, 4, {width: 1, height: 1})]);
    assert.equal(r.index, 1);
});

ok('portal blocks: a 2 × 3 portal on either axis', () => {
    assert.equal(portalBlocks(P('nether', 5, 60, 5)).length, 6);
    assert.deepEqual(portalBlocks(P('nether', 5, 60, 5, {axis: 'z', width: 2, height: 1})), [{x: 5, y: 60, z: 5}, {x: 5, y: 60, z: 6}]);
});

ok('two Overworld portals that share one Nether portal are flagged', () => {
    const list = [P('overworld', 0, 64, 0), P('overworld', 40, 64, 0), P('nether', 2, 64, 0), P('overworld', 1000, 64, 0)];
    const o = overlaps(list);
    assert.equal(o.length, 1); assert.deepEqual(o[0].sources, [0, 1]); assert.equal(o[0].target, 2);
});

// ---- circles and spheres -------------------------------------------------------------------------------------------------
const rows = g => { const out = []; for (let z = 0; z < g.d; z++) { let c = 0; for (let x = 0; x < g.w; x++) c += g.at(x, 0, z); out.push(c); } return out; };
ok('filled circles: the classic charts (d = 4, 5, 7, 10)', () => {
    assert.deepEqual(rows(shape({kind: 'circle', w: 4, h: 4, fill: 'filled'})), [2, 4, 4, 2]);
    assert.deepEqual(rows(shape({kind: 'circle', w: 5, h: 5, fill: 'filled'})), [3, 5, 5, 5, 3]);
    assert.deepEqual(rows(shape({kind: 'circle', w: 7, h: 7, fill: 'filled'})), [3, 5, 7, 7, 7, 5, 3]);
    assert.deepEqual(rows(shape({kind: 'circle', w: 10, h: 10, fill: 'filled'})), [4, 8, 8, 10, 10, 10, 10, 8, 8, 4]);
});
ok('outlines: thin (side neighbours) and thick (any neighbour)', () => {
    const thin = shape({kind: 'circle', w: 7, h: 7, fill: 'thin'}), thick = shape({kind: 'circle', w: 7, h: 7, fill: 'thick'});
    assert.equal(thin.total, 16); assert.equal(thick.total, 24);
    // the 7 circle, thin: ..###.. / .#...#. / #.....# ×3 / .#...#. / ..###..; thick adds the inner corners
    assert.deepEqual(rows(thin), [3, 2, 2, 2, 2, 2, 3]);
    assert.deepEqual(rows(thick), [3, 4, 4, 2, 4, 4, 3]);
});
ok('spheres: symmetric, block counts', () => {
    const s = shape({kind: 'sphere', w: 5, h: 5, d: 5, fill: 'filled'});
    assert.equal(s.total, 81);   // layers 9 / 21 / 21 / 21 / 9 (the d = 5 circle is 21 blocks; its top layer is the 3 × 3 square)
    assert.deepEqual(s.layers, [9, 21, 21, 21, 9]);
    const e = shape({kind: 'sphere', w: 6, h: 6, d: 6, fill: 'filled'});
    assert.deepEqual(e.layers, [...e.layers].reverse());
    const hollow = shape({kind: 'sphere', w: 9, h: 9, d: 9, fill: 'thin'});
    assert.ok(hollow.total < shape({kind: 'sphere', w: 9, h: 9, d: 9, fill: 'thick'}).total);
});
ok('dome = the top half of the sphere', () => {
    const s = shape({kind: 'sphere', w: 9, h: 9, d: 9, fill: 'filled'}), d = shape({kind: 'dome', w: 9, h: 5, d: 9, fill: 'filled'});
    assert.deepEqual(d.layers, s.layers.slice(4));
    const s8 = shape({kind: 'sphere', w: 8, h: 8, d: 8, fill: 'filled'}), d8 = shape({kind: 'dome', w: 8, h: 4, d: 8, fill: 'filled'});
    assert.deepEqual(d8.layers, s8.layers.slice(4));
});
ok('torus: a ring with a hole', () => {
    const t = shape({kind: 'torus', w: 15, h: 5, d: 15, fill: 'filled'});
    assert.equal(t.h, 5);
    assert.equal(t.at(7, 2, 7), 0, 'hole in the middle');
    assert.equal(t.at(1, 2, 7), 1, 'ring');
    assert.equal(t.at(0, 2, 7), 1, 'outer edge');
    assert.equal(t.at(4, 2, 7), 1, 'inner edge: 3 from the middle, (3 − 5)² ≤ 2.5²');
    assert.equal(t.at(5, 2, 7), 0, '2 from the middle: (2 − 5)² > 2.5²');
});
ok('outline helper on a grid', () => {
    const g = outline([[1, 1, 1], [1, 1, 1], [1, 1, 1]].flat(), 3, 3, 1, 'thin');
    assert.deepEqual([...g], [1, 1, 1, 1, 0, 1, 1, 1, 1]);
});

console.log(`\n${passed} checks passed`);
