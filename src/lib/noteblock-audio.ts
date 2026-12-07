// src/lib/noteblock-audio.ts — the note block music maker's sound (/noteblock/): one sample per instrument, played at the
// game's pitch 2^((clicks − 12) / 12), as the game does, and a look-ahead scheduler for playback.
//
// The samples, best first: the visitor's own game folder (if they picked one), the game's sounds passed through from Mojang
// by our Worker (/api/sound/note/<name>: Mojang's sound server sends no CORS headers, so the page can't read it directly),
// and a synthesised approximation made here (while those load, offline, or where the browser can't decode Ogg). Nothing of
// Mojang's is ever shipped with the site.
import {INSTRUMENTS, pitchOf, stepSeconds, type Song} from './noteblock.ts';

const F_HARP = 369.994;   // F♯4: what the harp sample plays at pitch 1

// ---- synthesis: a sample per instrument at its pitch-1 note ----

type Gen = (sr: number, f: number) => Float32Array;
const rnd = (() => { let s = 0x2545f491; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) / 4294967296) * 2 - 1; }; })();

/** A plucked string (Karplus–Strong): `damp` 0..1 how much each pass smooths (higher: darker, shorter), `soft` smooths the pluck. */
function pluck(sr: number, f: number, dur: number, damp: number, soft: number, decay: number) {
    const n = Math.round(sr * dur), out = new Float32Array(n), N = Math.max(2, Math.round(sr / f)), buf = new Float32Array(N);
    let prev = 0;
    for (let i = 0; i < N; i++) { prev = prev * soft + rnd() * (1 - soft); buf[i] = prev; }
    let mean = 0; for (const v of buf) mean += v / N; for (let i = 0; i < N; i++) buf[i] -= mean;
    const g = Math.exp(Math.log(0.001) / (decay * f));
    for (let i = 0, j = 0; i < n; i++) {
        const a = buf[j], b = buf[(j + 1) % N];
        out[i] = a;
        buf[j] = g * (a * (1 - damp * 0.5) + b * damp * 0.5);
        j = (j + 1) % N;
    }
    return out;
}
/** A sum of sine partials [ratio, amplitude, decay seconds]. */
function partials(sr: number, f: number, dur: number, ps: number[][], attack = 0.002) {
    const n = Math.round(sr * dur), out = new Float32Array(n);
    for (const [r, a, d] of ps) {
        const w = 2 * Math.PI * f * r / sr;
        if (f * r > sr / 2) continue;
        for (let i = 0; i < n; i++) out[i] += a * Math.sin(w * i) * Math.exp(-i / sr / d);
    }
    const at = Math.round(attack * sr);
    for (let i = 0; i < at && i < n; i++) out[i] *= i / at;
    return out;
}
/** Band-limited sawtooth (all harmonics) or square (odd ones), each harmonic weighted by `shape(hz, k)`. */
function additive(sr: number, f: number, dur: number, odd: boolean, shape: (hz: number, k: number, t: number) => number, env: (t: number) => number, vib = 0) {
    const n = Math.round(sr * dur), out = new Float32Array(n);
    const ks: number[] = []; for (let k = 1; k * f < sr / 2.2 && k < 60; k += odd ? 2 : 1) ks.push(k);
    let ph = 0;
    for (let i = 0; i < n; i++) {
        const t = i / sr; ph += 2 * Math.PI * f * (1 + vib * Math.sin(2 * Math.PI * 5.5 * t)) / sr;
        let v = 0;
        for (const k of ks) v += Math.sin(k * ph) * shape(f * k, k, t) / k;
        out[i] = v * env(t);
    }
    return out;
}
const mix = (...xs: [Float32Array, number][]) => { const n = Math.max(...xs.map(x => x[0].length)), out = new Float32Array(n); for (const [x, g] of xs) for (let i = 0; i < x.length; i++) out[i] += x[i] * g; return out; };
const envelope = (x: Float32Array, sr: number, fn: (t: number) => number) => { for (let i = 0; i < x.length; i++) x[i] *= fn(i / sr); return x; };
function noise(sr: number, dur: number, hp: number, decay: number) {
    const n = Math.round(sr * dur), out = new Float32Array(n);
    let lp = 0, prev = 0;
    for (let i = 0; i < n; i++) { const w = rnd(); lp += (w - lp) * hp; const h = w - lp; out[i] = (h - prev * 0.2) * Math.exp(-i / sr / decay); prev = h; }
    return out;
}
const fadeOut = (x: Float32Array, sr: number) => { const m = Math.min(x.length, Math.round(sr * 0.02)); for (let i = 0; i < m; i++) x[x.length - 1 - i] *= i / m; return x; };
const formant = (hz: number, c: number, w: number) => Math.exp(-(((Math.log2(hz / c)) / w) ** 2));

