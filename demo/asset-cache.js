// asset-cache.js — the compiled block assets (assets.js compileAssets: the block-state registry, quads, texture arrays; ~22 MB)
// kept in IndexedDB, so a repeat visit skips compiling them (1.5-3 s of main-thread work, more on a busy or slow machine, that
// every 3D chunk waits for). One entry, replaced when the key changes. The key covers the game data, the compiler's own
// source code (assets.js and what it imports) and the options it was called with, so a changed compiler or other game
// data never reads an old entry. These are the visitor's own game files, compiled in their browser and kept there, like the
// game data itself (voxel-demo-gamefiles); nothing leaves the browser.
import {fingerprint} from './chunk-cache.js';

const DB = 'seedcraft-compiled-assets', STORE = 'c', SLOT = 'assets';
let dbp = null;
const db = () => dbp ??= new Promise(res => {
    try {
        const q = indexedDB.open(DB, 1);
        q.onupgradeneeded = () => q.result.createObjectStore(STORE);
        q.onsuccess = () => res(q.result); q.onerror = q.onblocked = () => res(null);
    } catch { res(null); }
});

/** A fingerprint of a module's source and everything it imports (fetched, normally from the HTTP or service-worker cache). */
export async function sourceFingerprint(entry) {
    const seen = new Map(), IMPORT = /\b(?:import|export)\s*(?:[\w*{}\s,$]+\s*from\s*)?\(?\s*['"](\.{1,2}\/[^'"]+\.js)['"]/g;
    // breadth first, a round of fetches at a time: a module never waits on its imports, so import cycles can't deadlock it
    for (let round = [entry]; round.length;) {
        round.forEach(url => seen.set(url, fetch(url).then(r => r.ok ? r.text() : '#' + r.status)));
        const texts = await Promise.all(round.map(url => seen.get(url)));
        const next = new Set();
        texts.forEach((text, i) => {
            if (text.startsWith('#')) return;
            const code = text.split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
            for (const m of code.matchAll(IMPORT)) { const u = new URL(m[1], round[i]).href; if (!seen.has(u)) next.add(u); }
        });
        round = [...next];
    }
    const enc = new TextEncoder();
    let h = 0x811c9dc5;
    for (const url of [...seen.keys()].sort()) { h = fingerprint(enc.encode(url.replace(/^.*\/demo\//, '')), 1, h); h = fingerprint(enc.encode(await seen.get(url)), 1, h); }
    return `s${seen.size}.${h.toString(36)}`;
}

/** The saved compiled assets for `key`, or null. */
export async function loadCompiled(key) {
    const d = await db(); if (!d) return null;
    try {
        const v = await new Promise(res => { const q = d.transaction(STORE).objectStore(STORE).get(SLOT); q.onsuccess = () => res(q.result ?? null); q.onerror = () => res(null); });
        return v && v.key === key && v.compiled?.payload && v.compiled?.gpu ? v.compiled : null;
    } catch { return null; }
}
/** Keep `compiled` under `key` (replacing whatever was there). Best effort: full or blocked storage just means compiling again. */
export async function saveCompiled(key, compiled) {
    const d = await db(); if (!d) return;
    try { d.transaction(STORE, 'readwrite').objectStore(STORE).put({key, compiled: {payload: compiled.payload, gpu: compiled.gpu, stats: compiled.stats}}, SLOT); } catch { /* quota or clone error: fine */ }
}
