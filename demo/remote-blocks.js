// remote-blocks.js — a live server's own chunks (GitHub issue #8, local proof of concept), through the Seedcraft Paper plugin
// (plugin/paper/). Used by the Server map (server-map.js).
//
// It is "Show my world's blocks" (save-blocks.js) with the server in place of a save's region files:
//   GET /seedcraft/region?dim=&rx=&rz=  which chunks of a region exist: becomes a region header (sector 2, one sector each)
//   GET /seedcraft/chunk?dim=&x=&z=     one finished chunk as zlib NBT shaped like a saved chunk: the same bytes a region file
//                                        holds for it, so the workers' 'saved' job (world.js) decodes it unchanged
//   GET /seedcraft/events               a Server-Sent Events stream: 'players' (positions) and 'blocks' (changed blocks); read
//                                        with fetch, since EventSource can't send the key
// The key is kept in memory only and sent only to that server, in an Authorization header. If the server doesn't share its
// seed, main.js generates nothing (setNoGenerator): the map is blank and 3D empty wherever the server has no chunks.
import {SaveBlocks, NONE} from './save-blocks.js';

const MAX_READS = 16, MAX_BYTES = 3000, REGION_TTL = 60000, MAX_REGIONS = 144;

export class RemoteBlocks extends SaveBlocks {
    constructor(server, key, info) {
        super([], '');
        this.server = server.replace(/\/+$/, ''); this.key = key; this.info = info; this.players = [];
        this.onPlayers = null; this.onRefresh = null;   // (players), (dim, cx, cz): set by the page
        for (const d of info.dimensions ?? []) this.dims.set(d, {regions: new Map(), external: new Map(), bytes: new Map(), result: new Map(), shown: new Set(), canvases: new Map()});
    }
    get(path, init = {}) {
        return fetch(`${this.server}/seedcraft/${path}`, {headers: {Authorization: 'Bearer ' + this.key}, cache: 'no-store', credentials: 'omit', ...init});
    }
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
        reg.p ??= this.get(`region?dim=${dim}&rx=${rx}&rz=${rz}`)
            .then(r => r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status)))
            .then(j => { const h = new Uint8Array(4096); for (const i of j.chunks) { h[i * 4 + 2] = 2; h[i * 4 + 3] = 1; } reg.head = h; })
            .catch(e => { reg.failed = true; this.error = e?.message ?? String(e); })
            .finally(() => { reg.at = performance.now(); this.changed(); });
    }
    fetchChunk(dim, cx, cz) {
        return this.get(`chunk?dim=${dim}&x=${cx}&z=${cz}`)
            .then(async r => { if (!r.ok) throw new Error('HTTP ' + r.status); return {comp: 2, body: new Uint8Array(await r.arrayBuffer())}; });
    }
    load(D, reg, cx, cz, k) {
        if (D.bytes.has(k) || (D.loading ??= new Set()).has(k) || this.reads >= MAX_READS || performance.now() < (this.backoff ?? 0)) return;
        D.loading.add(k); this.reads++;
        this.fetchChunk(reg.file.dim, cx, cz)
            .then(p => { D.bytes.set(k, p); if (D.bytes.size > MAX_BYTES) D.bytes.delete(D.bytes.keys().next().value); })
            .catch(e => { if (e?.message === 'HTTP 404') D.result.set(k, false); else this.backoff = performance.now() + 2000; })   // (404: never finished; else asked again)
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
        }).catch(() => {}).finally(() => setTimeout(() => {
            const again = busy.get(k); busy.delete(k);
            if (again) this.refresh(dim, cx, cz);
        }, Math.max(0, 100 - (performance.now() - t0))));
    }

    // ---- the live stream ----------------------------------------------------------------------------------------------------
    /** Read /seedcraft/events until stop(); reconnects after a drop. Players come in about 5 times a second while they move. */
    listen() {
        if (this.ctl) return;
        const ctl = this.ctl = new AbortController();
        const run = async () => {
            while (!ctl.signal.aborted) {
                try {
                    const r = await this.get('events', {signal: ctl.signal});
                    if (r.status === 401) { this.error = 'HTTP 401'; this.changed(); return; }
                    if (!r.ok || !r.body) throw new Error('HTTP ' + r.status);
                    this.live = true; this.changed();
                    const rd = r.body.pipeThrough(new TextDecoderStream()).getReader();
                    let buf = '';
                    for (;;) {
                        const {value, done} = await rd.read();
                        if (done) break;
                        buf += value;
                        let i;
                        while ((i = buf.indexOf('\n\n')) >= 0) { this.event(buf.slice(0, i)); buf = buf.slice(i + 2); }
                    }
                } catch (e) { if (ctl.signal.aborted) return; }
                this.live = false; this.changed();
                await new Promise(r => setTimeout(r, 3000));
            }
        };
        run();
    }
    stop() { this.ctl?.abort(); this.ctl = null; }
    event(text) {
        let type = 'message', data = '';
        for (const line of text.split('\n')) {
            if (line.startsWith('event:')) type = line.slice(6).trim();
            else if (line.startsWith('data:')) data += line.slice(5).trim();
        }
        if (!data) return;
        let j; try { j = JSON.parse(data); } catch { return; }
        if (type === 'players') { this.players = j.players ?? []; this.onPlayers?.(this.players, j.t); }
        else if (type === 'swing') this.onSwing?.(j.names ?? [], j.t);
        else if (type === 'blocks') {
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

/** Connect: the server's info, then its blocks on (main.js setSaveBlocks) and its live stream. Throws with a message for the
 *  page if the server can't be reached or refuses the key. */
export async function openRemote(app, server, key) {
    let r;
    for (let tries = 0; ; tries++) {   // (busy: 429, asked again a few times)
        try { r = await fetch(server.replace(/\/+$/, '') + '/seedcraft/info', {headers: {Authorization: 'Bearer ' + key}, cache: 'no-store', credentials: 'omit'}); }
        catch (e) { throw new Error('Couldn\'t reach the server. Is it running, with the Seedcraft plugin, and is the address right?'); }
        if (r.status !== 429 || tries >= 5) break;
        await new Promise(res => setTimeout(res, 2000));
    }
    if (r.status === 401) throw new Error('The server refused this key: ask an operator for a new link (/seedcraft link).');
    if (!r.ok) throw new Error(`The server answered with an error (HTTP ${r.status}).`);
    const info = await r.json();
    const b = new RemoteBlocks(server, key, info);
    if (info.seedShared && info.seed) { app.setSeed(info.seed); app.setNoGenerator(false); }
    b.seed = app.seed;
    b.onRefresh = (dim, cx, cz) => { if (dim === app.dimension) app.refreshSaved(cx, cz); };
    app.setSaveBlocks(b);
    b.listen();
    return b;
}
