// Formatted text: § codes, JSON components, line splitting, server.properties escaping (src/lib/mctext.ts). Run: npm test
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseLegacy, parseComponent, toLegacy, toComponent, propertiesEscape, propertiesUnescape, splitLines, componentToPlain, MOTD_GREY} from '../src/lib/mctext.ts';

test('a colour code clears bold and the rest; §r returns to the base style', () => {
    const r = parseLegacy('§l§6Gold§lBold§cRed§rPlain');
    assert.deepEqual(r.map(x => [x.text, x.color, x.bold]), [['Gold', '#FFAA00', false], ['Bold', '#FFAA00', true], ['Red', '#FF5555', false], ['Plain', MOTD_GREY, false]]);
});

test('& works as § only when asked', () => {
    assert.equal(parseLegacy('&aHi', undefined, [], true)[0].color, '#55FF55');
    assert.equal(parseLegacy('&aHi')[0].text, '&aHi');
});

test('JSON components inherit styles and may hold § codes', () => {
    const r = parseComponent({text: 'A', color: 'red', bold: true, extra: ['B', {text: 'C', bold: false}, {text: '§9D'}]});
    assert.deepEqual(r.map(x => [x.text, x.color, x.bold]), [['AB', '#FF5555', true], ['C', '#FF5555', false], ['D', '#5555FF', false]]);
    assert.equal(componentToPlain(['', {text: 'Hello '}, {text: 'world', color: '#123abc'}]), 'Hello world');
    assert.equal(parseComponent({text: 'x', color: '#123abc'})[0].color, '#123ABC');
});

test('round trips: § text → runs → § text and JSON', () => {
    const src = '§6§lSeedcraft §r§7· §aSurvival\n§kxx';
    const runs = parseLegacy(src);
    assert.equal(componentToPlain(toComponent(runs)), componentToPlain(src));
    assert.deepEqual(parseLegacy(toLegacy(runs)), runs);
    assert.deepEqual(parseComponent(toComponent(runs)), runs);
});

test('server.properties escaping', () => {
    assert.equal(propertiesEscape('§aHi\nthere \\ é'), '\\u00A7aHi\\nthere \\\\ \\u00E9');
    assert.equal(propertiesEscape(' lead'), '\\ lead');
    assert.equal(propertiesUnescape(propertiesEscape('§aHi\nthere \\ é')), '§aHi\nthere \\ é');
});

test('lines break at the last space that fits, else mid-word; \\n always breaks', () => {
    const w = () => 6;   // every character 6 px
    const lines = (t: string, max: number) => splitLines(parseLegacy(t), max, w).map(l => l.map(g => g.ch).join(''));
    assert.deepEqual(lines('aaa bbb ccc', 42), ['aaa bbb', 'ccc']);
    assert.deepEqual(lines('aaaaaaaaaa', 30), ['aaaaa', 'aaaaa']);
    assert.deepEqual(lines('ab\ncd', 100), ['ab', 'cd']);
});
