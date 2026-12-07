// src/lib/midi.ts — Standard MIDI Files (.mid, .midi) for the note block music maker (/noteblock/): a small reader written
// from the published SMF 1.0 spec, and midiToSong, which turns a file into a note block song. No DOM, so test/midi.test.ts
// runs it in Node.
//
// How the conversion works:
// - Time: every note-on is put in seconds through the file's tempo map (so tempo changes are honoured), then quantised to
//   one fixed step. The step is a simple fraction of a beat at the song's main tempo (the tempo that lasts longest): the
//   coarsest of 1, 2, 3, 4, 6, 8, 12 or 16 steps a beat that still lands nearly every note on a step, kept to at most 20
//   steps a second, and coarse enough for the song to fit in the longest song (2048 steps) where it can. Leading silence is
//   trimmed by whole steps.
// - Pitch: a note block plays 25 semitones (F♯3–F♯5 on the harp; other instruments sit whole octaves away). Each part (one
//   track and channel with one General MIDI program) gets an instrument from its program's family, then the whole part
//   moves by octaves to where most of its notes fit (or to a neighbouring instrument such as bass or flute when that fits
//   better); notes still outside are folded in by octaves. A wide part (a piano's two hands) is split in two first.
// - Drums (channel 10) become the bass drum, snare drum or clicks and sticks, by General MIDI drum key.
// - Loudness: a layer's volume is its notes' average velocity times the channel's volume controller.
// Note blocks only strike, so note lengths, pitch bends and the like are left out.

import {INSTRUMENTS, MAX_LAYERS, MAX_LENGTH, MAX_TICKS, KEYS, code, instrumentById, newLayer, tidy, type Layer, type Song} from './noteblock.ts';

// ---- the file ----

export interface MidiNote { tick: number; track: number; channel: number; key: number; velocity: number; program: number }
export interface MidiFile {
    format: number; ppq: number;
    /** Tempo changes in file ticks, sorted; microseconds a quarter note. */
    tempos: {tick: number; usPerQuarter: number}[];
    notes: MidiNote[];
    /** Track names (meta event 3), by track; '' when a track has none. */
    names: string[];
    /** Each channel's first volume controller (CC 7) value, 0–127. */
    channelVolume: number[];
    /** The last tick of any event. */
    endTick: number;
}

const latin1 = (b: Uint8Array) => { let s = ''; for (const x of b) s += String.fromCharCode(x); return s; };
const tag = (b: Uint8Array, p: number) => String.fromCharCode(b[p], b[p + 1], b[p + 2], b[p + 3]);
const u32 = (b: Uint8Array, p: number) => ((b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]) >>> 0;
const u16 = (b: Uint8Array, p: number) => (b[p] << 8) | b[p + 1];

/** Read a Standard MIDI File (format 0 or 1; a RIFF "RMID" wrapper is fine). Throws plain-worded errors. */
export function readMidi(bytes: Uint8Array): MidiFile {
    // find the header: at the start, or inside an RMID wrapper
    let p = 0;
    if (bytes.length >= 4 && tag(bytes, 0) !== 'MThd') {
        const limit = Math.min(bytes.length - 4, 256);
        p = -1;
        for (let i = 0; i <= limit; i++) if (tag(bytes, i) === 'MThd') { p = i; break; }
        if (p < 0) throw new Error("This isn't a MIDI file (it doesn't start like one).");
    }
    if (bytes.length < p + 14 || tag(bytes, p) !== 'MThd') throw new Error("This isn't a MIDI file (it doesn't start like one).");
    const hlen = u32(bytes, p + 4), format = u16(bytes, p + 8), ntrks = u16(bytes, p + 10), division = u16(bytes, p + 12);
    if (division & 0x8000) throw new Error('This MIDI file counts time in film frames (SMPTE), which this page can\'t read. Save it again with beats (PPQ) timing.');
    if (format > 2) throw new Error(`This MIDI file is format ${format}, which isn't one this page knows.`);
    if (format === 2) throw new Error('This MIDI file holds several separate songs (format 2), which this page can\'t play. Save it as format 0 or 1.');
    const ppq = division || 96;
    p += 8 + hlen;

    const out: MidiFile = {format, ppq, tempos: [], notes: [], names: [], channelVolume: new Array(16).fill(-1), endTick: 0};
    let track = 0;
    while (track < ntrks && p + 8 <= bytes.length) {
        const id = tag(bytes, p), len = u32(bytes, p + 4), start = p + 8, end = Math.min(bytes.length, start + len);
        p = start + len;
        if (id !== 'MTrk') continue;   // unknown chunks are skipped, as the spec asks
        readTrack(bytes.subarray(start, end), track, out);
        track++;
    }
    if (!track) throw new Error('This MIDI file has no tracks.');
    out.tempos.sort((a, b) => a.tick - b.tick);
    out.notes.sort((a, b) => a.tick - b.tick || a.track - b.track || a.channel - b.channel || a.key - b.key);
    return out;
}

