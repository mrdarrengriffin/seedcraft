// save-blocks.js — "Show my world's blocks" (GitHub issue #3, step 2): the chunks of a save the visitor opened (save-open.js),
// read lazily from its region files and shown in place of the generated ones, in 3D and on the 2D map.
//
// Only the File handles (or the zip's entries) are kept. A region file's 8 KB header is read the first time the view needs one
// of its chunks, then each chunk's own bytes when the view needs that chunk; nothing is uploaded, nothing is stored (not in
// IndexedDB, not in the chunk cache): it all goes with the tab. The workers decode the chunks (world.js 'saved' jobs:
// schematic.js chunkNBT / chunkSections) and say whether each is finished (Status full); only those replace the generated
// ones. Missing chunks and ones the game hadn't finished stay generated from the seed.
//
// main.js asks state(dim, cx, cz) for each chunk the view wants:
//   NONE   nothing saved there (or not finished, or unreadable): the generated chunk
//   WAIT   its region's header or its bytes are being read: not generated yet, not shown yet
//   SAVED  its bytes are here (payload()): a 'saved' job adopts it in a worker, which reports its edges like a final chunk
import {regionIndex, chunkPayload} from './schematic.js';

export const NONE = 0, WAIT = 1, SAVED = 2;
const MAX_BYTES = 3000;     // chunks' stored bytes kept (~5-20 KB each): enough for a 3D view's radius and its ring
const MAX_WHOLE = 6;        // zipped region files kept unpacked (they can't be read in part)
const MAX_READS = 48;       // chunk reads at once
const REGION_PX = 512;

export class SaveBlocks {
    /** regions: save.js filesFromList(...).regions / filesFromZip(...).regions; root: the world's folder (save.js readSave().root). */
    constructor(regions, root = '') {
        this.dims = new Map();
        for (const r of regions ?? []) {
            if (r.root !== root) continue;   // (a server's folder can hold more than one world)
            let D = this.dims.get(r.dim);
            if (!D) this.dims.set(r.dim, D = {regions: new Map(), external: new Map(), bytes: new Map(), result: new Map(), shown: new Set(), canvases: new Map()});
            (r.kind === 'r' ? D.regions : D.external).set(r.x + ',' + r.z, {file: r});
        }
        this.reads = 0; this.whole = new Map(); this.onChange = null; this.version = 0;
        this.seed = null;   // the seed it belongs to (save-open.js): main.js shows it only over that seed's world
    }
    NONE = NONE; WAIT = WAIT; SAVED = SAVED;   // (main.js reads them here: it doesn't import this module)
    /** Whether the chunk was decoded and is finished: it is drawn from the save. */
    full(dim, cx, cz) { return this.dims.get(dim)?.result.get(cx + ',' + cz) === true; }
    /** Whether the save has region files for a dimension ('overworld' | 'nether' | 'end'). */
    has(dim) { return (this.dims.get(dim)?.regions.size ?? 0) > 0; }
    get regionCount() { let n = 0; for (const D of this.dims.values()) n += D.regions.size; return n; }
    /** How many of the save's chunks are drawn from it in a dimension (finished ones the view has reached). */
    shown(dim) { return this.dims.get(dim)?.shown.size ?? 0; }
    changed() { this.version++; this.onChange?.(); }

    // ---- reading ----------------------------------------------------------------------------------------------------------
    async bytesOf(file, a, b) {
        if (file.slice) return file.slice(a, b);
        let w = this.whole.get(file);
        if (!w) {
            w = file.whole(); this.whole.set(file, w);
            if (this.whole.size > MAX_WHOLE) this.whole.delete(this.whole.keys().next().value);
        }
        const all = await w;
        return all.subarray(a, Math.min(b, all.length));
    }
    head(reg) {
        if (reg.head || reg.failed) return;
        reg.p ??= this.bytesOf(reg.file, 0, 8192)
            .then(h => { if (h.length < 4096) throw new Error('short header'); reg.head = h.slice(0, 4096); })
            .catch(e => { reg.failed = true; console.warn('save: region file unreadable', reg.file.name, e?.message ?? e); })
            .finally(() => this.changed());
    }
    entry(reg, cx, cz) {
        const o = ((cx & 31) + (cz & 31) * 32) * 4, h = reg.head;
        return {sector: h[o] << 16 | h[o + 1] << 8 | h[o + 2], count: h[o + 3]};
    }
    load(D, reg, cx, cz, k) {
        if (D.bytes.has(k) || (D.loading ??= new Set()).has(k) || this.reads >= MAX_READS) return;
        const {sector, count} = this.entry(reg, cx, cz);
        D.loading.add(k); this.reads++;
        this.bytesOf(reg.file, sector * 4096, (sector + count) * 4096)
            .then(async b => {
                const p = chunkPayload(b);
                if (!p) throw new Error('empty');
                if (p.comp & 128) {   // stored on its own, in c.<x>.<z>.mcc next to the region file
                    const ext = D.external.get(cx + ',' + cz);
                    if (!ext) throw new Error('its .mcc file is missing');
                    return {comp: p.comp & 127, body: await this.bytesOf(ext.file, 0, ext.file.size)};
                }
                return {comp: p.comp, body: p.body.slice()};
            })
            .then(p => { D.bytes.set(k, p); if (D.bytes.size > MAX_BYTES) D.bytes.delete(D.bytes.keys().next().value); })
            .catch(e => { D.result.set(k, false); console.warn('save: chunk unreadable', cx, cz, e?.message ?? e); })
            .finally(() => { D.loading.delete(k); this.reads--; this.changed(); });
    }

