// The note block music maker's MIDI import (src/lib/midi.ts): the file reader and the conversion. Run: npm test
// The files are built here, byte by byte, so nothing is downloaded.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readMidi, midiToSong, isMidi, drumFor, instrumentForProgram} from '../src/lib/midi.ts';
import {INSTRUMENTS, instrumentById, stepOf, keyOf, midiOf, stepSeconds} from '../src/lib/noteblock.ts';

// ---- a tiny Standard MIDI File writer ----
const vlq = (n: number) => { const out = [n & 127]; while ((n >>= 7)) out.unshift((n & 127) | 128); return out; };
const be = (n: number, len: number) => Array.from({length: len}, (_, i) => (n >>> (8 * (len - 1 - i))) & 255);
const ascii = (s: string) => [...s].map(c => c.charCodeAt(0));
/** A track from [delta, ...event bytes] pairs; End of Track is added. */
const track = (events: number[][]) => {
    const body = events.flatMap(([d, ...ev]) => [...vlq(d), ...ev]).concat([0, 0xff, 0x2f, 0]);
    return [...ascii('MTrk'), ...be(body.length, 4), ...body];
};
const file = (format: number, ppq: number, tracks: number[][]) =>
    Uint8Array.from([...ascii('MThd'), ...be(6, 4), ...be(format, 2), ...be(tracks.length, 2), ...be(ppq, 2), ...tracks.flat()]);
const tempo = (bpm: number) => [0xff, 0x51, 3, ...be(Math.round(60e6 / bpm), 3)];
const name = (s: string) => [0xff, 0x03, s.length, ...ascii(s)];

const notesOf = (song: ReturnType<typeof midiToSong>['song']) =>
    song.layers.flatMap(l => [...l.notes].map(c => ({inst: INSTRUMENTS[l.inst].id, step: stepOf(c), clicks: keyOf(c), midi: midiOf(l.inst, keyOf(c))})))
        .sort((a, b) => a.step - b.step || a.midi - b.midi);

test('format 0: notes, running status, the track name, the tempo', () => {
    // 120 bpm, ppq 96: four 8th notes C4 D4 E4 F4 written with running status (note-off as note-on with velocity 0)
    const t = track([
        [0, ...name('Scale')], [0, ...tempo(120)], [0, 0xc0, 0],
        [0, 0x90, 60, 100], [48, 60, 0], [0, 62, 100], [48, 62, 0], [0, 64, 100], [48, 64, 0], [0, 65, 100], [48, 65, 0],
    ]);
    const bytes = file(0, 96, [t]);
    assert.ok(isMidi(bytes));
    const m = readMidi(bytes);
    assert.equal(m.format, 0); assert.equal(m.ppq, 96); assert.equal(m.notes.length, 4);
    assert.deepEqual(m.notes.map(n => n.key), [60, 62, 64, 65]);
    const {song} = midiToSong(bytes, {name: 'scale.mid'});
    assert.equal(song.name, 'Scale');
    assert.equal(stepSeconds(song), 0.25);          // 8th notes at 120 bpm: 4 steps a second
    assert.equal(song.tps, 4); assert.equal(song.ticks, 3);   // ticks stays whole for building; tps keeps the exact speed
    const n = notesOf(song);
    assert.deepEqual(n.map(x => x.step), [0, 1, 2, 3]);
    assert.deepEqual(n.map(x => x.midi), [60, 62, 64, 65]);   // in the harp's range, so no change of pitch
    assert.ok(n.every(x => x.inst === 'harp'));
    assert.equal(song.layers[0].vol, Math.round(100 / 127 * 100));
});

test('format 1: a tempo track and two parts on their own instruments; the file name when there is no title', () => {
    const conductor = track([[0, ...tempo(100)]]);
    const piano = track([[0, 0xc0, 0], [0, 0x90, 67, 90], [96, 0x80, 67, 0], [0, 0x90, 69, 90], [96, 0x80, 69, 0]]);
    const bass = track([[0, 0xc1, 33], [0, 0x91, 36, 110], [192, 0x81, 36, 0]]);   // fingered bass, C2
    const {song} = midiToSong(file(1, 96, [conductor, piano, bass]), {name: 'two parts'});
    assert.equal(song.name, 'two parts');
    const n = notesOf(song);
    const b = n.find(x => x.inst === 'bass')!;
    assert.equal(b.midi, 36); assert.equal(b.step, 0);
    assert.deepEqual(n.filter(x => x.inst === 'harp').map(x => [x.step, x.midi]), [[0, 67], [1, 69]]);
    assert.ok(Math.abs(stepSeconds(song) - 0.6) < 1e-9);   // quarter notes at 100 bpm
});

