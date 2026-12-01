// chunk-cache.js — finished exact chunks persisted in IndexedDB (worker side), so a reload (or a chunk dropped from a worker's
// memory) never regenerates them: same view, same blocks, no generation work. Keys carry a generator/data fingerprint, the
// seed and the pipeline flags; values are deflate-raw compressed (CompressionStream). Everything degrades to "no cache"
// (private mode, blocked storage, no IndexedDB in Node).

const DB = 'exact-chunks', STORE = 'c', MAX_ENTRIES = 60000;
let dbp = null;
function db() {
    if (dbp) return dbp;
    dbp = new Promise(res => {
        try {
            if (typeof indexedDB === 'undefined' || typeof CompressionStream === 'undefined') return res(null);
            const r = indexedDB.open(DB, 1);
            r.onupgradeneeded = () => r.result.createObjectStore(STORE);
            r.onsuccess = () => {
                const d = r.result;
                // crude bound on disk use: start over when it grows past MAX_ENTRIES chunks (~5-10 KB each)
                try { const c = d.transaction(STORE).objectStore(STORE).count(); c.onsuccess = () => { if (c.result > MAX_ENTRIES) d.transaction(STORE, 'readwrite').objectStore(STORE).clear(); }; } catch { /* ignore */ }
                res(d);
            };
            r.onerror = r.onblocked = () => res(null);
        } catch { res(null); }
    });
    return dbp;
}
const pipe = (bytes, t) => new Response(new Blob([bytes]).stream().pipeThrough(t)).arrayBuffer().then(b => new Uint8Array(b));

/** Uint8Array or null */
export async function cacheGet(key) {
    const d = await db(); if (!d) return null;
    try {
        const v = await new Promise(res => { const q = d.transaction(STORE).objectStore(STORE).get(key); q.onsuccess = () => res(q.result ?? null); q.onerror = () => res(null); });
        return v ? await pipe(v, new DecompressionStream('deflate-raw')) : null;
    } catch { return null; }
}
/** Several entries in one transaction (much cheaper than one transaction each): Map key → compressed bytes. */
export async function cacheGetRaw(keys) {
    const d = await db(), out = new Map(); if (!d || !keys.length) return out;
    try {
        await new Promise(res => {
            const t = d.transaction(STORE), st = t.objectStore(STORE);
            for (const k of keys) { const q = st.get(k); q.onsuccess = () => { if (q.result) out.set(k, q.result); }; }
            t.oncomplete = t.onerror = t.onabort = () => res();
        });
    } catch { /* ignore */ }
    return out;
}
export const inflateEntry = v => pipe(v, new DecompressionStream('deflate-raw'));
// writes are compressed, queued and committed in one transaction every ~0.1 s (IndexedDB transactions per chunk stall workers)
const queue = [];
let flushTimer = null;
export async function cachePut(key, bytes) {
    const d = await db(); if (!d) return;
    try { queue.push([key, await pipe(bytes, new CompressionStream('deflate-raw'))]); } catch { return; }
    if (!flushTimer) flushTimer = setTimeout(() => {
        flushTimer = null;
        const batch = queue.splice(0);
        try { const st = d.transaction(STORE, 'readwrite').objectStore(STORE); for (const [k, v] of batch) st.put(v, k); } catch { /* full or blocked: fine */ }
    }, 100);
}
/** Every stored key starting with `prefix` (one request; lets callers skip lookups for chunks that aren't there). */
export async function cacheKeys(prefix) {
    const d = await db(); if (!d) return new Set();
    try {
        return await new Promise(res => {
            const q = d.transaction(STORE).objectStore(STORE).getAllKeys(IDBKeyRange.bound(prefix, prefix + '￿'));
            q.onsuccess = () => res(new Set(q.result)); q.onerror = () => res(new Set());
        });
    } catch { return new Set(); }
}
export async function cacheClear() { const d = await db(); if (d) try { d.transaction(STORE, 'readwrite').objectStore(STORE).clear(); } catch { /* ignore */ } }

/** 32-bit FNV-1a over a byte array (sampled every `stride` bytes) — the data fingerprint in cache keys */
export function fingerprint(bytes, stride = 1, h = 0x811c9dc5) {
    for (let i = 0; i < bytes.length; i += stride) h = Math.imul(h ^ bytes[i], 16777619);
    return h >>> 0;
}

// ---- serialised chunk: [u32 header length][header JSON {L, names, w, key}][u16 hm[256]][u8 colBiome[256]][indices: u8 or u16 × L*256]
export function encodeChunk(L, names, idx, hm, colBiome, key = null) {
    const head = new TextEncoder().encode(JSON.stringify({L, names, w: idx.BYTES_PER_ELEMENT, key}));   // key: the full cache key, checked on read
    const out = new Uint8Array(4 + head.length + 512 + 256 + idx.byteLength);
    new DataView(out.buffer).setUint32(0, head.length, true);
    out.set(head, 4);
    let p = 4 + head.length;
    const h16 = new Int16Array(256); for (let i = 0; i < 256; i++) h16[i] = hm[i];
    out.set(new Uint8Array(h16.buffer), p); p += 512;
    out.set(colBiome, p); p += 256;
    out.set(new Uint8Array(idx.buffer, idx.byteOffset, idx.byteLength), p);
    return out;
}
export function decodeChunk(bytes) {
    const n = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true);
    const {L, names, w, key = null} = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + n)));
    if (!(L > 0 && L <= 384) || (w !== 1 && w !== 2) || bytes.length < 4 + n + 768 + L * 256 * w) throw new Error('malformed chunk entry');
    let p = 4 + n;
    const hm = new Int16Array(bytes.slice(p, p + 512).buffer); p += 512;
    const colBiome = bytes.slice(p, p + 256); p += 256;
    const raw = bytes.slice(p, p + L * 256 * w);
    return {L, names, hm, colBiome, key, idx: w === 1 ? raw : new Uint16Array(raw.buffer)};
}
