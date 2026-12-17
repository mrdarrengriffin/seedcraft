// xray-map.js — x-ray on the 2D map (#134): a height slice of the world seen from above.
//
// With x-ray on, the map (zoomed in far enough) shows each chunk cut at a height range the visitor picks: ores at diamond
// level, the shape of caves, the layout of an ancient city. The workers send each chunk's columns once per x-ray mode, as runs
// of cells top down ('slice' jobs, world.js sliceColumns: a few KB a chunk); this page cuts any slice from them itself
// (renderSlice), so dragging the height slider re-colours the map at once, without new jobs. The colours are painted into one
// canvas per region (32 x 32 chunks), nearest the middle first within a time budget per frame, and drawn point-sampled like
// the map's own tiles: crisp at every zoom, never smoothed or averaged.
//
// The link keeps the slice: &xrayy=<y0>..<y1> (or one Y), beside &xray= and &xrayblocks=. Never on a live server's world: the
// page's x-ray lock (world.js xrayAllowedOn / lockXray) covers this too (main.js offers no slice, and the workers refuse
// 'slice' jobs once locked).

const REGION = 32, REGION_PX = 512;
export const SLICE_MAX_DEPTH = 64;
/** Each dimension's heights a slice can take, and the one a first x-ray opens on. */
export const SLICE_RANGE = {overworld: [-64, 319], nether: [0, 127], end: [0, 255]};
export const SLICE_DEFAULT = {overworld: [-63, -56], nether: [8, 22], end: [40, 60]};
/** Levels worth a shortcut, per dimension: [label, y0, y1]. */
export const SLICE_LEVELS = {
    overworld: [['Diamonds', -63, -56], ['Ancient cities', -52, -45], ['Lapis', -4, 3], ['Iron and copper', 9, 16]],
    nether: [['Ancient debris', 8, 22], ['Lava sea', 24, 31]],
    end: [],
};
/** "&xrayy=" → [y0, y1] (y0 ≤ y1, inside the dimension, at most SLICE_MAX_DEPTH deep), or the dimension's default. */
export function parseSlice(v, dim = 'overworld') {
    const [lo, hi] = SLICE_RANGE[dim] ?? SLICE_RANGE.overworld;
    const m = /^\s*(-?\d+)\s*(?:(?:\.\.|,|to)\s*(-?\d+)\s*)?$/.exec(String(v ?? '').replace(/[−–]/g, '-'));
    if (!m) return [...(SLICE_DEFAULT[dim] ?? SLICE_DEFAULT.overworld)];
    let a = Number(m[1]), b = m[2] === undefined ? a : Number(m[2]);
    if (a > b) [a, b] = [b, a];
    b = Math.max(lo, Math.min(hi, b)); a = Math.max(lo, Math.min(b, a));
    a = Math.max(a, b - SLICE_MAX_DEPTH + 1);
    return [a, b];
}
export const sliceLink = ([y0, y1]) => y0 === y1 ? String(y0) : `${y0}..${y1}`;
const minus = n => String(n).replace('-', '−');
/** "Y −63 to −56" (or "Y −59"). */
export const sliceLabel = ([y0, y1]) => y0 === y1 ? `Y ${minus(y0)}` : `Y ${minus(y0)} to ${minus(y1)}`;

// what a column shows where the mode shows nothing: the rock it leaves out, dim; cave air near black; the open sky (over the
// ground) a dark blue; and a chunk not cut yet, a plain dark grey (main.js: never the biome map under the slice)
export const SLICE_DIM = 0.42, SLICE_CAVE = [10, 11, 15], SLICE_SKY = [17, 22, 31], SLICE_WAIT = [28, 30, 34];
/** One chunk's slice y0..y1 from its columns (world.js sliceColumns), into out: RGBA, pixel (x, z) of the chunk at
 *  o0 + z * stride + x (16 x 16 by default). caves: caves mode (cave air shows its floor). Every column, top down:
 *   ores / custom  the first block the mode shows, bright (a little darker the deeper it is); else the first block it leaves
 *                  out, dim (rock grey, water blue), or near black where the slice meets cave air first
 *   caves          cave air (air or water under the top full block of its column, as in 3D) as the floor under it, bright:
 *                  the shape of the caves; structures and the blocks the mode shows as usual; rock dim */
