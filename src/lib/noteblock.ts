// src/lib/noteblock.ts — the note block music maker's model (/noteblock/): instruments, pitches, the song, its compact link
// (#s=…), Note Block Studio (.nbs) files and the build guide. No DOM and no audio here (src/lib/noteblock-audio.ts plays it),
// so test/noteblock.test.ts runs it in Node.
//
// How the game does it: a note block has 25 pitches, from 0 to 24 right-clicks, each a semitone up; the sound is played at
// pitch 2^((clicks − 12) / 12), so 12 clicks is the sample's own pitch. The block beneath picks the instrument. A step of the
// song is a whole number of redstone ticks (0.1 s), as repeaters delay in redstone ticks (1 to 4 each).

/** One instrument. `octave`: its range in octaves from the harp's F♯3–F♯5 (bass −2: F♯1–F♯3). `item`: the texture shown for
 *  the block beneath (read from Mojang's jar in the visitor's browser, never shipped). `sound`: the game's sound file
 *  (assets/minecraft/sounds/<sound>.ogg, from the visitor's own game folder only). `nbs`: Note Block Studio's instrument id. */
export interface Instrument {
    id: string; name: string; block: string; blocks: string; item: string; sound: string; octave: number;
    percussion?: boolean; color: string; nbs: number;
}

export const INSTRUMENTS: Instrument[] = [
    {id: 'harp', name: 'Harp', block: 'Dirt', blocks: 'Any other block (dirt, grass, air…)', item: 'block/dirt', sound: 'note/harp2', octave: 0, color: '#5a9bd5', nbs: 0},
    {id: 'bass', name: 'Bass', block: 'Oak planks', blocks: 'Wood: planks, logs and other wooden blocks', item: 'block/oak_planks', sound: 'note/bassattack', octave: -2, color: '#a2834f', nbs: 1},
    {id: 'basedrum', name: 'Bass drum', block: 'Stone', blocks: 'Stone, cobblestone, netherrack, obsidian and other stone-like blocks', item: 'block/stone', sound: 'note/bd', octave: 0, percussion: true, color: '#8a8a8a', nbs: 2},
    {id: 'snare', name: 'Snare drum', block: 'Sand', blocks: 'Sand, gravel or concrete powder', item: 'block/sand', sound: 'note/snare', octave: 0, percussion: true, color: '#dbd3a0', nbs: 3},
    {id: 'hat', name: 'Clicks and sticks', block: 'Glass', blocks: 'Glass, sea lantern or beacon', item: 'block/glass', sound: 'note/hat', octave: 0, percussion: true, color: '#b9d9e0', nbs: 4},
    {id: 'guitar', name: 'Guitar', block: 'Wool', blocks: 'Wool', item: 'block/white_wool', sound: 'note/guitar', octave: -1, color: '#e9ecec', nbs: 5},
    {id: 'flute', name: 'Flute', block: 'Clay', blocks: 'Clay (the block)', item: 'block/clay', sound: 'note/flute', octave: 1, color: '#a0a6b3', nbs: 6},
    {id: 'bell', name: 'Bell', block: 'Block of gold', blocks: 'Block of gold', item: 'block/gold_block', sound: 'note/bell', octave: 2, color: '#f6d03d', nbs: 7},
    {id: 'chime', name: 'Chime', block: 'Packed ice', blocks: 'Packed ice', item: 'block/packed_ice', sound: 'note/icechime', octave: 2, color: '#8db4fe', nbs: 8},
    {id: 'xylophone', name: 'Xylophone', block: 'Bone block', blocks: 'Bone block', item: 'block/bone_block_side', sound: 'note/xylobone', octave: 2, color: '#e5e1cf', nbs: 9},
    {id: 'iron_xylophone', name: 'Iron xylophone', block: 'Block of iron', blocks: 'Block of iron', item: 'block/iron_block', sound: 'note/iron_xylophone', octave: 0, color: '#d8d8d8', nbs: 10},
    {id: 'cow_bell', name: 'Cow bell', block: 'Soul sand', blocks: 'Soul sand', item: 'block/soul_sand', sound: 'note/cow_bell', octave: 1, color: '#6d5244', nbs: 11},
    {id: 'didgeridoo', name: 'Didgeridoo', block: 'Pumpkin', blocks: 'Pumpkin', item: 'block/pumpkin_side', sound: 'note/didgeridoo', octave: -2, color: '#e38a1d', nbs: 12},
    {id: 'bit', name: 'Bit', block: 'Block of emerald', blocks: 'Block of emerald', item: 'block/emerald_block', sound: 'note/bit', octave: 0, color: '#2fd06a', nbs: 13},
    {id: 'banjo', name: 'Banjo', block: 'Hay bale', blocks: 'Hay bale', item: 'block/hay_block_side', sound: 'note/banjo', octave: 0, color: '#c9a92a', nbs: 14},
    {id: 'pling', name: 'Pling', block: 'Glowstone', blocks: 'Glowstone', item: 'block/glowstone', sound: 'note/pling', octave: 0, color: '#fbda74', nbs: 15},
    // the copper trumpets (26.x): one per weathering stage, waxed or not. Not in Note Block Studio's 16; .nbs files carry them
    // as custom instruments.
    {id: 'trumpet', name: 'Trumpet', block: 'Block of copper', blocks: 'Copper blocks, waxed or not', item: 'block/copper_block', sound: 'note/trumpet', octave: 0, color: '#c06a4b', nbs: -1},
    {id: 'trumpet_exposed', name: 'Exposed trumpet', block: 'Exposed copper', blocks: 'Exposed copper blocks, waxed or not', item: 'block/exposed_copper', sound: 'note/trumpet_exposed', octave: 0, color: '#a1806a', nbs: -1},
    {id: 'trumpet_weathered', name: 'Weathered trumpet', block: 'Weathered copper', blocks: 'Weathered copper blocks, waxed or not', item: 'block/weathered_copper', sound: 'note/trumpet_weathered', octave: 0, color: '#6c9e75', nbs: -1},
    {id: 'trumpet_oxidized', name: 'Oxidised trumpet', block: 'Oxidised copper', blocks: 'Oxidised copper blocks, waxed or not', item: 'block/oxidized_copper', sound: 'note/trumpet_oxidized', octave: 0, color: '#52a38a', nbs: -1},
];
export const instrumentById = (id: string) => INSTRUMENTS.findIndex(i => i.id === id);

