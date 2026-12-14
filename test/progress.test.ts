// The progress bar's sums (src/lib/progress.ts): loader byte counts, each step's share of the bar, and the pace of a step
// without counts. Run: npm test
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {countsIn, sharesOf, paced, type Step} from '../src/lib/progress.ts';

test('a loader message: its bytes done and in all, with the unit', () => {
    assert.deepEqual(countsIn('Reading 412 files from the 26.3 jar… 1.2 / 4.8 MB'), [1.2, 4.8, 'MB']);
    assert.deepEqual(countsIn('Reading 3 files from the 26.3 jar… 120 / 480 KB'), [120, 480, 'KB']);
    assert.deepEqual(countsIn('… 5.0 / 4.8 MB'), [4.8, 4.8, 'MB']);   // never past the end
    assert.equal(countsIn('Asking Mojang for the version list…'), null);
    assert.equal(countsIn('… 1 / 0 MB'), null);
});

test('shares: each step its usual time, one step the whole bar', () => {
    const s = (ms?: number): Step => ({name: 'x', colour: 'blue', ms});
    assert.deepEqual(sharesOf([s(1000)]), [1]);
    assert.deepEqual(sharesOf([s()]), [1]);
    assert.deepEqual(sharesOf([s(1000), s(3000)]), [0.25, 0.75]);
    // a step that can't know its length gets the others' average
    assert.deepEqual(sharesOf([s(1000), s(3000), s()]), [1 / 6, 3 / 6, 2 / 6]);
    assert.deepEqual(sharesOf([s(), s()]), [0.5, 0.5]);
    for (const list of [[s(1), s(2), s(3)], [s(), s(5), s(0)]]) assert.ok(Math.abs(sharesOf(list).reduce((a, b) => a + b, 0) - 1) < 1e-12);
});

test('a step without counts: most of the way at its usual time, never the end', () => {
    assert.equal(paced(0, 1000), 0);
    assert.ok(paced(1000, 1000) > 0.8 && paced(1000, 1000) < 0.85);
    assert.ok(paced(1e9, 1000) <= 0.95);
    let last = 0;
    for (let t = 0; t < 5000; t += 100) { const f = paced(t, 1000); assert.ok(f >= last); last = f; }
});
