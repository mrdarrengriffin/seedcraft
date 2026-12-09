// remote-blocks.js — a live server's own chunks (GitHub issue #8), through Seedcraft's relay (worker/relay.ts) and the
// Seedcraft Paper plugin (plugin/paper/). Used by the Server map (server-map.js).
//
// The page and the server's plugin both connect out to the relay at this site's own /api/relay/<link id>/ (a same-origin
// WebSocket, so cross-origin isolation is untouched); the relay passes messages between them. The page signs in with the
// link's key once, over the connection; the key is never put in a URL or sent anywhere else.
//
// It is "Show my world's blocks" (save-blocks.js) with the server in place of a save's region files. Requests (each with a
// number r, answered with the same r):
//   {t: 'region', dim, rx, rz}  which chunks of a region exist: becomes a region header (sector 2, one sector each)
//   {t: 'chunk', dim, x, z}     one finished chunk, as a binary message (u32 r, then zlib NBT shaped like a saved chunk: the
//                               same bytes a region file holds for it, so the workers' 'saved' job (world.js) decodes it
//                               unchanged), or {r, missing: true}; {r, busy: true} means ask again later
//   {t: 'sums', dim, c, top}    map summaries of up to SUM_BATCH chunks (each column's top block, height, biome and water
//                               depth, ~0.5 KB a chunk): asked for first, so the 2D map paints at once (a worker colours
//                               them, world.js 'summary'), then the full chunks fill in
//   {t: 'info'}                 version, height range, dimensions, the seed if the server shares it
// and live messages for every page: {ev: 'players'}, {ev: 'swing'}, {ev: 'blocks'}. If the server doesn't share its seed,
// main.js generates nothing (setNoGenerator): the map is blank and 3D empty wherever the server has no chunks.
import {SaveBlocks, NONE} from './save-blocks.js';

const MAX_BYTES = 6000, REGION_TTL = 60000, MAX_REGIONS = 144, TIMEOUT = 20000;
const BATCH = 16, BATCHES = 8, PREFETCH = 1024;   // chunks a request (the plugin's most), requests in flight at once, chunks in view asked for ahead
const SUM_BATCH = 32, SUM_BATCHES = 6, SUM_PREFETCH = 6144, MAX_SUMS = 20000;   // the same for map summaries (the plugin's most), and how many are kept

// ---- this browser's copy of the server's chunks (IndexedDB seedcraft-server-map): key "<link id>:<dim>:<x>,<z>" → {ver, body}.
// A chunk kept here is asked for with its version, and the plugin answers "unchanged" (no bytes) if it still is: panning back
// or reloading the page costs a few bytes a chunk. Writes are gathered and made once a second.
let dbp = null;
const db = () => dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open('seedcraft-server-map', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('chunks');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
}).catch(() => null);
const gets = new Map();   // key → [resolve, …]: looked up together, in one transaction
let getTimer = 0;
function cacheGet(key) {
    return new Promise(res => {
        const l = gets.get(key); if (l) l.push(res); else gets.set(key, [res]);
        getTimer ||= setTimeout(async () => {
            getTimer = 0;
            const list = [...gets]; gets.clear();
            const d = await db();
            let st = null; try { st = d?.transaction('chunks').objectStore('chunks'); } catch { /* closed */ }
            for (const [k, rs] of list) {
                if (!st) { rs.forEach(r => r(null)); continue; }
                const q = st.get(k);
                q.onsuccess = () => rs.forEach(r => r(q.result ?? null)); q.onerror = () => rs.forEach(r => r(null));
            }
        }, 0);
    });
}
const puts = new Map();
let putTimer = 0;
function cachePut(key, value) {
    puts.set(key, value);
    putTimer ||= setTimeout(async () => {
        putTimer = 0;
        const d = await db(), list = [...puts]; puts.clear();
        if (!d) return;
        try { const st = d.transaction('chunks', 'readwrite').objectStore('chunks'); for (const [k, v] of list) st.put(v, k); } catch { /* full or closed: not kept */ }
    }, 1000);
}