/** Pitches: 0 to 24 right-clicks. */
export const KEYS = 25;
/** The sound's playback rate for `clicks` right-clicks, as the game plays it. */
export const pitchOf = (clicks: number) => 2 ** ((clicks - 12) / 12);
/** MIDI note number of `clicks` on `inst` (harp: 0 clicks = F♯3 = 54). */
export const midiOf = (inst: number, clicks: number) => 54 + clicks + 12 * (INSTRUMENTS[inst]?.octave ?? 0);
const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
/** 'F♯4' for a MIDI note. */
export const midiName = (m: number) => NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
/** The note's name ('F♯4') on that instrument, or just its letter for drums (whose pitch has no octave). */
export const noteName = (inst: number, clicks: number) => INSTRUMENTS[inst]?.percussion ? NAMES[(clicks + 6) % 12] : midiName(midiOf(inst, clicks));
/** A black key on a piano (the rows the grid shades). */
export const isSharp = (clicks: number) => [1, 3, 6, 8, 10].includes((clicks + 6) % 12);

// ---- the song ----

export interface Layer { inst: number; vol: number; mute: boolean; notes: Set<number> }
/** `tps`: an opened .nbs file's own tempo (ticks a second) when it isn't a whole number of redstone ticks a step: playback
 * keeps it (so the song isn't sped up or slowed down); building it in the game needs `ticks`. Changing the step drops it. */
export interface Song { name: string; ticks: number; length: number; layers: Layer[]; tps?: number }
/** Seconds a step lasts when played here. */
export const stepSeconds = (s: Song) => s.tps ? 1 / s.tps : s.ticks / 10;
/** A note is step × 32 + clicks in its layer's set. */
export const code = (step: number, clicks: number) => step * 32 + clicks;
export const stepOf = (c: number) => c >> 5;
export const keyOf = (c: number) => c & 31;