function readTrack(b: Uint8Array, track: number, out: MidiFile) {
    let p = 0, tick = 0, status = 0, name = '';
    const program = new Array(16).fill(0);
    const vlq = () => { let v = 0; for (let i = 0; i < 4 && p < b.length; i++) { const x = b[p++]; v = v * 128 + (x & 127); if (!(x & 128)) break; } return v; };
    while (p < b.length) {
        tick += vlq();
        if (p >= b.length) break;
        let s = b[p];
        if (s & 0x80) p++;
        else if (status) s = status;   // running status: the previous channel message's status carries on
        else break;                    // data with no status: the track is damaged; keep what was read
        if (s === 0xff) {
            const type = b[p++], len = vlq(), data = b.subarray(p, Math.min(b.length, p + len)); p += len;
            if (type === 0x2f) break;   // end of track
            if (type === 0x51 && data.length >= 3) out.tempos.push({tick, usPerQuarter: (data[0] << 16) | (data[1] << 8) | data[2]});
            else if (type === 0x03 && !name) name = latin1(data).replace(/\0+$/, '').trim();
            continue;
        }
        if (s === 0xf0 || s === 0xf7) { const len = vlq(); p += len; status = 0; continue; }   // system exclusive
        if (s >= 0xf8) continue;        // real-time bytes carry no data
        if (s >= 0xf1) { p += s === 0xf2 ? 2 : s === 0xf1 || s === 0xf3 ? 1 : 0; status = 0; continue; }
        status = s;
        const kind = s & 0xf0, ch = s & 15, d1 = b[p++] ?? 0, d2 = kind === 0xc0 || kind === 0xd0 ? 0 : b[p++] ?? 0;
        if (kind === 0x90 && d2 > 0) out.notes.push({tick, track, channel: ch, key: d1 & 127, velocity: d2 & 127, program: program[ch]});
        else if (kind === 0xc0) program[ch] = d1 & 127;
        else if (kind === 0xb0 && d1 === 7 && out.channelVolume[ch] < 0) out.channelVolume[ch] = d2 & 127;
    }
    out.names[track] = name;
    out.endTick = Math.max(out.endTick, tick);
}

/** Seconds at each file tick, through the tempo map (120 beats a minute until the first tempo event). */
export function tickClock(m: MidiFile): (tick: number) => number {
    const segs: {tick: number; sec: number; spt: number}[] = [];
    let tick = 0, sec = 0, spt = 0.5 / m.ppq;
    for (const t of m.tempos) {
        sec += (t.tick - tick) * spt; tick = t.tick; spt = t.usPerQuarter / 1e6 / m.ppq;
        segs.push({tick, sec, spt});
    }
    return (k: number) => {
        let lo = 0, hi = segs.length - 1, at = -1;
        while (lo <= hi) { const mid = (lo + hi) >> 1; if (segs[mid].tick <= k) { at = mid; lo = mid + 1; } else hi = mid - 1; }
        return at < 0 ? k * 0.5 / m.ppq : segs[at].sec + (k - segs[at].tick) * segs[at].spt;
    };
}

/** The tempo that lasts longest (in file ticks), in seconds a beat. */
export function mainBeat(m: MidiFile): number {
    const len = new Map<number, number>(), end = Math.max(m.endTick, m.notes.at(-1)?.tick ?? 0);
    let tick = 0, us = 500000;
    for (const t of m.tempos) { len.set(us, (len.get(us) ?? 0) + Math.max(0, t.tick - tick)); tick = t.tick; us = t.usPerQuarter; }
    len.set(us, (len.get(us) ?? 0) + Math.max(0, end - tick) + 1);
    let best = 500000, most = -1;
    for (const [u, n] of len) if (n > most) { most = n; best = u; }
    return best / 1e6;
}