const GENS: Record<string, Gen> = {
    harp: (sr, f) => mix([pluck(sr, f, 1.4, 0.35, 0.3, 1.1), 1], [partials(sr, f, 1.4, [[1, 1, 0.5]]), 0.25]),
    bass: (sr, f) => mix([pluck(sr, f, 1.2, 0.8, 0.8, 0.9), 1], [partials(sr, f, 1.2, [[1, 1, 0.35], [2, 0.4, 0.2]], 0.004), 0.6]),
    guitar: (sr, f) => pluck(sr, f, 1.4, 0.45, 0.5, 1.0),
    banjo: (sr, f) => mix([pluck(sr, f, 0.8, 0.08, 0, 0.35), 1], [noise(sr, 0.03, 0.5, 0.005), 0.15]),
    flute: (sr, f) => mix(
        [additive(sr, f, 0.9, false, (hz, k) => k === 1 ? 1 : k === 2 ? 0.5 : k === 3 ? 0.2 : 0, t => Math.min(1, t / 0.05) * Math.exp(-t / 0.45), 0.004), 1],
        [envelope(noise(sr, 0.9, 0.05, 0.3), sr, t => Math.min(1, t / 0.03) * 0.5), 0.05]),
    bell: (sr, f) => partials(sr, f, 2.0, [[1, 1, 0.9], [2, 0.5, 0.5], [3, 0.25, 0.3], [4.2, 0.15, 0.15], [5.4, 0.1, 0.1]]),
    chime: (sr, f) => partials(sr, f, 2.4, [[1, 1, 1.2], [1.004, 0.6, 1.0], [2.76, 0.3, 0.5], [5.4, 0.12, 0.25]]),
    xylophone: (sr, f) => partials(sr, f, 0.6, [[1, 1, 0.18], [3.93, 0.35, 0.06], [9.2, 0.1, 0.02]], 0.001),
    iron_xylophone: (sr, f) => envelope(partials(sr, f, 1.6, [[1, 1, 0.8], [4, 0.35, 0.25], [10, 0.06, 0.05]]), sr, t => 1 - 0.25 * (1 - Math.cos(2 * Math.PI * 5.5 * t)) / 2),
    cow_bell: (sr, f) => {
        const sq = (r: number) => additive(sr, f * r, 0.5, true, (hz) => formant(hz, f * 1.5, 1.2), t => 0.3 * Math.exp(-t / 0.03) + 0.7 * Math.exp(-t / 0.18));
        return mix([sq(1), 0.6], [sq(1.48), 0.5]);
    },
    didgeridoo: (sr, f) => additive(sr, f, 1.1, false, (hz, k, t) => 0.35 + formant(hz, 600 + 500 * Math.sin(2 * Math.PI * 1.6 * t) ** 2, 0.6) * 2, t => Math.min(1, t / 0.06) * (t > 0.8 ? Math.max(0, 1 - (t - 0.8) / 0.3) : 1)),
    bit: (sr, f) => additive(sr, f, 0.6, true, () => 1, t => (t < 0.02 ? 1 : Math.exp(-(t - 0.02) / 0.25)) * 0.8),
    pling: (sr, f) => {
        const n = Math.round(sr * 1.5), out = new Float32Array(n);
        for (let i = 0; i < n; i++) { const t = i / sr, idx = 0.6 + 2.6 * Math.exp(-t / 0.25); out[i] = Math.sin(2 * Math.PI * f * t + idx * Math.sin(2 * Math.PI * f * t)) * Math.exp(-t / 0.55) + 0.25 * Math.sin(2 * Math.PI * f * 2 * t) * Math.exp(-t / 0.2); }
        return out;
    },
    basedrum: (sr) => {
        const n = Math.round(sr * 0.45), out = new Float32Array(n);
        let ph = 0;
        for (let i = 0; i < n; i++) { const t = i / sr, hz = 55 + 140 * Math.exp(-t / 0.035); ph += 2 * Math.PI * hz / sr; out[i] = Math.sin(ph) * Math.exp(-t / 0.16); }
        return mix([out, 1], [noise(sr, 0.02, 0.3, 0.003), 0.3]);
    },
    snare: (sr) => mix([noise(sr, 0.3, 0.12, 0.07), 0.9], [partials(sr, 190, 0.3, [[1, 1, 0.05], [1.5, 0.5, 0.04]]), 0.6]),
    hat: (sr) => mix([noise(sr, 0.1, 0.7, 0.018), 1], [partials(sr, 1800, 0.1, [[1, 1, 0.012]]), 0.3]),
};
// the copper trumpets: brass that gets duller and wobblier as the copper weathers
const trumpet = (bright: number, wobble: number): Gen => (sr, f) => additive(sr, f, 0.55, false,
    (hz, k, t) => Math.exp(-k / (2 + bright * Math.min(1, t / 0.06) * 6)) * k ** 0.9 * formant(hz, 1200, 1.6),
    t => Math.min(1, t / 0.035) * (t > 0.3 ? Math.max(0, 1 - (t - 0.3) / 0.25) : 1), wobble);