export const MAX_LAYERS = 16, MAX_LENGTH = 2048, MAX_TICKS = 40;
export const newLayer = (inst = 0): Layer => ({inst, vol: 100, mute: false, notes: new Set()});
export const emptySong = (): Song => ({name: '', ticks: 2, length: 32, layers: [newLayer(0)]});
export const cloneSong = (s: Song): Song => ({...s, layers: s.layers.map(l => ({...l, notes: new Set(l.notes)}))});
export const noteCount = (s: Song) => s.layers.reduce((n, l) => n + l.notes.size, 0);
/** The step after the last note (0 for an empty song). */
export const lastStep = (s: Song) => s.layers.reduce((m, l) => { for (const c of l.notes) m = Math.max(m, stepOf(c) + 1); return m; }, 0);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** Drop notes past the song's end and clamp every number into range. */
export function tidy(s: Song): Song {
    s.ticks = clamp(Math.round(s.ticks) || 2, 1, MAX_TICKS);
    s.length = clamp(Math.round(s.length) || 32, 1, MAX_LENGTH);
    s.layers = s.layers.slice(0, MAX_LAYERS);
    if (!s.layers.length) s.layers.push(newLayer());
    for (const l of s.layers) {
        l.inst = clamp(l.inst | 0, 0, INSTRUMENTS.length - 1); l.vol = clamp(Math.round(l.vol), 0, 100);
        for (const c of [...l.notes]) if (stepOf(c) >= s.length || keyOf(c) >= KEYS) l.notes.delete(c);
    }
    return s;
}

// ---- the link: #s=<base64url> ----
// Bytes: format (1 = as is, 2 = the rest deflate-raw compressed), then varints: ticks, length, layer count; per layer: the
// instrument, volume (+128 if muted), note count, then each note as the gap from the previous one's code (sorted).

const b64 = (b: Uint8Array) => { let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64 = (s: string) => { const t = atob(s.replace(/-/g, '+').replace(/_/g, '/')); const b = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) b[i] = t.charCodeAt(i); return b; };

function packSong(s: Song): Uint8Array {
    const out: number[] = [];
    const v = (n: number) => { do { let b = n & 127; n = Math.floor(n / 128); if (n) b |= 128; out.push(b); } while (n); };
    v(s.ticks); v(s.length); v(s.layers.length);
    for (const l of s.layers) {
        out.push(l.inst, l.vol | (l.mute ? 128 : 0));
        const notes = [...l.notes].sort((a, b) => a - b);
        v(notes.length);
        let prev = 0;
        for (const c of notes) { v(c - prev); prev = c; }
    }
    return Uint8Array.from(out);
}
function unpackSong(b: Uint8Array): Song {
    let p = 0;
    const byte = () => { if (p >= b.length) throw new Error('The link is cut short.'); return b[p++]; };
    const v = () => { let n = 0, m = 1, x; do { x = byte(); n += (x & 127) * m; m *= 128; } while (x & 128 && m < 2 ** 35); return n; };
    const s: Song = {name: '', ticks: v(), length: v(), layers: []};
    const count = v();
    if (count > MAX_LAYERS) throw new Error('Too many layers.');
    for (let i = 0; i < count; i++) {
        const inst = byte(), vm = byte(), n = v(), l: Layer = {inst, vol: vm & 127, mute: !!(vm & 128), notes: new Set()};
        let c = 0;
        for (let j = 0; j < n; j++) { c += v(); l.notes.add(c); }
        s.layers.push(l);
    }
    return tidy(s);
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream) {
    const r = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);
    return new Uint8Array(await new Response(r).arrayBuffer());
}
/** The song as the link's `s` value (deflated when that's shorter and the browser can). */
export async function encodeSong(s: Song): Promise<string> {
    const raw = packSong(s);
    let best = new Uint8Array(raw.length + 1); best[0] = 1; best.set(raw, 1);
    if (typeof CompressionStream === 'function' && raw.length > 40) {
        try {
            const z = await pipe(raw, new CompressionStream('deflate-raw'));
            if (z.length + 1 < best.length) { best = new Uint8Array(z.length + 1); best[0] = 2; best.set(z, 1); }
        } catch { /* keep it as is */ }
    }
    return b64(best);
}
export async function decodeSong(text: string): Promise<Song> {
    const b = unb64(text);
    if (b[0] === 1) return unpackSong(b.subarray(1));
    if (b[0] === 2) return unpackSong(await pipe(b.subarray(1), new DecompressionStream('deflate-raw')));
    throw new Error('This link is from a newer version of the page.');
}

