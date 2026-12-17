// The lists of game versions the site calls exact stay in step: the tools' list (src/data/versions.ts), the older releases the
// generator knows by their data (demo/vanilla/version.js EXACT_LEGACY_VERSIONS) and the ones "Open your world" switches the
// Explorer to (demo/save-open.js OLDER, read as text: that module needs a page). Run: npm test
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {EXACT_VERSIONS} from '../src/data/versions.ts';
import {EXACT_LEGACY_VERSIONS} from '../demo/vanilla/version.js';

const older = EXACT_VERSIONS.filter(v => v !== '26.3' && v !== '26.4');

test('Open your world switches to every older exact release, and only those', () => {
    const src = fs.readFileSync(new URL('../demo/save-open.js', import.meta.url), 'utf8');
    const m = /const OLDER = \[([^\]]*)\]/.exec(src);
    assert.ok(m, 'no OLDER list in demo/save-open.js');
    const list = [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]);
    assert.deepEqual([...list].sort(), [...older].sort());
});

test('every version the generator knows by its data is one the tools offer', () => {
    for (const v of Object.values(EXACT_LEGACY_VERSIONS)) assert.ok(older.includes(v), `${v} isn't in src/data/versions.ts`);
});