GENS.trumpet = trumpet(1, 0.003); GENS.trumpet_exposed = trumpet(0.75, 0.006); GENS.trumpet_weathered = trumpet(0.55, 0.01); GENS.trumpet_oxidized = trumpet(0.35, 0.016);

/** The synthesised sample of instrument `inst` at its pitch-1 note, at about the same loudness for every instrument (the
 *  first quarter second's RMS), its peak at most 0.95. */
export function synthData(inst: number, sr: number) {
    const I = INSTRUMENTS[inst], data = fadeOut(GENS[I.id](sr, F_HARP * 2 ** I.octave), sr);
    let peak = 0, sum = 0;
    const early = Math.min(data.length, Math.round(sr * 0.25));
    for (let i = 0; i < data.length; i++) { peak = Math.max(peak, Math.abs(data[i])); if (i < early) sum += data[i] * data[i]; }
    const rms = Math.sqrt(sum / early), g = peak > 0 ? Math.min(0.95 / peak, rms > 0 ? 0.22 / rms : 1) : 1;
    for (let i = 0; i < data.length; i++) data[i] *= g;
    return data;
}
function synthBuffer(ctx: BaseAudioContext, inst: number) {
    const data = synthData(inst, ctx.sampleRate);
    const b = ctx.createBuffer(1, data.length, ctx.sampleRate);
    b.copyToChannel(data as Float32Array<ArrayBuffer>, 0);
    return b;
}

// ---- the game's own sounds, from the visitor's game folder ----

