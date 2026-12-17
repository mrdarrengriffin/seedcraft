// xray-map.js — x-ray on the 2D map (#134): a height slice of the world seen from above.
//
// With x-ray on, the map (zoomed in far enough) shows each chunk cut at a height range the visitor picks: ores at diamond
// level, the shape of caves, the layout of an ancient city. It needs the final chunks (features and structures in), so the
// workers make them ('slice' jobs, world.js sliceChunk) and send back 16 x 16 colours per chunk; nothing else is kept. Those
// are painted into one canvas per region (32 x 32 chunks) and drawn point-sampled over the map like its own tiles: crisp at
// every zoom, never smoothed or averaged.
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

export class XrayMap {
    constructor() {
        this.key = ''; this.regions = new Map(); this.stale = new Map(); this.version = 0;
    }
    /** The slice being shown (x-ray mode + heights + seed + dimension…): a new one starts again; the old one stays drawn
     *  underneath until its chunks are made again (stale), so a change of height never blanks the map. */
    setKey(key) {
        if (key === this.key) return false;
        this.key = key;
        if (this.regions.size) { this.stale = this.regions; this.regions = new Map(); }
        this.version++;
        return true;
    }
    /** Forget everything (x-ray off, another world). */
    clear() { this.key = ''; this.regions.clear(); this.stale.clear(); this.version++; }
    has(cx, cz) { return !!this.regions.get((cx >> 5) + ',' + (cz >> 5))?.done.has((cx & 31) | (cz & 31) << 5); }
    get chunks() { let n = 0; for (const r of this.regions.values()) n += r.done.size; return n; }
    /** A worker's answer: the chunk's 16 x 16 RGBA, if it belongs to the slice still shown. */
    put(key, cx, cz, rgba) {
        if (key !== this.key || !rgba) return;
        const rk = (cx >> 5) + ',' + (cz >> 5);
        let r = this.regions.get(rk);
        if (!r) {
            const c = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(REGION_PX, REGION_PX) : Object.assign(document.createElement('canvas'), {width: REGION_PX, height: REGION_PX});
            this.regions.set(rk, r = {c, g: c.getContext('2d'), done: new Set(), rx: cx >> 5, rz: cz >> 5});
        }
        r.g.putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer ?? rgba), 16, 16), (cx & 31) * 16, (cz & 31) * 16);
        r.done.add((cx & 31) | (cz & 31) << 5);
        this.version++;
    }
    /** The chunks in a circle of R blocks round (x, z) not made yet and not being made (pending: their keys), nearest first,
     *  at most max; out.total: the chunks in the circle, out.missing: those not made yet. */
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
    /** Regions far from (x, z) let go (each canvas is 1 MB): at most keep of them, the farthest first. */
    trim(x, z, keep = 40) {
        for (const m of [this.regions, this.stale]) {
            if (m.size <= keep) continue;
            const far = [...m].sort((a, b) => dist(b[1], x, z) - dist(a[1], x, z));
            for (const [k] of far.slice(0, m.size - keep)) m.delete(k);
        }
    }
    /** Draw over the map: ctx in blocks relative to (ox, oz) (main.js drawMap, smoothing off). The old slice first, then the
     *  new one over it; once nothing of the new one is missing in view (done), the old one goes. */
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
