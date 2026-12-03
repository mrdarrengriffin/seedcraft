// The note block music maker's model (src/lib/noteblock.ts) and example songs. Run: npm test
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {INSTRUMENTS, pitchOf, noteName, midiOf, code, encodeSong, decodeSong, readNbs, writeNbs, repeaters, buildGuide, parseLine,
    instrumentById, emptySong, type Song} from '../src/lib/noteblock.ts';
import {DEMOS, demoSong} from '../src/lib/noteblock-demos.ts';

const same = (a: Song, b: Song) => {
    assert.equal(a.ticks, b.ticks); assert.equal(a.length, b.length); assert.equal(a.layers.length, b.layers.length);
    a.layers.forEach((l, i) => {
        assert.equal(l.inst, b.layers[i].inst); assert.equal(l.vol, b.layers[i].vol); assert.equal(l.mute, b.layers[i].mute);
        assert.deepEqual([...l.notes].sort((x, y) => x - y), [...b.layers[i].notes].sort((x, y) => x - y));
    });
};

test('pitches: 12 clicks is the sample itself, 0 and 24 an octave down and up', () => {
    assert.equal(pitchOf(12), 1); assert.equal(pitchOf(0), 0.5); assert.equal(pitchOf(24), 2);
});

test('note names follow each instrument\'s range', () => {
    const harp = instrumentById('harp'), bass = instrumentById('bass'), bell = instrumentById('bell');
    assert.equal(noteName(harp, 0), 'F♯3'); assert.equal(noteName(harp, 12), 'F♯4'); assert.equal(noteName(harp, 24), 'F♯5');
    assert.equal(noteName(harp, 6), 'C4');
    assert.equal(noteName(bass, 0), 'F♯1'); assert.equal(noteName(bell, 24), 'F♯7');
    assert.equal(midiOf(harp, 12), 66);
    assert.equal(INSTRUMENTS.length, 20);
    assert.equal(INSTRUMENTS.filter(i => i.nbs >= 0).map(i => i.nbs).join(), [...Array(16).keys()].join());
});

test('links: every example survives encoding, compressed or not', async () => {
    for (const d of DEMOS) {
        const s = demoSong(d.id)!, text = await encodeSong(s);
        assert.match(text, /^[A-Za-z0-9_-]+$/);
        same(await decodeSong(text), s);
    }
    const e = emptySong();
    same(await decodeSong(await encodeSong(e)), e);
});

test('links: a muted, quiet layer and far notes', async () => {
    const s = emptySong(); s.length = 2048; s.layers[0] = {inst: 19, vol: 7, mute: true, notes: new Set([code(0, 0), code(2047, 24), code(1000, 13)])};
    same(await decodeSong(await encodeSong(s)), s);
});

test('.nbs: what is written reads back the same', () => {
    for (const d of DEMOS) {
        const s = demoSong(d.id)!, {song, notes} = readNbs(writeNbs(s));
        assert.deepEqual(notes, []);
        // the reader groups by instrument; the examples use each instrument once, in order of instrument after sorting
        const byInst = [...s.layers].sort((a, b) => a.inst - b.inst);
        assert.equal(song.ticks, s.ticks);
        assert.equal(song.layers.length, byInst.length);
        song.layers.forEach((l, i) => { assert.equal(l.inst, byInst[i].inst); assert.deepEqual([...l.notes].sort((a, b) => a - b), [...byInst[i].notes].sort((a, b) => a - b)); });
    }
});

test('.nbs: chords in one layer become several Note Block Studio layers', () => {
    const s = emptySong(); s.layers[0].notes = new Set([code(0, 0), code(0, 4), code(0, 7), code(3, 12)]);
    const {song} = readNbs(writeNbs(s));
    assert.deepEqual([...song.layers[0].notes].sort((a, b) => a - b), [...s.layers[0].notes].sort((a, b) => a - b));
});

test('.nbs: the original (version 0) format, out-of-range keys and an odd tempo', () => {
    const b: number[] = [];
    const i16 = (v: number) => b.push(v & 255, (v >> 8) & 255), i32 = (v: number) => { i16(v); i16(v >> 16); };
    const str = (t: string) => { i32(t.length); for (const c of t) b.push(c.charCodeAt(0)); };
    i16(10); i16(1); str('Old song'); str(''); str(''); str(''); i16(800); b.push(0, 0, 4); for (let i = 0; i < 5; i++) i32(0); str('');
    i16(1); i16(1); b.push(1, 21); i16(0);   // tick 0, layer 0: bass, key 21 (A1, below range: up an octave… or two)
    i16(2); i16(1); b.push(0, 45); i16(0);   // tick 2: harp, key 45 (F#4)
    i16(0);
    str('L'); b.push(100);
    const {song, notes} = readNbs(Uint8Array.from(b));
    assert.equal(song.name, 'Old song');
    assert.equal(song.ticks, 1);   // 8 t/s → 1.25 redstone ticks → 1
    assert.equal(notes.length, 2);
    assert.deepEqual([...song.layers[0].notes], [code(2, 12)]);   // harp sorts first
    assert.deepEqual([...song.layers[1].notes], [code(0, 0)]);    // 21 → 33 → 0 clicks
});

test('repeaters and the build guide', () => {
    assert.deepEqual(repeaters(1), [1]); assert.deepEqual(repeaters(4), [4]); assert.deepEqual(repeaters(6), [4, 2]); assert.deepEqual(repeaters(9), [4, 4, 1]);
    const s = emptySong(); s.ticks = 3; s.layers[0].notes = new Set([code(2, 5), code(2, 9), code(7, 0)]);
    const g = buildGuide(s);
    assert.equal(g.length, 2);
    assert.equal(g[0].delay, 6); assert.equal(g[0].notes.length, 2);
    assert.equal(g[1].delay, 15); assert.equal(g[1].time, 2.1);
});

test('example lines stay in range (and out-of-range notes are refused)', () => {
    for (const d of DEMOS) assert.ok(demoSong(d.id));
    assert.throws(() => parseLine('E3', instrumentById('harp')));
    assert.deepEqual([...parseLine('C4 - C4+E4', instrumentById('harp'))], [code(0, 6), code(2, 6), code(2, 10)]);
});