test('a tempo change keeps the notes where they sound', () => {
    // ppq 4. Four quarter notes at 120 bpm (0.5 s each), then the tempo halves: two quarter notes of 1 s each
    const t = track([
        [0, ...tempo(120)],
        [0, 0x90, 60, 100], [4, 0x90, 62, 100], [4, 0x90, 64, 100], [4, 0x90, 65, 100],
        [4, ...tempo(60)], [0, 0x90, 67, 100], [4, 0x90, 69, 100],
    ]);
    const {song} = midiToSong(file(0, 4, [t]));
    const sec = stepSeconds(song);
    const times = notesOf(song).map(x => +(x.step * sec).toFixed(3));
    assert.deepEqual(times, [0, 0.5, 1, 1.5, 2, 3]);
});

test('channel 10 drums become bass drum, snare and clicks', () => {
    const t = track([[0, 0x99, 36, 120], [24, 0x99, 38, 100], [24, 0x99, 42, 80], [24, 0x99, 49, 80]]);
    const {song} = midiToSong(file(0, 48, [t]));
    const n = notesOf(song);
    assert.deepEqual(n.map(x => x.inst), ['basedrum', 'snare', 'hat', 'hat']);
    assert.equal(drumFor(45).inst, instrumentById('basedrum'));   // a tom
    assert.equal(drumFor(39).inst, instrumentById('snare'));      // a clap
});

test('notes out of range: the part moves by octaves, strays fold in, and the note says so', () => {
    // a flute part (program 73) an octave and more below the flute's F♯4–F♯6: it goes to the guitar, whose range it fits as is
    const low = track([[0, 0xc0, 73], [0, 0x90, 50, 100], [12, 0x90, 52, 100], [12, 0x90, 55, 100], [12, 0x90, 57, 100]]);
    const r1 = midiToSong(file(0, 24, [low]));
    assert.deepEqual(notesOf(r1.song).map(x => [x.inst, x.midi]), [['guitar', 50], ['guitar', 52], ['guitar', 55], ['guitar', 57]]);
    // a synth lead (bit: F♯3–F♯5 only) two octaves low: the whole part moves up two octaves
    const lead = track([[0, 0xc0, 80], [0, 0x90, 30, 100], [12, 0x90, 32, 100], [12, 0x90, 34, 100], [12, 0x90, 37, 100]]);
    const r3 = midiToSong(file(0, 24, [lead]));
    assert.deepEqual(notesOf(r3.song).map(x => [x.inst, x.midi]), [['bit', 54], ['bit', 56], ['bit', 58], ['bit', 61]]);
    assert.ok(r3.notes.some(s => s.startsWith('1 part was moved by an octave or two')), r3.notes.join(' | '));
    // a harp part around C4 with one stray note four octaves up: it folds into range and is counted
    const stray = track([[0, 0x90, 60, 100], [12, 0x90, 62, 100], [12, 0x90, 64, 100], [12, 0x90, 65, 100], [12, 0x90, 67, 100],
        [12, 0x90, 69, 100], [12, 0x90, 71, 100], [12, 0x90, 72, 100], [12, 0x90, 74, 100], [12, 0x90, 76, 100], [12, 0x90, 120, 100]]);
    const r2 = midiToSong(file(0, 24, [stray]));
    const n = notesOf(r2.song);
    assert.equal(n.length, 11);
    assert.ok(n.every(x => x.inst === 'harp' && x.clicks >= 0 && x.clicks <= 24));
    assert.equal(n.at(-1)!.midi % 12, 120 % 12);   // same note name, a few octaves down
    assert.ok(r2.notes.some(s => s.startsWith('1 note was outside')), r2.notes.join(' | '));
});

test('a chord stays on one layer; layers never exceed 16', () => {
    const chord = track([[0, 0x90, 60, 100], [0, 0x90, 64, 100], [0, 0x90, 67, 100]]);
    const {song} = midiToSong(file(0, 96, [chord]));
    assert.equal(song.layers.length, 1); assert.equal(song.layers[0].notes.size, 3);
    // 20 parts on 20 tracks (every program family): merged by instrument to at most 16 layers
    const tracks = Array.from({length: 20}, (_, i) => track([[0, 0xc0 | (i % 9), i * 6], [0, 0x90 | (i % 9), 60, 100]]));
    assert.ok(midiToSong(file(1, 96, tracks)).song.layers.length <= 16);
});

test('programs pick instruments by family', () => {
    const id = (p: number) => INSTRUMENTS[instrumentForProgram(p)].id;
    assert.equal(id(0), 'harp'); assert.equal(id(25), 'guitar'); assert.equal(id(33), 'bass'); assert.equal(id(73), 'flute');
    assert.equal(id(9), 'bell'); assert.equal(id(13), 'xylophone'); assert.equal(id(105), 'banjo'); assert.equal(id(80), 'bit');
});

test('friendly errors for files it can\'t read', () => {
    assert.throws(() => midiToSong(Uint8Array.from(ascii('hello, world, not midi'))), /isn't a MIDI file/);
    const smpte = Uint8Array.from([...ascii('MThd'), ...be(6, 4), 0, 0, 0, 1, 0xe7, 0x28, ...track([[0, 0x90, 60, 100]])]);
    assert.throws(() => midiToSong(smpte), /SMPTE/);
    assert.throws(() => midiToSong(file(0, 96, [track([[0, ...tempo(120)]])])), /no notes/);
});
