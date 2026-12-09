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
//   {t: 'info'}                 version, height range, dimensions, the seed if the server shares it
// and live messages for every page: {ev: 'players'}, {ev: 'swing'}, {ev: 'blocks'}. If the server doesn't share its seed,
// main.js generates nothing (setNoGenerator): the map is blank and 3D empty wherever the server has no chunks.
import {SaveBlocks, NONE} from './save-blocks.js';

const MAX_READS = 16, MAX_BYTES = 3000, REGION_TTL = 60000, MAX_REGIONS = 144, TIMEOUT = 20000;

/** The connection to the relay: signs in, keeps itself open (reconnecting after a drop, 2 s doubling to 30 s), and matches
 *  answers to requests. onState(state) hears 'connecting' | 'waiting' (no server) | 'online' | 'revoked' | 'refused'. */
export class RelayConn {
    constructor(id, key) {
        this.id = id; this.key = key; this.seq = 0; this.pending = new Map(); this.state = 'connecting'; this.wait = 2000;
        this.onState = null; this.onEvent = null; this.closed = false;
        this.bytesIn = 0; this.msgsIn = 0;   // (traffic, for measuring: globalThis.__serverMap.remote.conn)
        this.open();
    }
    url() { return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/relay/${encodeURIComponent(this.id)}/view`; }
    set(state) { if (this.state !== state) { this.state = state; this.onState?.(state); } }
    open() {
        if (this.closed) return;
        let ws;
        try { ws = this.ws = new WebSocket(this.url()); } catch { return this.retry(); }
        ws.binaryType = 'arraybuffer';
        ws.onopen = () => { ws.send(JSON.stringify({t: 'view', k: this.key})); clearInterval(this.ping); this.ping = setInterval(() => ws.readyState === 1 && ws.send('ping'), 30000); };
        ws.onmessage = e => this.message(e.data);
        ws.onclose = e => {
            if (this.ws !== ws) return;
            clearInterval(this.ping); this.ws = null;
            this.fail('offline');
            if (e.code === 4001) { this.closed = true; this.set('revoked'); }
            else if (e.code === 4003) { this.closed = true; this.set('refused'); }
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
            if (j.host) { this.wait = 2000; this.set('online'); } else { this.fail('offline'); this.set('waiting'); }
            return;
        }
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
    fetchChunk(dim, cx, cz) {
        return this.conn.request({t: 'chunk', dim, x: cx, z: cz}).then(a => {
            if (a instanceof Uint8Array) return {comp: 2, body: a};
            throw new Error(a.missing ? 'missing' : 'busy');
        });
    }
    load(D, reg, cx, cz, k) {
        if (D.bytes.has(k) || (D.loading ??= new Set()).has(k) || this.reads >= MAX_READS || performance.now() < (this.backoff ?? 0)) return;
        D.loading.add(k); this.reads++;
        this.fetchChunk(reg.file.dim, cx, cz)
            .then(p => { D.bytes.set(k, p); if (D.bytes.size > MAX_BYTES) D.bytes.delete(D.bytes.keys().next().value); })
            .catch(e => { if (e?.message === 'missing') D.result.set(k, false); else this.backoff = performance.now() + (e?.message === 'busy' ? 500 : 2000); })   // (missing: never finished; else asked again)
            .finally(() => { D.loading.delete(k); this.reads--; this.changed(); });
    }
    state(dim, cx, cz) {
        const D = this.dims.get(dim); if (!D) return NONE;
        this.region(D, dim, cx >> 5, cz >> 5);
        return super.state(dim, cx, cz);
    }
    mapWants(dim, x0, z0, x1, z1, max) {
        const D = this.dims.get(dim); if (!D) return [];
        const r0 = Math.floor(x0 / 512), r1 = Math.floor(x1 / 512), s0 = Math.floor(z0 / 512), s1 = Math.floor(z1 / 512);
        if ((r1 - r0 + 1) * (s1 - s0 + 1) <= MAX_REGIONS) for (let rz = s0; rz <= s1; rz++) for (let rx = r0; rx <= r1; rx++) this.region(D, dim, rx, rz);
        return super.mapWants(dim, x0, z0, x1, z1, max);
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
            D.bytes.set(k, p); D.painted?.delete(k);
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
        if (j.ev === 'players') { this.players = j.players ?? []; this.onPlayers?.(this.players, j.t); }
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
            if (info.seedShared && info.seed) { app.setSeed(info.seed); app.setNoGenerator(false); }
            b.seed = app.seed;
            b.onRefresh = (dim, cx, cz) => { if (dim === app.dimension) app.refreshSaved(cx, cz); };
            app.setSaveBlocks(b);
            resolve(b);
        };
        conn.onState = s => {
            onState?.(s, blocks);
            if (s === 'online') { start(); if (blocks) { for (const D of blocks.dims.values()) for (const r of D.regions.values()) if (r.failed) r.at = 0; blocks.changed(); } }
            if ((s === 'revoked' || s === 'refused') && !blocks) reject(new Error(s));
        };
        onState?.(conn.state, null);
    });
}