/** The connection to the relay: signs in, keeps itself open (reconnecting after a drop, 2 s doubling to 30 s), and matches
 *  answers to requests. onState(state) hears 'connecting' | 'waiting' (no server) | 'verify' (showing this.code) | 'notnow'
 *  (this.why) | 'online' | 'revoked' | 'expired' | 'refused' (this.why).
 *
 *  It signs in with the link's key if it has one, else with the key a server gave this browser when a player verified it
 *  (kept in localStorage per link, as a per-visitor convenience), else asks to verify; the server's plugin decides which it
 *  takes (its access setting). A kept key that's turned away is forgotten, and it asks to verify instead. */
export class RelayConn {
    constructor(id, key = null) {
        this.id = id; this.key = key; this.seq = 0; this.pending = new Map(); this.state = 'connecting'; this.wait = 2000;
        this.onState = null; this.onEvent = null; this.closed = false; this.code = null; this.who = null; this.why = '';
        this.bytesIn = 0; this.msgsIn = 0;   // (traffic, for measuring: globalThis.__serverMap.remote.conn)
        this.open();
    }
    url() { return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/relay/${encodeURIComponent(this.id)}/view`; }
    set(state, always = false) { if (this.state !== state || always) { this.state = state; this.onState?.(state); } }
    get tokenKey() { return 'seedcraft-server-token:' + this.id; }
    get token() { try { return localStorage.getItem(this.tokenKey); } catch { return null; } }
    set token(t) { try { if (t) localStorage.setItem(this.tokenKey, t); else localStorage.removeItem(this.tokenKey); } catch { /* storage off */ } }
    open() {
        if (this.closed) return;
        let ws;
        try { ws = this.ws = new WebSocket(this.url()); } catch { return this.retry(); }
        ws.binaryType = 'arraybuffer';
        ws.onopen = () => {
            const k = this.key ?? this.token;
            this.usedToken = !this.key && !!k;
            ws.send(JSON.stringify(k ? {t: 'view', k} : {t: 'view', verify: true}));
            clearInterval(this.ping); this.ping = setInterval(() => ws.readyState === 1 && ws.send('ping'), 30000);
        };
        ws.onmessage = e => this.message(e.data);
        ws.onclose = e => {
            if (this.ws !== ws) return;
            clearInterval(this.ping); this.ws = null;
            this.fail('offline');
            this.why = e.reason ?? ''; this.code = null;
            // a key this browser kept from a sign-in, turned away (revoked, expired, not accepted): forgotten, and signed in afresh
            if (this.usedToken && (e.code === 4001 || e.code === 4003 || e.code === 4010)) { this.token = null; this.who = null; this.wait = 500; this.set('connecting'); this.retry(); }
            else if (e.code === 4001 || e.code === 4010) { this.closed = true; this.set(e.code === 4001 ? 'revoked' : 'expired'); }
            else if (e.code === 4003) { this.closed = true; this.set('refused'); }
            else if (e.code === 4013) { this.wait = 15000; this.set('notnow', true); this.retry(); }   // (not allowed just now: asked again)
            else { this.set(e.code === 4004 ? 'waiting' : 'connecting'); this.retry(); }
        };
    }
    retry() {
        if (this.closed) return;
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.open(), this.wait);
        this.wait = Math.min(30000, this.wait * 2);
    }
    close() { this.closed = true; clearTimeout(this.timer); clearInterval(this.ping); this.fail('closed'); try { this.ws?.close(1000); } catch { /* closed */ } this.ws = null; }
    fail(why) { for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error(why)); } this.pending.clear(); }
    message(data) {
        this.msgsIn++;
        if (typeof data !== 'string') {   // a chunk: u32 r, then its bytes
            this.bytesIn += data.byteLength;
            if (data.byteLength < 4) return;
            const r = new DataView(data).getUint32(0), p = this.pending.get(r);
            if (p) { this.pending.delete(r); clearTimeout(p.timer); p.resolve(new Uint8Array(data, 4)); }
            return;
        }
        this.bytesIn += data.length;
        if (data === 'pong') return;
        let j; try { j = JSON.parse(data); } catch { return; }
        if (j.t === 'relay') {
            if (j.token) this.token = j.token;   // (a player verified this browser: its key to come back with)
            if (j.who) this.who = j.who;
            if (j.host) { this.wait = 2000; this.code = null; this.set('online', !!(j.token || j.who)); } else { this.fail('offline'); this.set('waiting'); }
            return;
        }
        if (j.t === 'code') { this.code = {code: j.code, until: performance.now() + (j.ttl ?? 120) * 1000}; this.set('verify', true); return; }
        if (j.ev) { this.onEvent?.(j); return; }
        const p = this.pending.get(j.r);
        if (p) { this.pending.delete(j.r); clearTimeout(p.timer); p.resolve(j); }
    }
    /** Ask the server something: the answer (JSON, or a chunk's bytes), or an Error if it's offline or too slow. */
    request(q) {
        const ws = this.ws;
        if (!ws || ws.readyState !== 1 || this.state !== 'online') return Promise.reject(new Error('offline'));
        const r = this.seq = (this.seq + 1) >>> 0 || 1;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => { this.pending.delete(r); reject(new Error('timeout')); }, TIMEOUT);
            this.pending.set(r, {resolve, reject, timer});
            ws.send(JSON.stringify({...q, r}));
        });
    }
}

export class RemoteBlocks extends SaveBlocks {
    constructor(conn, info) {
        super([], '');
        this.conn = conn; this.info = info; this.players = [];
        this.onPlayers = null; this.onRefresh = null;   // (players), (dim, cx, cz): set by the page
        for (const d of info.dimensions ?? []) this.dims.set(d, {regions: new Map(), external: new Map(), bytes: new Map(), result: new Map(), shown: new Set(), canvases: new Map()});
        conn.onEvent = j => this.event(j);
    }
    get live() { return this.conn.state === 'online'; }
    has(dim) { return this.dims.has(dim); }
    region(D, dim, rx, rz) {
        const k = rx + ',' + rz;
        let r = D.regions.get(k);
        if (r && (r.head || r.failed) && performance.now() - r.at > (r.failed ? 3000 : REGION_TTL)) { D.regions.delete(k); r = null; }   // (new chunks, or it failed: asked again)
        if (!r) D.regions.set(k, r = {file: {dim, rx, rz}, at: performance.now()});
        return r;
    }
    head(reg) {
        if (reg.head || reg.failed) return;
        const {dim, rx, rz} = reg.file;
        reg.p ??= this.conn.request({t: 'region', dim, rx, rz})
            .then(j => { if (j.busy || !Array.isArray(j.chunks)) throw new Error('busy'); const h = new Uint8Array(4096); for (const i of j.chunks) { h[i * 4 + 2] = 2; h[i * 4 + 3] = 1; } reg.head = h; if (reg.added) { this.added(dim, reg.added); reg.added = null; } })
            .catch(e => { reg.failed = true; this.error = e?.message ?? String(e); })
            .finally(() => { reg.at = performance.now(); reg.p = null; this.changed(); });
    }
    /** Ask for chunks, [[cx, cz, version or -1], …] (at most BATCH): one request, one binary answer with them all. Resolves
     *  with [{cx, cz, ver, len, body}] (len 0: never generated, -1: unchanged since that version, -2: couldn't be read just now). */
    fetchChunks(dim, list) {
        return this.conn.request({t: 'chunks', dim, c: list.flat()}).then(a => {
            if (!(a instanceof Uint8Array)) throw new Error(a.busy ? 'busy' : 'error');
            const dv = new DataView(a.buffer, a.byteOffset, a.byteLength), out = [];
            for (let o = 0; o + 16 <= a.length;) {
                const cx = dv.getInt32(o), cz = dv.getInt32(o + 4), ver = dv.getInt32(o + 8), len = dv.getInt32(o + 12); o += 16;
                out.push({cx, cz, ver, len, body: len > 0 ? a.slice(o, o + len) : null});
                if (len > 0) o += len;
            }
            return out;
        });
    }
    /** One chunk, fetched now (a changed chunk): {comp, body, ver}, or throws 'missing' or 'busy'. */
    fetchChunk(dim, cx, cz) {
        return this.fetchChunks(dim, [[cx, cz, -1]]).then(([c]) => {
            if (!c?.body) throw new Error(c && c.len === 0 ? 'missing' : 'busy');
            this.keep(dim, cx, cz, c.ver, c.body);
            return {comp: 2, body: c.body, ver: c.ver};
        });
    }

    // ---- loading: nearest the view first, many chunks a request --------------------------------------------------------------
    // main.js asks (state) for every chunk it wants, every frame. A chunk not here is wanted: first looked for in this
    // browser's cache (kept chunks with the server's version of them), then asked for in batches of BATCH, nearest the view's
    // centre first, a few batches at a time. A chunk not asked for again within a second (the view moved on) is dropped.
    load(D, reg, cx, cz, k) {
        if (D.bytes.has(k) || (D.loading ??= new Set()).has(k)) return;
        const dim = reg.file.dim, w = (this.wanted ??= new Map()), wk = dim + ':' + k, now = performance.now();
        const e = w.get(wk);
        if (e) { e.at = now; return; }
        const want = {dim, cx, cz, k, at: now, ver: -1, body: null, ready: false};
        w.set(wk, want);
        cacheGet(this.cacheKey(dim, cx, cz)).then(c => { if (c) { want.ver = c.ver; want.body = c.body; } }).finally(() => { want.ready = true; this.pumpSoon(); });
    }
    /** A chunk's map summary is wanted (one not painted yet): a copy kept in this browser is painted at once and asked for
     *  with its version ("unchanged?"), else asked for; summaries go ahead of full chunks. */
    loadSum(D, dim, cx, cz, k) {
        if (D.sums?.has(k) || D.painted?.has(k) || (D.sumLoading ??= new Set()).has(k)) return;
        const w = (this.sumWanted ??= new Map()), wk = dim + ':' + k, now = performance.now();
        const e = w.get(wk);
        if (e) { e.at = now; return; }
        const want = {dim, cx, cz, k, at: now, ver: -1, ready: false, sum: true};
        w.set(wk, want);
        cacheGet('s:' + this.cacheKey(dim, cx, cz) + this.topKey(dim)).then(c => {
            if (c) { want.ver = c.ver; this.sum(D, k, c.body); this.changed(); }
        }).finally(() => { want.ready = true; this.pumpSoon(); });
    }
    sum(D, k, body) { (D.sums ??= new Map()).set(k, body); if (D.sums.size > MAX_SUMS) D.sums.delete(D.sums.keys().next().value); }
    /** Where the map of a dimension starts from: the nether's cut (main.js), else the top of the world. */
    top(dim) { return dim === 'nether' ? this.netherCut?.() ?? null : null; }
    topKey(dim) { const t = this.top(dim); return t === null ? '' : '@' + t; }
    cacheKey(dim, cx, cz) { return this.conn.id + ':' + dim + ':' + cx + ',' + cz; }
    keep(dim, cx, cz, ver, body) { cachePut(this.cacheKey(dim, cx, cz), {ver, body}); }
    pumpSoon() { this.pumpTimer ||= setTimeout(() => { this.pumpTimer = 0; this.pump(); }, 8); }   // (a moment, so requests fill up)
    pump() {
        if (!this.live) return;
        const now = performance.now();
        if (now < (this.backoff ?? 0)) { setTimeout(() => this.pumpSoon(), this.backoff - now); return; }
        const [x, z] = this.centre?.() ?? [0, 0], near = (a, b) => Math.hypot(a.cx * 16 + 8 - x, a.cz * 16 + 8 - z) - Math.hypot(b.cx * 16 + 8 - x, b.cz * 16 + 8 - z);
        // the map's summaries first
        const sw = this.sumWanted, sready = [];
        if (sw?.size) for (const [wk, e] of sw) {
            if (!e.sent && now - e.at > 1000) { sw.delete(wk); continue; }
            if (e.ready && !e.sent) sready.push(e);
        }
        sready.sort(near);
        while (sready.length && (this.sumBatches ?? 0) < SUM_BATCHES) {
            const dim = sready[0].dim, batch = [];
            for (let i = 0; i < sready.length && batch.length < SUM_BATCH;) { if (sready[i].dim === dim) batch.push(...sready.splice(i, 1)); else i++; }
            this.sendSums(dim, batch);
        }
        // then the full chunks, once the view's summaries are asked for and in (the plugin reads both from the same chunk, and
        // a summary needs a tenth of the bytes: the whole map first, then the detail)
        if (sready.length || this.sumBatches) return;
        const w = this.wanted; if (!w?.size) return;
        const ready = [];
        for (const [wk, e] of w) {
            if (!e.sent && now - e.at > 1000) { w.delete(wk); continue; }   // (off the view now)
            if (e.ready && !e.sent) ready.push(e);
        }
        ready.sort(near);
        while (ready.length && (this.batches ?? 0) < BATCHES) {
            const dim = ready[0].dim, batch = [];
            for (let i = 0; i < ready.length && batch.length < BATCH;) { if (ready[i].dim === dim) batch.push(...ready.splice(i, 1)); else i++; }
            this.send(dim, batch);
        }
    }
    send(dim, batch) {
        const D = this.dims.get(dim);
        this.batches = (this.batches ?? 0) + 1;
        for (const e of batch) { e.sent = true; D.loading.add(e.k); }
        this.fetchChunks(dim, batch.map(e => [e.cx, e.cz, e.body ? e.ver : -1])).then(list => {
            const byKey = new Map(batch.map(e => [e.k, e]));
            for (const c of list) {
                const k = c.cx + ',' + c.cz, e = byKey.get(k);
                if (c.len > 0) { D.bytes.set(k, {comp: 2, body: c.body, ver: c.ver}); this.keep(dim, c.cx, c.cz, c.ver, c.body); }
                else if (c.len === -1 && e?.body) D.bytes.set(k, {comp: 2, body: e.body, ver: e.ver});   // (unchanged: the kept copy)
                else if (c.len === 0) D.result.set(k, false);   // (never generated; -2: couldn't be read just now, asked again)
                if (D.bytes.size > MAX_BYTES) D.bytes.delete(D.bytes.keys().next().value);
            }
            for (const e of batch) this.wanted.delete(e.dim + ':' + e.k);
        }).catch(err => {
            for (const e of batch) e.sent = false;   // (asked again)
            this.backoff = performance.now() + (err?.message === 'busy' ? 300 : 2000);
        }).finally(() => {
            for (const e of batch) D.loading.delete(e.k);
            this.batches--; this.changed(); this.pumpSoon();
        });
    }
    sendSums(dim, batch) {
        const D = this.dims.get(dim), top = this.top(dim), tk = this.topKey(dim);
        this.sumBatches = (this.sumBatches ?? 0) + 1;
        for (const e of batch) { e.sent = true; D.sumLoading.add(e.k); }
        this.conn.request({t: 'sums', dim, c: batch.flatMap(e => [e.cx, e.cz, e.ver]), ...(top === null ? {} : {top})}).then(a => {
            if (!(a instanceof Uint8Array)) throw new Error(a.busy ? 'busy' : 'error');
            const dv = new DataView(a.buffer, a.byteOffset, a.byteLength);
            for (let o = 0; o + 16 <= a.length;) {
                const cx = dv.getInt32(o), cz = dv.getInt32(o + 4), ver = dv.getInt32(o + 8), len = dv.getInt32(o + 12), k = cx + ',' + cz; o += 16;
                if (len > 0) { const body = a.slice(o, o + len); o += len; this.sum(D, k, body); D.sumPainted?.delete(k); cachePut('s:' + this.cacheKey(dim, cx, cz) + tk, {ver, body}); }
                else if (!len) D.result.set(k, false);   // (never generated; -2: couldn't be read just now, asked again)
            }
            for (const e of batch) this.sumWanted.delete(e.dim + ':' + e.k);
        }).catch(err => {
            for (const e of batch) e.sent = false;
            this.backoff = performance.now() + (err?.message === 'busy' ? 300 : 2000);
        }).finally(() => {
            for (const e of batch) D.sumLoading.delete(e.k);
            this.sumBatches--; this.changed(); this.pumpSoon();
        });
    }
    /** Chunks in a block rectangle whose summary is here but not painted yet (main.js colours them in a worker), nearest
     *  first: [[cx, cz, distance], …]. */
    summaries(dim, x0, z0, x1, z1, max = 256) {
        const D = this.dims.get(dim); if (!D?.sums) return [];
        const out = [], mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
        for (const k of D.sums.keys()) {
            if (D.sumPainted?.has(k) || D.painted?.has(k) || performance.now() - (D.summing?.get(k) ?? -1e9) < 10000) continue;   // (being coloured)
            const [cx, cz] = k.split(',').map(Number);
            if (cx * 16 + 16 < x0 || cx * 16 > x1 || cz * 16 + 16 < z0 || cz * 16 > z1) continue;
            out.push([cx, cz, Math.hypot(cx * 16 + 8 - mx, cz * 16 + 8 - mz)]);
        }
        out.sort((a, b) => a[2] - b[2]);
        return out.slice(0, max);
    }
    /** Summaries sent to a worker to be coloured (on) or back (off): not handed out again meanwhile (for 10 s at most). */
    summing(dim, items, on) {
        const D = this.dims.get(dim); if (!D) return;
        const S = D.summing ??= new Map(), now = performance.now();
        for (const {cx, cz} of items) { if (on) S.set(cx + ',' + cz, now); else S.delete(cx + ',' + cz); }
    }
    /** A summary's bytes, for the worker that colours it ('summary' job), and where it starts (the nether's cut). */
    sumPayload(dim, cx, cz) { const b = this.dims.get(dim)?.sums?.get(cx + ',' + cz); return b ? {body: b, top: this.top(dim)} : null; }
    /** A worker coloured a summary: painted on the map unless the full chunk already is. */
    sumResult(dim, cx, cz, rgba) {
        const D = this.dims.get(dim); if (!D) return;
        const k = cx + ',' + cz;
        (D.sumPainted ??= new Set()).add(k);
        if (rgba && !D.painted?.has(k)) { this.paint(D, cx, cz, rgba); D.painted.delete(k); }   // (painted, but the full chunk still to come)
        this.changed();
    }
    /** The nether's cut moved (main.js setNetherCut): its map is drawn again from the new height (summaries for it are asked for
     *  again; the full chunks are here already and are only coloured again). */
    recut(dim) {
        const D = this.dims.get(dim); if (!D) return;
        D.sums?.clear(); D.sumPainted?.clear(); D.painted?.clear(); D.summing?.clear(); D.canvases.clear();
        for (const [k, v] of D.result) if (v) D.result.delete(k);   // (decoded again, with the new cut, when the map wants them)
        D.shown.clear();
        this.changed();
    }
    shown(dim) { const D = this.dims.get(dim); if (!D) return 0; let n = D.shown.size; for (const k of D.sumPainted ?? []) if (!D.shown.has(k)) n++; return n; }
    state(dim, cx, cz) {
        const D = this.dims.get(dim); if (!D) return NONE;
        this.region(D, dim, cx >> 5, cz >> 5);
        return super.state(dim, cx, cz);
    }
    mapWants(dim, x0, z0, x1, z1, max) {
        const D = this.dims.get(dim); if (!D) return [];
        const r0 = Math.floor(x0 / 512), r1 = Math.floor(x1 / 512), s0 = Math.floor(z0 / 512), s1 = Math.floor(z1 / 512);
        if ((r1 - r0 + 1) * (s1 - s0 + 1) <= MAX_REGIONS) for (let rz = s0; rz <= s1; rz++) for (let rx = r0; rx <= r1; rx++) this.region(D, dim, rx, rz);
        const all = super.mapWants(dim, x0, z0, x1, z1, SUM_PREFETCH), out = all.slice(0, PREFETCH);
        // the network runs ahead of the decoding: every chunk in view is asked for now, not only those main.js decodes this
        // frame: the map summaries of the nearest SUM_PREFETCH first, so the whole map paints before the full chunks are in,
        // then the nearest PREFETCH chunks
        for (const [cx, cz] of all) { const k = cx + ',' + cz; if (!D.sumPainted?.has(k)) this.loadSum(D, dim, cx, cz, k); }
        for (const [cx, cz] of out) { const k = cx + ',' + cz; if (!D.bytes.has(k)) this.load(D, D.regions.get((cx >> 5) + ',' + (cz >> 5)), cx, cz, k); }
        return out.slice(0, max);
    }
    /** A chunk changed on the server: its new bytes, then it's decoded again for the map (painted over in place) and meshed
     *  again in 3D (onRefresh; the old mesh stays until then). One fetch per chunk at a time, at most every 100 ms: changes
     *  that come in meanwhile wait for the next. */
    refresh(dim, cx, cz) {
        const D = this.dims.get(dim); if (!D) return;
        const k = cx + ',' + cz;
        if (!D.result.get(k) && !D.bytes.has(k)) return;   // (not shown: it's read when the view gets there)
        const busy = D.refreshing ??= new Map();
        if (busy.has(k)) { busy.set(k, true); return; }   // (true: changed again meanwhile)
        busy.set(k, false);
        const t0 = performance.now();
        this.fetchChunk(dim, cx, cz).then(p => {
            D.bytes.set(k, p); D.painted?.delete(k); D.sums?.delete(k); D.sumPainted?.delete(k);
            if (!D.result.get(k)) D.result.delete(k);
            this.onRefresh?.(dim, cx, cz); this.changed();
        }).catch(e => { if (e?.message === 'busy' || e?.message === 'timeout') busy.set(k, true); }).finally(() => setTimeout(() => {
            const again = busy.get(k); busy.delete(k);
            if (again) this.refresh(dim, cx, cz);
        }, Math.max(0, (busy.get(k) ? 500 : 100) - (performance.now() - t0))));
    }
    /** Chunks the server has just generated (a player exploring past the edge), [x, z, x, z, …]: put in their region's header
     *  (or kept for it if it's being asked for now), and no longer "never finished", so the view fetches those it shows. */
    added(dim, list) {
        const D = this.dims.get(dim); if (!D) return;
        for (let i = 0; i + 1 < list.length; i += 2) {
            const cx = list[i], cz = list[i + 1], k = cx + ',' + cz;
            if (D.result.get(k) === false) D.result.delete(k);
            const reg = D.regions.get((cx >> 5) + ',' + (cz >> 5));
            if (reg?.head) { const n = ((cx & 31) + (cz & 31) * 32) * 4; reg.head[n + 2] = 2; reg.head[n + 3] = 1; }
            else if (reg?.p) (reg.added ??= []).push(cx, cz);
        }
        this.changed();
    }
    stop() { this.conn.close(); }
    event(j) {
        if (j.ev === 'players') { this.players = j.players ?? []; this.onPlayers?.(this.players, j.t, j.gt); }
        else if (j.ev === 'swing') this.onSwing?.(j.names ?? [], j.t);
        else if (j.ev === 'chunks') this.added(j.dim, j.c ?? []);
        else if (j.ev === 'blocks') {
            const seen = new Set(), add = (dim, cx, cz) => { const k = dim + ',' + cx + ',' + cz; if (!seen.has(k)) { seen.add(k); this.refresh(dim, cx, cz); } };
            for (const b of j.changes ?? []) {
                const cx = Math.floor(b.x / 16), cz = Math.floor(b.z / 16), lx = b.x & 15, lz = b.z & 15;
                add(b.dim, cx, cz);
                // (on a chunk's edge: the neighbour's faces and light there change too)
                if (lx === 0) add(b.dim, cx - 1, cz); else if (lx === 15) add(b.dim, cx + 1, cz);
                if (lz === 0) add(b.dim, cx, cz - 1); else if (lz === 15) add(b.dim, cx, cz + 1);
            }
        }
    }
}

/** Open a link (conn: a RelayConn): once the server is there, its info, then its blocks on (main.js setSaveBlocks). onState hears the
 *  connection's state as it changes (see RelayConn), before and after. Rejects only if the link is revoked or refused. */
export function openRemote(app, conn, onState) {
    let blocks = null;
    return new Promise((resolve, reject) => {
        const start = async () => {
            if (blocks) return;
            let info;
            try { info = await conn.request({t: 'info'}); } catch { return; }   // (it went again: the next 'online' tries again)
            if (blocks || !info?.dimensions) return;
            const b = blocks = new RemoteBlocks(conn, info);
            // the seed only if the server shares it; else nothing is generated (and no seed is used or shown: main.js noGen)
            const shared = !!(info.seedShared && info.seed);
            if (shared) app.setSeed(info.seed);
            else try {   // (a seed another server shared, left in the address: not this one's)
                const q = new URLSearchParams(location.hash.slice(1));
                if (q.has('seed')) { q.delete('seed'); history.replaceState(null, '', q.size ? '#' + q : location.pathname); }
            } catch { /* sandbox */ }
            app.setNoGenerator(!shared);
            document.body.classList.toggle('seed-shared', shared);
            b.seed = app.seed;
            b.onRefresh = (dim, cx, cz) => { if (dim === app.dimension) app.refreshSaved(cx, cz); };
            b.netherCut = () => app.netherCut;   // (the nether's map starts below its roof, at the cut, as the Explorer's)
            b.centre = () => { const f = app.fly, c = globalThis.__demo?.cam; return f ? [f.x, f.z] : c ? [c.x, c.z] : [0, 0]; };   // (nearest first)
            // while the game's block data is still loading (main.js asks for nothing until then), the chunks around the view are
            // fetched already, so they're here when it can draw them
            const early = setInterval(() => {
                if (globalThis.__demo?.assets || conn.closed || app.saveBlocks !== b) { clearInterval(early); return; }
                const [x, z] = b.centre(), R = Math.min(1500, globalThis.__demo?.cam?.dist ?? 600);
                b.mapWants(app.dimension, x - R, z - R, x + R, z + R, 0);
            }, 200);
            app.setSaveBlocks(b);
            resolve(b);
        };
        conn.onState = s => {
            onState?.(s, blocks);
            if (s === 'online') { start(); blocks?.pumpSoon(); if (blocks) { for (const D of blocks.dims.values()) for (const r of D.regions.values()) if (r.failed) r.at = 0; blocks.changed(); } }
            if ((s === 'revoked' || s === 'expired' || s === 'refused') && !blocks) reject(new Error(s));
        };
        onState?.(conn.state, null);
    });
}