export function renderSlice(d, y0, y1, caves, out = new Uint8ClampedArray(1024), o0 = 0, stride = 16) {
    const {pal, top, off, runs, pb, base} = d, span = Math.max(1, y1 - y0), div = 2 ** pb, mask = div - 1;
    const RY = j => Math.floor(runs[j] / div) + base, RP = j => runs[j] & mask;   // a run's top y and palette entry
    const shade = y => Math.max(0.55, 1 - 0.4 * (y1 - y) / span);
    for (let i = 0; i < 256; i++) {
        const r0 = off[i], r1 = off[i + 1], t = top[i];
        let ri = r0;
        while (ri + 1 < r1 && RY(ri + 1) >= y1) ri++;   // the run holding y1 (or the first, with y1 over it)
        let y = y1, c = -1, k = 1, back = -1;   // c: a palette entry, -2 a cave with no floor; back: -1 none, 0 cave air, else an entry
        while (y >= y0 && ri < r1) {
            const above = y > RY(ri), p = above ? 0 : RP(ri);
            const lo = Math.max(y0, above ? RY(ri) + 1 : ri + 1 < r1 ? RY(ri + 1) + 1 : -32768);
            const kind = pal[p * 4 + 3];
            if (kind === 1) { c = p; k = shade(y); break; }   // a block the mode shows
            if (kind === 2) { if (back < 0) back = p; }   // one it leaves out: the backdrop, if nothing is shown
            else {   // open: the sky over the ground, cave air under it
                const cy = Math.min(y, t - 1);
                if (cy >= lo) {
                    if (!caves) { if (back < 0) back = 0; }
                    else if (kind === 3) { c = p; k = shade(cy); break; }   // a flooded cave: its water
                    else {   // the cave's floor (below the slice too)
                        let f = -2, fy = -32768;
                        for (let j = above ? ri : ri + 1; j < r1; j++) { const q = RP(j), kq = pal[q * 4 + 3]; if (kq === 1 || kq === 2) { f = q; fy = RY(j); break; } }
                        c = f; k = shade(Math.max(fy, y0 - 6)); break;
                    }
                }
            }
            y = lo - 1;
            if (!above) ri++;
        }
        const o = (o0 + (i >> 4) * stride + (i & 15)) * 4;
        let r, g, b;
        if (c >= 0) { r = pal[c * 4] * k; g = pal[c * 4 + 1] * k; b = pal[c * 4 + 2] * k; }
        else if (c === -2) [r, g, b] = SLICE_CAVE;
        else if (back > 0) { r = pal[back * 4] * SLICE_DIM; g = pal[back * 4 + 1] * SLICE_DIM; b = pal[back * 4 + 2] * SLICE_DIM; }
        else if (back === 0) [r, g, b] = SLICE_CAVE;
        else [r, g, b] = SLICE_SKY;
        out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = 255;
    }
    return out;
}
const colBytes = d => d.pal.byteLength + d.top.byteLength + d.off.byteLength + d.runs.byteLength + 200;

