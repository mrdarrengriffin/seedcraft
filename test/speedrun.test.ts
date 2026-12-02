// The speedrun tool's filters (src/lib/speedrun.ts) as seed finder queries (demo/seedfinder/query.js). Run: npm test
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PRESETS, toQuery, readFilter, writeFilter, presetByKey, HINT_REACH, type Filter} from '../src/lib/speedrun.ts';
// @ts-ignore: the engine's plain JS module
import {normalise, problems, nodes, describe} from '../demo/seedfinder/query.js';

test('every preset is a valid seed finder query, with and without the search hints', () => {
    for (const p of PRESETS) for (const hint of [false, true]) {
        const q = toQuery(p.filter, {hint}), n = normalise(structuredClone(q));
        assert.deepEqual(problems(n), [], p.key);
        const ids = nodes(q).map((x: any) => x.id);
        assert.equal(new Set(ids).size, ids.length, `${p.key}: ids are unique`);
        // normalise keeps every id (references stay intact) and every number (nothing clamped)
        assert.deepEqual(nodes(n).map((x: any) => [x.id, x.r ?? null, x.at ?? null]), nodes(q).map((x: any) => [x.id, x.r ?? null, x.at ?? null]), p.key);
        const byId = new Map(nodes(n).map((x: any) => [x.id, x]));
        assert.ok(describe(n, byId).length > 10);
    }
});

test('Nether conditions are measured from spawn ÷ 8, or from the bastion', () => {
    const q = toQuery(presetByKey('fsg-village')!.filter);
    const by = new Map(nodes(q).map((x: any) => [x.id, x]));
    assert.deepEqual([by.get('ba').s, by.get('ba').at, by.get('ba').r], ['bastion', 's', 96]);
    assert.deepEqual([by.get('fo').s, by.get('fo').at, by.get('fo').r], ['fortress', '#ba', 256]);
    assert.deepEqual([by.get('rp').at, by.get('rp').r], ['#ow', 48]);
    const n = normalise(structuredClone(q));
    assert.equal(nodes(n).find((x: any) => x.id === 'ba').at, 's', 'normalise keeps a Nether spawn anchor');
    assert.match(describe(nodes(n).find((x: any) => x.id === 'ba'), new Map()), /spawn ÷ 8/);
});

test('hints: a twin from 0, 0 with more room for each spawn condition, chained references kept', () => {
    const q = toQuery(presetByKey('fsg-village')!.filter, {hint: true});
    const by = new Map(nodes(q).map((x: any) => [x.id, x]));
    assert.deepEqual([by.get('how').at, by.get('how').r], ['o', 64 + HINT_REACH]);
    assert.deepEqual([by.get('hba').at, by.get('hba').r], ['o', 96 + HINT_REACH / 8]);
    assert.deepEqual([by.get('hrp').at, by.get('hrp').r], ['#how', 48]);
    assert.equal(by.get('hfo').at, '#hba');
    const any = toQuery(presetByKey('close-stronghold')!.filter, {hint: true});
    const ids = nodes(any).map((x: any) => x.id);
    assert.ok(ids.includes('howa') && ids.includes('hov') && ids.includes('hos'));
    assert.ok(!ids.includes('hsh'), 'strongholds get no twin');
});

test('the filter round-trips through the link', () => {
    for (const p of PRESETS) {
        const u = new URLSearchParams(); writeFilter(u, p.filter, p.key);
        assert.equal(u.toString(), 'p=' + p.key);
        assert.deepEqual(readFilter(u), {filter: p.filter, preset: p.key});
    }
    const custom: Filter = {start: 'jungle_pyramid', startR: 200, portal: 'spawn', portalR: 120, bastion: false, bastionR: 150, fortress: 'spawn', fortressR: 300, stronghold: true, strongholdR: 2500};
    const u = new URLSearchParams(); writeFilter(u, custom, null);
    assert.deepEqual(readFilter(new URLSearchParams(u.toString())), {filter: custom, preset: null});
    // nonsense is clamped, not trusted
    assert.equal(readFilter(new URLSearchParams('s=__proto__&sr=99999&b=-4')).filter.startR, 1000);
    assert.equal(readFilter(new URLSearchParams('s=__proto__&sr=99999&b=-4')).filter.start, 'village');
});