// ---- Note Block Studio files (.nbs), the open format documented at opennbs.org ----
// Keys there are piano keys, 0 = A0; the note block's range is 33 (F♯3) to 57 (F♯5). Tempo is ticks a second × 100.

class Reader {
    p = 0; b: Uint8Array; dv: DataView;
    constructor(b: Uint8Array) { this.b = b; this.dv = new DataView(b.buffer, b.byteOffset, b.byteLength); }
    need(n: number) { if (this.p + n > this.b.length) throw new Error('The file ends too soon: is it a .nbs file?'); }
    u8() { this.need(1); return this.b[this.p++]; }
    i16() { this.need(2); const v = this.dv.getInt16(this.p, true); this.p += 2; return v; }
    i32() { this.need(4); const v = this.dv.getInt32(this.p, true); this.p += 4; return v; }
    str() {
        const n = this.i32(); if (n < 0 || n > 1e6) throw new Error('Not a .nbs file.'); this.need(n);
        let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(this.b[this.p + i]);
        this.p += n; return s;
    }
}

export interface ImportResult { song: Song; notes: string[] }

/** Read a .nbs file (the original format and versions 1 to 5). Notes are grouped into one layer per instrument (the
 *  sequencer's layers have one instrument each); keys outside the note block's range move by octaves into it. */
export function readNbs(bytes: Uint8Array): ImportResult {
    const r = new Reader(bytes), notes: string[] = [];
    let version = 0, length = r.i16();
    if (length === 0) { version = r.u8(); r.u8(); if (version >= 3) length = r.i16(); }
    if (version > 5) notes.push(`This file is version ${version} of the format; this page knows up to 5, so some of it may be off.`);
    const layerCount = r.i16(), name = r.str(); r.str(); r.str(); r.str();
    const tempo = r.i16() / 100; r.u8(); r.u8(); r.u8(); for (let i = 0; i < 5; i++) r.i32(); r.str();
    if (version >= 4) { r.u8(); r.u8(); r.i16(); }
    const raw: {tick: number; layer: number; inst: number; key: number}[] = [];
    let tick = -1;
    for (;;) {
        const jt = r.i16(); if (!jt) break; tick += jt;
        let layer = -1;
        for (;;) {
            const jl = r.i16(); if (!jl) break; layer += jl;
            const inst = r.u8(), key = r.u8();
            if (version >= 4) { r.u8(); r.u8(); r.i16(); }
            raw.push({tick, layer, inst, key});
        }
    }
    const vols: number[] = [], muted = new Set<number>();
    try {
        for (let i = 0; i < layerCount; i++) { r.str(); if (version >= 4) r.u8(); const v = r.u8(); vols.push(v); if (v === 0) muted.add(i); if (version >= 2) r.u8(); }
    } catch { /* layer details are optional to us */ }
    const custom: string[] = [];
    try { const n = r.u8(); for (let i = 0; i < n; i++) { const nm = r.str(); r.str(); r.u8(); r.u8(); custom.push(nm); } } catch { /* none */ }

    // tempo → whole redstone ticks a step
    const tps = tempo > 0 ? tempo : 10, exact = 10 / tps, ticks = clamp(Math.round(exact), 1, MAX_TICKS);
    const odd = Math.abs(exact - ticks) > 0.01;
    if (odd) notes.push(`Its tempo, ${tps.toFixed(2).replace(/\.?0+$/, '')} steps a second, isn't a whole number of redstone ticks a step: it plays here at its own speed, but built in the game it would run at ${ticks} tick${ticks === 1 ? '' : 's'} a step (${(10 / ticks).toFixed(2).replace(/\.?0+$/, '')} a second).`);
    const byInst = new Map<number, Layer>();
    let moved = 0, dropped = 0, customCount = 0;
    for (const n of raw) {
        let inst = INSTRUMENTS.findIndex(i => i.nbs === n.inst && i.nbs >= 0);
        if (inst < 0) {
            const nm = (custom[n.inst - 16] ?? '').toLowerCase();
            inst = INSTRUMENTS.findIndex(i => nm.includes(i.id.replace('_', ' ')) || nm.includes(i.id));
            if (inst < 0) { inst = 0; customCount++; }
        }
        let k = n.key - 33;
        while (k < 0) { k += 12; moved++; }
        while (k > 24) { k -= 12; moved++; }
        if (n.tick >= MAX_LENGTH) { dropped++; continue; }
        let l = byInst.get(inst);
        if (!l) { l = newLayer(inst); byInst.set(inst, l); }
        l.notes.add(code(n.tick, k));
    }
    if (moved) notes.push(`${moved} note${moved === 1 ? ' was' : 's were'} outside the note block's two octaves and moved by an octave or more.`);
    if (customCount) notes.push(`${customCount} note${customCount === 1 ? '' : 's'} used custom sounds and play on the harp here.`);
    if (dropped) notes.push(`The song is longer than ${MAX_LENGTH} steps; the rest was left out.`);
    const layers = [...byInst.entries()].sort((a, b) => a[0] - b[0]).map(e => e[1]).slice(0, MAX_LAYERS);
    let end = length + 1;
    for (const n of raw) end = Math.max(end, n.tick + 1);
    const song: Song = {name: name.trim(), ticks, length: Math.max(8, Math.min(MAX_LENGTH, Math.ceil(end / 4) * 4)), layers, ...(odd ? {tps} : {})};
    return {song: tidy(song), notes};
}