export class XrayMap {
    /** maxBytes: the chunks' columns kept (least recently cut out first); a chunk let go is asked for again when needed. */
    constructor({maxBytes = 64 << 20} = {}) {
        this.key = ''; this.caves = false; this.slice = [0, 0]; this.gen = 0; this.maxBytes = maxBytes;
        this.cols = new Map(); this.bytes = 0;   // 'cx,cz' → the chunk's columns for this.key
        this.regions = new Map(); this.stale = new Map(); this.queue = null; this.qi = 0; this.version = 0;
    }
    /** The x-ray mode (and world) the columns are for: another one starts again; what was drawn stays underneath until the new
     *  columns cover it (stale), so switching never blanks the map. */
    setKey(key, caves = false) {
        if (key === this.key) return false;
        this.key = key; this.caves = caves; this.cols.clear(); this.bytes = 0; this.queue = null;
        if (this.regions.size) { this.stale = this.regions; this.regions = new Map(); }
        this.version++;
        return true;
    }
    /** The slice's heights: every chunk is cut again from its columns (render), nearest the middle first. */
    setSlice(y0, y1) {
        if (y0 === this.slice[0] && y1 === this.slice[1]) return false;
        this.slice = [y0, y1]; this.gen++; this.queue = null; this.version++;
        return true;
    }
    clear() { this.key = ''; this.cols.clear(); this.bytes = 0; this.regions.clear(); this.stale.clear(); this.queue = null; this.version++; }
    has(cx, cz) { return this.cols.has(cx + ',' + cz); }
    get chunks() { return this.cols.size; }
    /** A worker's answer: the chunk's columns, if they're for the mode still shown. Cut at once. */
    put(key, cx, cz, d) {
        if (key !== this.key || !d) return;
        const k = cx + ',' + cz, old = this.cols.get(k);
        if (old) { this.bytes -= colBytes(old); this.cols.delete(k); }
        this.cols.set(k, d); this.bytes += colBytes(d);
        this.cut(cx, cz, d);
    }
    /** Over the budget: the columns of chunks farther than R blocks from (x, z) let go, the farthest first (their pixels stay
     *  until a new height; then they're asked for again if in view). The ones within R always stay. */
    trimCols(x, z, R) {
        if (this.bytes <= this.maxBytes) return;
        const far = [];
        for (const [k, d] of this.cols) {
            const i = k.indexOf(','), dd = Math.hypot(+k.slice(0, i) * 16 + 8 - x, +k.slice(i + 1) * 16 + 8 - z);
            if (dd > R + 24) far.push([k, d, dd]);
        }
        far.sort((a, b) => b[2] - a[2]);
        for (const [k, d] of far) { if (this.bytes <= this.maxBytes * 0.8) break; this.cols.delete(k); this.bytes -= colBytes(d); }
    }
    region(rx, rz) {
        const rk = rx + ',' + rz;
        let r = this.regions.get(rk);
        if (!r) {
            const c = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(REGION_PX, REGION_PX) : Object.assign(document.createElement('canvas'), {width: REGION_PX, height: REGION_PX});
            const g = c.getContext('2d'), img = new ImageData(REGION_PX, REGION_PX);   // (clear until cut: the placeholder or the old mode under it)
            this.regions.set(rk, r = {c, g, img, rx, rz, at: new Int32Array(REGION * REGION).fill(-1), dirty: true});
        }
        return r;
    }
    cut(cx, cz, d) {
        const r = this.region(cx >> 5, cz >> 5), lx = cx & 31, lz = cz & 31;
        renderSlice(d, this.slice[0], this.slice[1], this.caves, r.img.data, lz * 16 * REGION_PX + lx * 16, REGION_PX);
        r.at[lx | lz << 5] = this.gen; r.dirty = true; this.version++;
    }
    /** Cut chunks again for the current heights, nearest (x, z) first, for up to ms milliseconds; then the canvases. Returns how
     *  many still wait. */
    render(x, z, ms = 6) {
        const t0 = performance.now();
        if (!this.queue) {
            const q = [];
            for (const k of this.cols.keys()) {
                const i = k.indexOf(','), cx = +k.slice(0, i), cz = +k.slice(i + 1), r = this.regions.get((cx >> 5) + ',' + (cz >> 5));
                if (r?.at[(cx & 31) | (cz & 31) << 5] === this.gen) continue;
                q.push([cx, cz, (cx * 16 + 8 - x) ** 2 + (cz * 16 + 8 - z) ** 2]);
            }
            q.sort((a, b) => a[2] - b[2]);
            this.queue = q; this.qi = 0;
        }
        const q = this.queue;
        while (this.qi < q.length && performance.now() - t0 < ms) {
            const [cx, cz] = q[this.qi++], d = this.cols.get(cx + ',' + cz);
            if (!d) continue;
            const r = this.regions.get((cx >> 5) + ',' + (cz >> 5));
            if (r?.at[(cx & 31) | (cz & 31) << 5] !== this.gen) this.cut(cx, cz, d);
        }
        for (const r of this.regions.values()) if (r.dirty) { r.g.putImageData(r.img, 0, 0); r.dirty = false; }
        return q.length - this.qi;
    }
    /** The chunks in a circle of R blocks round (x, z) without columns and not being made (pending: their keys), nearest first,
     *  at most max; out.total: the chunks in the circle, out.missing: those without columns yet. */
    wants(x, z, R, max, pending = null) {
        let total = 0, missing = 0;
        const out = [], c0x = Math.floor((x - R) / 16), c1x = Math.floor((x + R) / 16), c0z = Math.floor((z - R) / 16), c1z = Math.floor((z + R) / 16);
        for (let cz = c0z; cz <= c1z; cz++) for (let cx = c0x; cx <= c1x; cx++) {
            const d = Math.hypot(cx * 16 + 8 - x, cz * 16 + 8 - z);
            if (d > R + 12) continue;
            total++;
            if (this.has(cx, cz)) continue;
            missing++;
            if (!pending?.has(this.key + '|' + cx + ',' + cz)) out.push([cx, cz, d]);
        }
        out.sort((a, b) => a[2] - b[2]);
        const list = out.length > max ? out.slice(0, max) : out;
        return Object.assign(list, {total, missing});
    }
    /** Regions far from (x, z) let go (each canvas is 2 MB with its pixels): at most keep of them, the farthest first. */
    trim(x, z, keep = 40) {
        for (const m of [this.regions, this.stale]) {
            if (m.size <= keep) continue;
            const far = [...m].sort((a, b) => dist(b[1], x, z) - dist(a[1], x, z));
            for (const [k] of far.slice(0, m.size - keep)) m.delete(k);
        }
    }
    /** Draw over the map: ctx in blocks relative to (ox, oz) (main.js drawMap, smoothing off). The old mode's regions first,
     *  then this one's over them; once nothing of this one is missing in view (done), the old ones go. */
    draw(ctx, ox, oz, x0, z0, x1, z1, done = false) {
        if (done) this.stale.clear();
        for (const m of [this.stale, this.regions]) for (const r of m.values()) {
            const bx = r.rx * REGION_PX, bz = r.rz * REGION_PX;
            if (bx > x1 || bx + REGION_PX < x0 || bz > z1 || bz + REGION_PX < z0) continue;
            ctx.drawImage(r.c, bx - ox, bz - oz, REGION_PX, REGION_PX);
        }
    }
}
const dist = (r, x, z) => Math.hypot((r.rx + 0.5) * REGION * 16 - x, (r.rz + 0.5) * REGION * 16 - z);
