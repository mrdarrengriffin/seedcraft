// The issue forms' "Which tool?" dropdowns and their area labels (.github/issue-areas.json, workflows/issue-area.yml)
// stay in step with the tool registry. Run: npm test
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {TOOLS} from '../src/data/tools.ts';

const root = new URL('../.github/', import.meta.url);
const areas: Record<string, string> = JSON.parse(readFileSync(new URL('issue-areas.json', root), 'utf8'));
delete areas._;
const OTHER = 'Something else, or not sure';
/** The options of a form's "Which tool?" dropdown. */
const options = (form: string) => {
    const text = readFileSync(new URL(`ISSUE_TEMPLATE/${form}`, root), 'utf8');
    const block = /label: Which tool\?[\s\S]*?options:\s*\n((?:\s+- .+\n)+)/.exec(text);
    assert.ok(block, `${form} has a "Which tool?" dropdown`);
    return block[1].trim().split('\n').map(l => JSON.parse(l.trim().slice(2)));
};

test('every tool has an area label', () => {
    for (const t of TOOLS) assert.ok(areas[t.name], `${t.name} is in .github/issue-areas.json`);
    for (const label of new Set(Object.values(areas))) assert.match(label, /^area: /);
});

test('the general forms list every tool, in the area list\'s order', () => {
    for (const form of ['tool-problem.yml', 'idea.yml']) assert.deepEqual(options(form), [...Object.keys(areas), OTHER], form);
});

test('the accuracy form lists only known tools', () => {
    for (const o of options('game-mismatch.yml')) assert.ok(o === OTHER || areas[o], o);
});
