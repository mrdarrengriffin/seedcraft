// The note block music maker's community songs (src/lib/noteblock-community.ts): names and links. Run: npm test
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {communityTitle, communityParts, isCommunityName, parseListing} from '../src/lib/noteblock-community.ts';

test('community titles read as "Artist – Title"', () => {
    assert.equal(communityTitle('Alan Walker - Fade.nbs'), 'Alan Walker – Fade');
    assert.equal(communityTitle('Alex Skrindo _ Stahl! - Moments.nbs'), 'Alex Skrindo & Stahl! – Moments');
    assert.equal(communityTitle('/Africa.nbs'), 'Africa');
});

test('a #nbs= link may only name a .nbs file at the top of the collection', () => {
    assert.ok(isCommunityName('Africa.nbs'));
    assert.ok(!isCommunityName('../secret.nbs'));
    assert.ok(!isCommunityName('dir/Africa.nbs'));
    assert.ok(!isCommunityName('Africa.txt'));
    assert.ok(!isCommunityName(''));
});

test('the jsDelivr listing gives sorted .nbs names only', () => {
    const json = {files: [{name: '/b - Zed.nbs'}, {name: '/README.md'}, {name: '/A - Alpha.nbs'}, {name: '/sub/x.nbs'}, {}]};
    assert.deepEqual(parseListing(json), ['A - Alpha.nbs', 'b - Zed.nbs']);
    assert.deepEqual(parseListing(null), []);
});

import {readNbs, writeNbs, stepSeconds, emptySong} from '../src/lib/noteblock.ts';
test('an opened .nbs keeps its own tempo for playback, and saves it back', () => {
    const s = emptySong(); s.tps = 8; s.ticks = 1; s.layers[0].notes.add(0 * 32 + 12);
    const {song, notes} = readNbs(writeNbs(s));
    assert.equal(song.tps, 8); assert.equal(stepSeconds(song), 0.125); assert.ok(notes.some(n => n.includes('own speed')));
    const plain = emptySong(); plain.ticks = 2; plain.layers[0].notes.add(12);
    assert.equal(readNbs(writeNbs(plain)).song.tps, undefined);
});

test('community names split into artist and title', () => {
    assert.deepEqual(communityParts('Alan Walker - Fade.nbs'), {artist: 'Alan Walker', title: 'Fade'});
    assert.deepEqual(communityParts('Africa.nbs'), {artist: '', title: 'Africa'});
    assert.deepEqual(communityParts('A - B - C.nbs'), {artist: 'A', title: 'B - C'});
});

import {instrumentsIn} from '../src/lib/noteblock-community.ts';
test('instrument count: layers with notes, one per instrument', () => {
    const s = emptySong(); s.layers[0].notes.add(12);
    s.layers.push({...s.layers[0], inst: 1, notes: new Set([32 + 5])}, {...s.layers[0], inst: 2, notes: new Set()});
    assert.equal(instrumentsIn(writeNbs(s)), 2);
    assert.equal(instrumentsIn(new Uint8Array([1, 2, 3])), 0);
});