    // ---- what main.js asks --------------------------------------------------------------------------------------------------
    /** NONE | WAIT | SAVED for a chunk (see the top of this file). Starts the reads it needs. */
    state(dim, cx, cz) {
        const D = this.dims.get(dim); if (!D) return NONE;
        const k = cx + ',' + cz, res = D.result.get(k);
        if (res === false) return NONE;
        const reg = D.regions.get((cx >> 5) + ',' + (cz >> 5));
        if (!reg || reg.failed) return NONE;
        if (!reg.head) { this.head(reg); return reg.failed ? NONE : WAIT; }
        const {sector, count} = this.entry(reg, cx, cz);
        if (sector < 2 || !count) return NONE;
        if (D.bytes.has(k)) return SAVED;
        this.load(D, reg, cx, cz, k);
        return res === true ? SAVED : WAIT;   // (a chunk already shown: its bytes again only for the worker that lost it)
    }
    /** The chunk's stored bytes, {comp, body}, if they're here (for the worker that adopts or meshes it). */
    payload(dim, cx, cz) {
        const D = this.dims.get(dim), k = cx + ',' + cz, p = D?.bytes.get(k);
        if (p) { D.bytes.delete(k); D.bytes.set(k, p); }   // most recently used last
        return p ?? null;
    }
    /** A worker decoded the chunk: full (shown from the save) or not (generated). rgba: its 16 x 16 top blocks for the map. */
    result(dim, cx, cz, full, rgba = null) {
        const D = this.dims.get(dim); if (!D) return;
        const k = cx + ',' + cz;
        D.result.set(k, !!full);
        if (full) { D.shown.add(k); if (rgba) this.paint(D, cx, cz, rgba); }
        this.changed();
    }
    painted(dim, cx, cz) { return !!this.dims.get(dim)?.painted?.has(cx + ',' + cz); }

    // ---- the 2D map ---------------------------------------------------------------------------------------------------------
    paint(D, cx, cz, rgba) {
        const rk = (cx >> 5) + ',' + (cz >> 5);
        let c = D.canvases.get(rk);
        if (!c) {
            c = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(REGION_PX, REGION_PX) : Object.assign(document.createElement('canvas'), {width: REGION_PX, height: REGION_PX});
            D.canvases.set(rk, c);
        }
        c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(rgba), 16, 16), (cx & 31) * 16, (cz & 31) * 16);
        (D.painted ??= new Set()).add(cx + ',' + cz);
    }
    /** The saved chunks in a block rectangle the map still needs decoded, nearest the centre first (at most max). */
    mapWants(dim, x0, z0, x1, z1, max = 256) {
        const D = this.dims.get(dim); if (!D) return [];
        const out = [], mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
        for (const [rk, reg] of D.regions) {
            const [rx, rz] = rk.split(',').map(Number);
            if (rx * REGION_PX > x1 || (rx + 1) * REGION_PX < x0 || rz * REGION_PX > z1 || (rz + 1) * REGION_PX < z0 || reg.failed) continue;
            if (!reg.head) { this.head(reg); continue; }
            for (const c of regionIndex(reg.head, rx, rz)) {
                if (c.cx * 16 + 16 < x0 || c.cx * 16 > x1 || c.cz * 16 + 16 < z0 || c.cz * 16 > z1) continue;
                const k = c.cx + ',' + c.cz;
                if (D.result.has(k) && (!D.result.get(k) || D.painted?.has(k))) continue;
                out.push([c.cx, c.cz, Math.hypot(c.cx * 16 + 8 - mx, c.cz * 16 + 8 - mz)]);
            }
        }
        out.sort((a, b) => a[2] - b[2]);
        return out.slice(0, max);
    }
    /** Draw the decoded chunks over the map: ctx is in blocks, relative to (ox, oz) (main.js drawMap). Point-sampled (the
     *  caller turns smoothing off), like the map's own tiles. */
    drawMap(ctx, dim, ox, oz, x0, z0, x1, z1, pad = 0) {   // (pad: blocks of overlap, so no hairline shows between regions)
        const D = this.dims.get(dim); if (!D) return;
        for (const [rk, c] of D.canvases) {
            const [rx, rz] = rk.split(',').map(Number);
            if (rx * REGION_PX > x1 || (rx + 1) * REGION_PX < x0 || rz * REGION_PX > z1 || (rz + 1) * REGION_PX < z0) continue;
            ctx.drawImage(c, rx * REGION_PX - ox, rz * REGION_PX - oz, REGION_PX + pad, REGION_PX + pad);
        }
    }
}