/** Write the song as a version 5 .nbs file. Each layer becomes as many Note Block Studio layers as it has notes at once. */
export function writeNbs(s: Song): Uint8Array {
    const out: number[] = [];
    const u8 = (v: number) => out.push(v & 255);
    const i16 = (v: number) => { u8(v); u8(v >> 8); };
    const i32 = (v: number) => { i16(v & 0xffff); i16((v >>> 16) & 0xffff); };
    const str = (t: string) => { const b = [...t].map(c => { const x = c.charCodeAt(0); return x < 256 ? x : 63; }); i32(b.length); for (const x of b) u8(x); };
    // which custom instruments (the trumpets) are used, in order
    const customs = INSTRUMENTS.map((_, i) => i).filter(i => INSTRUMENTS[i].nbs < 0 && s.layers.some(l => l.inst === i && l.notes.size));
    const nbsInst = (i: number) => INSTRUMENTS[i].nbs >= 0 ? INSTRUMENTS[i].nbs : 16 + customs.indexOf(i);
    // NBS layers: per sequencer layer, enough to hold its biggest chord
    const rows: {layer: Layer; sub: number}[] = [];
    const byStep = s.layers.map(l => { const m = new Map<number, number[]>(); for (const c of l.notes) { const st = stepOf(c); (m.get(st) ?? m.set(st, []).get(st)!).push(keyOf(c)); } for (const v of m.values()) v.sort((a, b) => b - a); return m; });
    const depths = byStep.map(m => { let d = 1; for (const v of m.values()) d = Math.max(d, v.length); return d; });
    s.layers.forEach((l, i) => { for (let d = 0; d < depths[i]; d++) rows.push({layer: l, sub: d}); });
    const last = lastStep(s);
    i16(0); u8(5); u8(16); i16(Math.max(last, s.length)); i16(rows.length);
    str(s.name || 'Untitled'); str(''); str(''); str('Made with seedcraft.app/noteblock/');
    i16(Math.round(s.tps ? s.tps * 100 : 1000 / s.ticks)); u8(0); u8(10); u8(4); for (let i = 0; i < 5; i++) i32(0); str('');
    u8(0); u8(0); i16(0);
    // notes, tick by tick
    let prevTick = -1;
    for (let st = 0; st < s.length; st++) {
        const here: {row: number; inst: number; key: number}[] = [];
        let row = 0;
        s.layers.forEach((l, i) => {
            (byStep[i].get(st) ?? []).forEach((k, d) => here.push({row: row + d, inst: nbsInst(l.inst), key: k + 33}));
            row += depths[i];
        });
        if (!here.length) continue;
        i16(st - prevTick); prevTick = st;
        let prevRow = -1;
        for (const n of here) { i16(n.row - prevRow); prevRow = n.row; u8(n.inst); u8(n.key); u8(100); u8(100); i16(0); }
        i16(0);
    }
    i16(0);
    rows.forEach(({layer, sub}) => { str(INSTRUMENTS[layer.inst].name + (sub ? ` ${sub + 1}` : '')); u8(0); u8(layer.mute ? 0 : layer.vol); u8(100); });
    u8(customs.length);
    for (const i of customs) { str(INSTRUMENTS[i].name); str(`${INSTRUMENTS[i].id}.ogg`); u8(45); u8(0); }
    return Uint8Array.from(out);
}