// ---- instruments ----

const I = (id: string) => instrumentById(id);
/** The instrument for a General MIDI program (0–127). */
export function instrumentForProgram(prog: number): number {
    const fam = prog >> 3;
    switch (fam) {
        case 0: return prog === 4 || prog === 5 ? I('pling') : I('harp');                  // pianos (electric ones: pling)
        case 1: return [8, 9, 14].includes(prog) ? I('bell') : prog === 10 ? I('chime') : prog === 11 ? I('iron_xylophone')
            : prog === 12 || prog === 13 ? I('xylophone') : I('harp');                       // chromatic percussion
        case 2: return I('harp');                                                            // organs
        case 3: return I('guitar');                                                          // guitars
        case 4: return I('bass');                                                            // basses
        case 5: return prog === 46 ? I('harp') : prog === 47 ? I('basedrum') : I('flute');  // strings (harp, timpani)
        case 6: return I('harp');                                                            // ensembles, choirs
        case 7: return I('trumpet');                                                         // brass
        case 8: case 9: return I('flute');                                                   // reeds, pipes
        case 10: return I('bit');                                                            // synth leads
        case 11: case 12: return I('pling');                                                 // synth pads, effects
        case 13: return [104, 105, 106].includes(prog) ? I('banjo') : prog === 108 ? I('chime') : prog === 109 ? I('didgeridoo')
            : prog === 110 ? I('flute') : I('harp');                                         // ethnic
        case 14: return prog === 112 ? I('bell') : prog === 113 ? I('cow_bell') : prog === 114 ? I('iron_xylophone')
            : prog === 115 ? I('hat') : prog === 118 ? I('snare') : I('basedrum');           // percussive
        default: return I('harp');                                                           // sound effects
    }
}
/** The general-purpose instruments a part may move to by octave: bass, guitar, harp, flute, bell (F♯1 up to F♯7). */
const LADDER = ['bass', 'guitar', 'harp', 'flute', 'bell'];

/** A General MIDI drum key → instrument and clicks. */
export function drumFor(key: number): {inst: number; clicks: number} {
    const toms: Record<number, number> = {41: 4, 43: 7, 45: 10, 47: 13, 48: 16, 50: 19};
    if (key === 35 || key === 36) return {inst: I('basedrum'), clicks: key === 35 ? 6 : 10};
    if (toms[key] !== undefined) return {inst: I('basedrum'), clicks: toms[key]};
    if (key >= 37 && key <= 40) return {inst: I('snare'), clicks: key === 37 ? 18 : key === 39 ? 16 : 12};
    if ([42, 44, 46].includes(key)) return {inst: I('hat'), clicks: key === 46 ? 18 : 22};
    if ([60, 61, 62, 63, 64, 65, 66, 78, 79].includes(key)) return {inst: I('basedrum'), clicks: 14 + (key % 5)};   // bongos, congas, timbales, cuíca
    return {inst: I('hat'), clicks: [49, 52, 55, 57].includes(key) ? 8 : 14};             // cymbals, bells, shakers, blocks
}

/** Lowest MIDI note an instrument plays (0 clicks). */
const low = (inst: number) => 54 + 12 * INSTRUMENTS[inst].octave;

interface Fit { inst: number; shift: number; outside: number; cost: number }
/** The octave shift (and instrument, among `cands`) that fits the most of `keys` into 25 semitones. */
function fit(keys: number[], cands: number[], preferred: number): Fit {
    let best: Fit | null = null;
    for (const inst of cands) {
        const lo = low(inst);
        for (let o = -4; o <= 4; o++) {
            const shift = o * 12;
            let outside = 0;
            for (const k of keys) { const c = k + shift - lo; if (c < 0 || c >= KEYS) outside++; }
            const cost = outside + keys.length * (0.04 * Math.abs(o) + (inst === preferred ? 0 : 0.03));
            if (!best || cost < best.cost) best = {inst, shift, outside, cost};
        }
    }
    return best!;
}

// ---- the conversion ----

const fmt = (v: number) => v.toFixed(2).replace(/\.?0+$/, '');

