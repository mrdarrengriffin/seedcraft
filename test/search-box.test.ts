// The header's search box (src/lib/search.ts boxOptions, src/components/HeaderSearch.astro): seeds as the game reads them, the
// tools that open a seed from their link, and tools by name. Run: npm test
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {boxOptions, seedTools} from '../src/lib/search.ts';
import {TOOLS} from '../src/data/tools.ts';
// @ts-ignore: the engine's plain JS module (the game's WorldOptions.parseSeed)
import {parseSeed} from '../demo/seed.js';

test('a number is a seed: every seed tool first, each link carrying it', () => {
    const o = boxOptions('12345', parseSeed);
    const seeds = seedTools();
    assert.ok(seeds.length >= 6);
    assert.deepEqual(o.slice(0, seeds.length).map(x => x.href), seeds.map(t => t.seed!.link.replace('{seed}', '12345')));
    assert.equal(o[0].href, '/explorer/#seed=12345');
    assert.equal(o[0].group, 'Seed 12345');
});

test('text is a seed too, hashed as the game does, after the tools it names', () => {
    const o = boxOptions('hello world', parseSeed);
    assert.ok(o.every(x => x.group === 'Seed “hello world” (1794106052)'));   // "hello world".hashCode()
    const v = boxOptions('village', parseSeed);
    assert.equal(v[0].group, 'Tools');
    assert.equal(v[0].href, '/finder/');
    assert.ok(v.some(x => x.href === `/explorer/#seed=${parseSeed('village').seed}`));
});

test('seeds keep their sign and full 64 bits; out of range numbers are text', () => {
    assert.equal(boxOptions('-4172144997902289059', parseSeed)[0].href, '/explorer/#seed=-4172144997902289059');
    assert.equal(boxOptions('+42', parseSeed)[0].href, '/explorer/#seed=42');
    const big = boxOptions('9223372036854775808', parseSeed);   // Long.MAX_VALUE + 1: the game hashes it
    assert.match(big.at(-1)!.group, /^Seed “9223372036854775808” \(-?\d+\)$/);
});

test('every seed link is a live tool page that reads #seed=', () => {
    for (const t of TOOLS.filter(x => x.seed)) {
        assert.ok(t.live, t.slug);
        assert.match(t.seed!.link, new RegExp(`^/${t.slug}/#(.*&)?seed=\\{seed\\}`), t.slug);
    }
});

test('nothing typed, nothing suggested; tools are capped', () => {
    assert.deepEqual(boxOptions('  ', parseSeed), []);
    assert.ok(boxOptions('s', parseSeed, 3).filter(x => x.group === 'Tools').length <= 3);
});