const DB = 'seedcraft-noteblock', STORE = 'sounds';
function idb(): Promise<IDBDatabase> {
    return new Promise((res, rej) => { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore(STORE); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}
async function idbDo<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await idb();
    return new Promise((res, rej) => { const t = db.transaction(STORE, mode), r = fn(t.objectStore(STORE)); t.oncomplete = () => { db.close(); res(r.result); }; t.onerror = () => { db.close(); rej(t.error); }; });
}

/** From the files of a picked folder (an `assets` folder or the whole game folder): each instrument's .ogg, as bytes. */
export async function soundsFromFolder(files: FileList | File[]): Promise<Map<string, ArrayBuffer>> {
    const list = [...files], rel = (f: File) => (f.webkitRelativePath || f.name).replace(/\\/g, '/');
    const objects = new Map<string, File>(), indexes: File[] = [];
    for (const f of list) {
        const p = rel(f);
        const m = /(?:^|\/)objects\/[0-9a-f]{2}\/([0-9a-f]{40})$/.exec(p);
        if (m) objects.set(m[1], f);
        else if (/(?:^|\/)indexes\/[^/]+\.json$/.test(p)) indexes.push(f);
    }
    if (!indexes.length || !objects.size) throw new Error('That folder has no asset index: pick the "assets" folder inside your game folder (it holds "indexes" and "objects").');
    // newest index first (by name: 1.21 < 5 < 29 < 34 as numbers where they are numbers)
    indexes.sort((a, b) => (parseFloat(b.name) || 0) - (parseFloat(a.name) || 0) || b.lastModified - a.lastModified);
    for (const idx of indexes) {
        let objs: Record<string, {hash: string}>;
        try { objs = JSON.parse(await idx.text()).objects ?? {}; } catch { continue; }
        // sounds.json says which file each note block sound uses; fall back to the names this page knows
        const files = new Map<string, string>();
        const sj = objs['minecraft/sounds.json'] && objects.get(objs['minecraft/sounds.json'].hash);
        if (sj) try {
            const j = JSON.parse(await sj.text());
            for (const I of INSTRUMENTS) { const s = j[`block.note_block.${I.id}`]?.sounds?.[0]; const name = typeof s === 'string' ? s : s?.name; if (typeof name === 'string') files.set(I.id, name.replace(/^minecraft:/, '')); }
        } catch { /* use the defaults */ }
        const out = new Map<string, ArrayBuffer>();
        for (const I of INSTRUMENTS) {
            const name = files.get(I.id) ?? I.sound, o = objs[`minecraft/sounds/${name}.ogg`], f = o && objects.get(o.hash);
            if (f && f.size < 2e6) out.set(I.id, await f.arrayBuffer());
        }
        if (out.size) return out;
    }
    throw new Error('No note block sounds were found in that folder. Play the game once so it downloads them, then try again.');
}
export const saveSounds = (m: Map<string, ArrayBuffer>) => idbDo('readwrite', s => s.put([...m.entries()], 'game'));
export const forgetSounds = () => idbDo('readwrite', s => s.delete('game'));
export async function savedSounds(): Promise<Map<string, ArrayBuffer> | null> {
    try { const v = await idbDo<[string, ArrayBuffer][] | undefined>('readonly', s => s.get('game')); return v?.length ? new Map(v) : null; } catch { return null; }
}

// ---- the game's sounds, through /api/sound ----
let online: Promise<Map<string, ArrayBuffer>> | null = null;
/** Start fetching every instrument's sound from /api/sound (once); missing ones are left out. */
export function fetchOnlineSounds(): Promise<Map<string, ArrayBuffer>> {
    return online ??= Promise.all(INSTRUMENTS.map(async I => {
        try { const r = await fetch(`/api/sound/${I.sound}`); return r.ok && /ogg/.test(r.headers.get('content-type') ?? '') ? [I.id, await r.arrayBuffer()] as const : null; }
        catch { return null; }
    })).then(l => new Map(l.filter(x => x !== null) as [string, ArrayBuffer][]));
}

// ---- the player ----

export interface Engine {
    ctx: AudioContext;
    /** Where the sounds come from: 'game' (the visitor's folder), 'online' (/api/sound) or 'synth', with how many instruments. */
    source(): {kind: 'synth' | 'game' | 'online'; count: number};
    /** Resolves once the online sounds are decoded (or failed): how many there are. */
    onlineReady: Promise<number>;
    useGameSounds(m: Map<string, ArrayBuffer> | null): Promise<number>;
    note(inst: number, clicks: number, vol?: number, when?: number): void;
    play(song: () => Song, from: number, loop: () => boolean, onEnd: () => void): void;
    stop(): void;
    playing(): boolean;
    /** Where the playhead is now (a fractional step), or -1. */
    position(): number;
}

export function createEngine(): Engine {
    const ctx = new AudioContext({latencyHint: 'interactive'});
    const out = ctx.createDynamicsCompressor();
    out.threshold.value = -10; out.ratio.value = 6; out.attack.value = 0.003; out.release.value = 0.15;
    const master = ctx.createGain(); master.gain.value = 0.8;
    master.connect(out); out.connect(ctx.destination);
    const synth: (AudioBuffer | null)[] = INSTRUMENTS.map(() => null), game: (AudioBuffer | null)[] = INSTRUMENTS.map(() => null);
    const remote: (AudioBuffer | null)[] = INSTRUMENTS.map(() => null);
    const buffer = (i: number) => game[i] ?? remote[i] ?? (synth[i] ??= synthBuffer(ctx, i));
    const onlineReady = fetchOnlineSounds().then(async m => {
        let n = 0;
        await Promise.all(INSTRUMENTS.map(async (I, i) => {
            const b = m.get(I.id); if (!b) return;
            try { remote[i] = await ctx.decodeAudioData(b.slice(0)); n++; } catch { /* can't decode Ogg here: keep the synthesised one */ }
        }));
        return n;
    });

    const note = (inst: number, clicks: number, vol = 1, when = 0) => {
        if (ctx.state === 'suspended') ctx.resume();
        const src = ctx.createBufferSource(), g = ctx.createGain();
        src.buffer = buffer(inst); src.playbackRate.value = pitchOf(clicks);
        g.gain.value = vol;
        src.connect(g); g.connect(master);
        src.start(Math.max(when, ctx.currentTime));
        src.onended = () => g.disconnect();
    };

    let timer = 0, queue: {step: number; time: number; dur: number}[] = [], nextStep = 0, nextTime = 0, isPlaying = false, last = {step: -1, time: 0, dur: 1};
    let getSong: () => Song, getLoop: () => boolean, ended: () => void;
    const tick = () => {
        const song = getSong(), ahead = ctx.currentTime + 0.12;
        while (nextTime < ahead) {
            if (nextStep >= song.length) {
                if (getLoop()) nextStep = 0;
                else { const endAt = nextTime; isPlaying = false; clearInterval(timer); setTimeout(() => { if (!isPlaying) { last = {step: -1, time: 0, dur: 1}; queue = []; ended(); } }, Math.max(0, (endAt - ctx.currentTime) * 1000)); return; }
            }
            const dur = stepSeconds(song);
            for (const l of song.layers) {
                if (l.mute || !l.vol) continue;
                for (let k = 0; k < 25; k++) if (l.notes.has(nextStep * 32 + k)) note(l.inst, k, l.vol / 100 * 0.7, nextTime);
            }
            queue.push({step: nextStep, time: nextTime, dur});
            nextStep++; nextTime += dur;
        }
    };
    return {
        ctx,
        source: () => {
            const g = game.filter(Boolean).length, r = remote.filter(Boolean).length;
            return g ? {kind: 'game', count: g} : r ? {kind: 'online', count: r} : {kind: 'synth', count: 0};
        },
        onlineReady,
        async useGameSounds(m) {
            game.fill(null);
            if (!m) return 0;
            let n = 0;
            await Promise.all(INSTRUMENTS.map(async (I, i) => {
                const b = m.get(I.id); if (!b) return;
                try { game[i] = await ctx.decodeAudioData(b.slice(0)); n++; } catch { /* this browser can't decode it: keep the synthesised one */ }
            }));
            return n;
        },
        note,
        play(song, from, loop, onEnd) {
            this.stop();
            if (ctx.state === 'suspended') ctx.resume();
            getSong = song; getLoop = loop; ended = onEnd;
            nextStep = Math.max(0, Math.min(from, song().length - 1)); nextTime = ctx.currentTime + 0.05; queue = []; isPlaying = true;
            tick(); timer = window.setInterval(tick, 25);
        },
        stop() { isPlaying = false; clearInterval(timer); queue = []; last = {step: -1, time: 0, dur: 1}; },
        playing: () => isPlaying,
        position() {
            const now = ctx.currentTime;
            while (queue.length && queue[0].time <= now) last = queue.shift()!;
            if (last.step < 0) return -1;
            return last.step + Math.min(1, (now - last.time) / last.dur);
        },
    };
}