export interface MidiOptions { name?: string }
export interface MidiResult { song: Song; notes: string[] }

/** Turn MIDI bytes into a note block song, with plain notes on what was changed to fit. */
export function midiToSong(bytes: Uint8Array, opts: MidiOptions = {}): MidiResult {
    const m = readMidi(bytes), msgs: string[] = [];
    if (!m.notes.length) throw new Error('This MIDI file has no notes to play.');
    const clock = tickClock(m), beat = mainBeat(m);
    const secs = m.notes.map(n => clock(n.tick));

    // the step: the coarsest beat division that puts (nearly) every note on a step, at most 20 steps a second
    const tries = [1, 2, 3, 4, 6, 8, 12, 16].filter(d => d / beat <= 20.0001);
    let step = tries.length ? beat / tries[0] : 1 / 20;
    if (tries.length) {
        // the share of notes that land on a step and within the song's longest length
        const t0 = Math.min(...secs);
        const rate = tries.map(d => {
            const st = beat / d, start = Math.round(t0 / st);
            let hit = 0;
            for (const t of secs) { const e = t / st; if (Math.abs(e - Math.round(e)) <= 0.12 && Math.round(e) - start < MAX_LENGTH) hit++; }
            return hit / secs.length;
        });
        const top = Math.max(...rate);
        const i = rate.findIndex(r => r >= top - 0.03);
        step = beat / tries[i];
        if (top < 0.8) msgs.push('The notes aren\'t on a steady beat (it may have been played in live), so they were moved to the nearest step.');
    }
    const tps = 1 / step, exact = 10 / tps, ticks = Math.min(MAX_TICKS, Math.max(1, Math.round(exact)));
    const odd = Math.abs(exact - ticks) > 0.01;
    const steps = secs.map(t => Math.round(t / step)), first = Math.min(...steps);

    // parts: one per (track, channel, program); drums kept apart
    type Part = {track: number; channel: number; program: number; idx: number[]};
    const parts = new Map<string, Part>();
    m.notes.forEach((n, i) => {
        const drum = n.channel === 9, k = `${n.track}/${n.channel}/${drum ? 0 : n.program}`;
        let p = parts.get(k); if (!p) { p = {track: n.track, channel: n.channel, program: drum ? -1 : n.program, idx: []}; parts.set(k, p); }
        p.idx.push(i);
    });

    // layers: one per (part, instrument)
    type Build = {key: string; inst: number; notes: Set<number>; vel: number; count: number; chVol: number};
    const builds = new Map<string, Build>();
    let folded = 0, shiftedParts = 0, shiftedNotes = 0, dropped = 0, merged = 0;
    const put = (pk: string, inst: number, s: number, clicks: number, vel: number, ch: number) => {
        const k = `${pk}|${inst}`;
        let b = builds.get(k); if (!b) { b = {key: k, inst, notes: new Set(), vel: 0, count: 0, chVol: m.channelVolume[ch] < 0 ? 127 : m.channelVolume[ch]}; builds.set(k, b); }
        if (s >= MAX_LENGTH) { dropped++; return; }
        const c = code(s, clicks);
        if (b.notes.has(c)) { merged++; return; }
        b.notes.add(c); b.vel += vel; b.count++;
    };
    for (const [pk, p] of parts) {
        if (p.program < 0) {
            for (const i of p.idx) { const d = drumFor(m.notes[i].key); put(pk, d.inst, steps[i] - first, d.clicks, m.notes[i].velocity, p.channel); }
            continue;
        }
        const pref = instrumentForProgram(p.program);
        if (INSTRUMENTS[pref].percussion) {   // timpani, taiko and the like: one drum, pitch kept as far as it goes
            for (const i of p.idx) { let c = m.notes[i].key - 54; while (c < 0) c += 12; while (c >= KEYS) c -= 12; put(pk, pref, steps[i] - first, c, m.notes[i].velocity, p.channel); }
            continue;
        }
        const ladder = LADDER.includes(INSTRUMENTS[pref].id) ? LADDER.map(I) : [pref];
        // a wide part (two hands on a piano): split into a high group and the rest, each fitted on its own
        const keys = p.idx.map(i => m.notes[i].key);
        let groups: number[][] = [p.idx];
        const whole = fit(keys, ladder, pref);
        if (whole.outside > keys.length * 0.1 && Math.max(...keys) - Math.min(...keys) > 24) {
            const cut = Math.max(...keys) - 24, hi = p.idx.filter(i => m.notes[i].key >= cut), lo = p.idx.filter(i => m.notes[i].key < cut);
            groups = [hi, lo].filter(g => g.length);
        }
        for (const g of groups) {
            const f = groups.length === 1 ? whole : fit(g.map(i => m.notes[i].key), groups.length > 1 ? LADDER.map(I) : ladder, pref);
            if (f.shift) { shiftedParts++; shiftedNotes += g.length; }
            const lo = low(f.inst);
            for (const i of g) {
                let c = m.notes[i].key + f.shift - lo;
                if (c < 0 || c >= KEYS) { folded++; while (c < 0) c += 12; while (c >= KEYS) c -= 12; }
                put(pk, f.inst, steps[i] - first, c, m.notes[i].velocity, p.channel);
            }
        }
    }

    // to layers; past 16, layers with the same instrument are merged, then the quietest go
    let layers = [...builds.values()].filter(b => b.notes.size).map(b => {
        const l: Layer = newLayer(b.inst);
        l.notes = b.notes; l.vol = Math.max(5, Math.round(b.vel / b.count / 127 * (b.chVol / 127) * 100));
        return {l, n: b.count};
    });
    if (layers.length > MAX_LAYERS) {
        const byInst = new Map<number, {l: Layer; n: number}>();
        for (const x of layers) {
            const y = byInst.get(x.l.inst);
            if (!y) { byInst.set(x.l.inst, x); continue; }
            for (const c of x.l.notes) y.l.notes.add(c);
            y.l.vol = Math.round((y.l.vol * y.n + x.l.vol * x.n) / (y.n + x.n)); y.n += x.n;
        }
        layers = [...byInst.values()];
        msgs.push(`Parts on the same instrument were put together, as a song can have up to ${MAX_LAYERS} layers.`);
        if (layers.length > MAX_LAYERS) {
            layers.sort((a, b) => b.n - a.n);
            const gone = layers.slice(MAX_LAYERS).reduce((s, x) => s + x.n, 0);
            layers = layers.slice(0, MAX_LAYERS);
            msgs.push(`${gone} note${gone === 1 ? '' : 's'} in the smallest parts were left out to stay within ${MAX_LAYERS} layers.`);
        }
    }
    // order: by instrument, as .nbs files open
    layers.sort((a, b) => a.l.inst - b.l.inst);

    if (shiftedParts) msgs.push(`${shiftedParts} part${shiftedParts === 1 ? ' was' : 's were'} moved by an octave or two to suit ${shiftedParts === 1 ? 'its instrument' : 'their instruments'} (${shiftedNotes} note${shiftedNotes === 1 ? '' : 's'}).`);
    if (folded) msgs.push(`${folded} note${folded === 1 ? ' was' : 's were'} outside the note block's two octaves and moved by an octave or more to fit.`);
    if (merged) msgs.push(`${merged} note${merged === 1 ? '' : 's'} landed on the same step and pitch as another and became one.`);
    if (dropped) msgs.push(`The song is longer than ${MAX_LENGTH} steps; the rest was left out.`);
    if (odd) msgs.push(`It plays here at ${fmt(tps)} steps a second, as the file does; built in the game a step is a whole number of redstone ticks, so it would run at ${ticks} tick${ticks === 1 ? '' : 's'} a step (${fmt(10 / ticks)} a second).`);

    let end = 0;
    for (const x of layers) for (const c of x.l.notes) end = Math.max(end, (c >> 5) + 1);
    const name = m.names[0] || (opts.name ?? '');   // the first track's name is the song's (format 0 and 1)
    const song: Song = {name: name.slice(0, 60), ticks, length: Math.max(8, Math.min(MAX_LENGTH, Math.ceil(end / 4) * 4)),
        layers: layers.map(x => x.l), ...(odd ? {tps} : {})};
    return {song: tidy(song), notes: msgs};
}

/** Does this look like a MIDI file (by its first bytes)? */
export const isMidi = (b: Uint8Array) => b.length >= 4 && (tag(b, 0) === 'MThd' || (tag(b, 0) === 'RIFF' && b.length >= 12 && tag(b, 8) === 'RMID'));
