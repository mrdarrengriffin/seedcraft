// map-pixels.js — a 2D map tile's pixels from its biome ids and coarse height grid, and a saved tile's bytes back to them.
// No generator here (exact.js and the saved-tile worker, map-tile-worker.js, both use it). The palette comes from exact.js:
//   {colors: [[r, g, b]] per page biome id, icy: Uint8Array flags per id, waterCol: [ocean, deep, frozen, deep frozen], endVoid: [r, g, b]}

export const MAP_SEA = 63, MAP_MINY = -64;
/** 2D map: flat colours; water darker in three depth steps below the sea level (none in the Nether or End). */
export const mapShade = (h, sea = MAP_SEA) => h >= sea - 1 ? 1 : h >= sea - 15 ? 0.94 : h >= sea - 27 ? 0.86 : 0.78;

/** A 2D map tile's pixels (flat colours, hill shading; water in depth steps). Every zoom level stays crisp: each pixel shows
 *  its own biome, never a blend of its neighbours. water: a single-biome world, where the one biome's colour would hide the
 *  seas and lakes: ground below sea level is drawn in the ocean colours (deep past 20 blocks; frozen ones for icy biomes). */
export function mapPixelsWith(P, ids, Hc, HG, S, dim = 'overworld', sea = MAP_SEA, water = false) {
    const px = new Uint8ClampedArray(S * S * 4), C = P.colors, W = P.waterCol, icy = P.icy;
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
        const fx = Math.min(HG - 1.001, i / 8), fz = Math.min(HG - 1.001, j / 8), a = Math.floor(fx), b = Math.floor(fz), u = fx - a, w = fz - b;
        const h = (Hc[b * HG + a] * (1 - u) + Hc[b * HG + a + 1] * u) * (1 - w) + (Hc[(b + 1) * HG + a] * (1 - u) + Hc[(b + 1) * HG + a + 1] * u) * w;
        const c = dim === 'end' && h <= MAP_MINY + 1 ? P.endVoid : water && h < sea ? W[(sea - h > 20 ? 1 : 0) + (icy[ids[j * S + i]] ? 2 : 0)] : C[ids[j * S + i]];
        const s = mapShade(h, sea), o = (j * S + i) * 4;
        px[o] = c[0] * s; px[o + 1] = c[1] * s; px[o + 2] = c[2] * s; px[o + 3] = 255;
    }
    return px;
}
/** A saved map tile (biome ids, then the coarse height grid as f32) back to {px, ids, heights, hg}; null if it isn't one. */
export function decodeMapTileWith(P, b, S, dim = 'overworld', water = false) {
    const HG = S / 8 + 1;
    if (!b || b.length !== S * S + HG * HG * 4) return null;
    const ids = b.slice(0, S * S), heights = new Float32Array(b.slice(S * S).buffer);
    return {px: mapPixelsWith(P, ids, heights, HG, S, dim, dim === 'overworld' ? MAP_SEA : -1000, water), ids, heights, hg: HG, cached: true};
}
/** The bytes a map tile is saved as (ExactWorld.mapTile, the page's in-memory tier): biome ids, then the height grid. */
export function encodeMapTile(ids, heights) {
    const b = new Uint8Array(ids.length + heights.length * 4);
    b.set(ids); b.set(new Uint8Array(heights.buffer, heights.byteOffset, heights.length * 4), ids.length);
    return b;
}