// ---- the build guide ----

/** A redstone delay split into repeaters (each 1 to 4 ticks): 6 → [4, 2]. */
export function repeaters(ticks: number): number[] {
    const out: number[] = [];
    for (let t = ticks; t > 0; t -= 4) out.push(Math.min(4, t));
    return out;
}
export interface GuideNote { layer: number; inst: number; clicks: number }
export interface GuideStep { step: number; time: number; delay: number; notes: GuideNote[] }
/** Each step that plays something, with the redstone delay since the one before (from the start for the first). */
export function buildGuide(s: Song): GuideStep[] {
    const steps = new Map<number, GuideNote[]>();
    s.layers.forEach((l, i) => { if (l.mute) return; for (const c of l.notes) { const st = stepOf(c); (steps.get(st) ?? steps.set(st, []).get(st)!).push({layer: i, inst: l.inst, clicks: keyOf(c)}); } });
    let prev = 0;
    return [...steps.keys()].sort((a, b) => a - b).map(st => {
        const g: GuideStep = {step: st, time: st * s.ticks / 10, delay: (st - prev) * s.ticks, notes: steps.get(st)!.sort((a, b) => a.inst - b.inst || a.clicks - b.clicks)};
        prev = st;
        return g;
    });
}
/** How many note blocks sit on each instrument's block (index = instrument). */
export function blockCounts(s: Song): number[] {
    const n = INSTRUMENTS.map(() => 0);
    for (const l of s.layers) if (!l.mute) n[l.inst] += l.notes.size;
    return n;
}

// ---- writing songs as text (the examples) ----

/** A line of music: one token per step, `-` or `.` for nothing new, `|` between bars (ignored), notes as 'C4', 'F#5', 'Bb3',
 *  chords as 'C4+E4'. Returns the layer's notes for `inst`; throws if a note is outside its range. */
export function parseLine(text: string, inst: number, offset = 0): Set<number> {
    const out = new Set<number>();
    let step = offset;
    for (const tok of text.trim().split(/\s+/)) {
        if (tok === '|' || !tok) continue;
        if (tok !== '-' && tok !== '.') for (const n of tok.split('+')) {
            const m = /^([A-G])([#b]?)(-?\d)$/.exec(n);
            if (!m) throw new Error(`Bad note ${n}`);
            const midi = 12 * (Number(m[3]) + 1) + [0, 2, 4, 5, 7, 9, 11]['CDEFGAB'.indexOf(m[1])] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
            const k = midi - midiOf(inst, 0);
            if (k < 0 || k > 24) throw new Error(`${n} is outside the ${INSTRUMENTS[inst].name.toLowerCase()}'s range`);
            out.add(code(step, k));
        }
        step++;
    }
    return out;
}
