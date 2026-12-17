// height-map.js — the 2D map's height layer (#139): a map tile's pixels redrawn to show how high the ground is, from the coarse
// height grid every map tile already carries (exact.js biomeTile: a 9 x 9 grid, every 8 px). No generation of its own.
//   shade:     the biome colours with hill shading (light from the north-west), the relief's shape;
//   contours:  the biome colours with contour lines (every `step` blocks, every 4th a stronger one);
//   elevation: colours by height alone (blue under the sea, green to brown to white up the hills), hill-shaded, in bands.
// Each pixel shows its own column, like the biome map: the height at its corner (the same bilinear reading of the grid as the
// map's depth steps and the readout), never a blend of neighbouring pixels. Only the light is smoothed: worked out at the grid's
// points (their neighbours' heights, across tile edges too) and spread between them, so the 8 px cells don't show as facets.

export const HEIGHT_MODES = ['shade', 'contours', 'elevation'];
const MINY = -64;

/** The contour step (blocks) at a map level: about every few pixels on steep ground, wider as the map zooms out. */
export const contourStep = bpp => bpp <= 4 ? 8 : bpp <= 16 ? 16 : bpp <= 64 ? 32 : 64;

// elevation colours: [height, r, g, b], linear between stops
const LAND = [[63, 64, 122, 66], [80, 104, 150, 72], [100, 158, 176, 92], [125, 205, 190, 120], [150, 178, 140, 92],
    [185, 142, 110, 84], [215, 150, 142, 138], [245, 226, 226, 230], [320, 255, 255, 255]];
const WATER = [[-64, 14, 34, 82], [20, 24, 62, 126], [45, 44, 100, 168], [62, 86, 146, 206]];
const NETHER = [[0, 70, 16, 12], [32, 112, 40, 28], [60, 150, 70, 46], [90, 186, 120, 80], [128, 232, 196, 150]];
const LAVA = [207, 92, 15];
const END = [[0, 60, 52, 80], [40, 120, 112, 132], [60, 196, 192, 150], [90, 242, 240, 196], [140, 255, 255, 236]];
function ramp(stops, h, out) {
    let i = 1; while (i < stops.length - 1 && h > stops[i][0]) i++;
    const a = stops[i - 1], b = stops[i], t = Math.max(0, Math.min(1, (h - a[0]) / (b[0] - a[0])));
    out[0] = a[1] + (b[1] - a[1]) * t; out[1] = a[2] + (b[2] - a[2]) * t; out[2] = a[3] + (b[3] - a[3]) * t;
}

/** A height-layer tile. base: the tile's biome pixels (map-pixels.js mapPixelsWith, RGBA, S x S), not changed; H: its height
 *  grid (HG x HG, every S/(HG-1) px); nb: the same-level neighbours' grids [west, east, north, south] (null where not made yet:
 *  the light at that edge then leans on this tile alone); bpp: blocks per pixel; dim: 'overworld' | 'nether' | 'end' | 'flat';
 *  sea: the sea level (overworld; else -1000); endVoid: the map's colour for the End's void. Returns RGBA pixels. */
export function heightPixels(mode, base, H, HG, S, bpp, dim, sea, nb, endVoid) {
    const px = new Uint8ClampedArray(S * S * 4), cell = S / (HG - 1), d = cell * bpp;   // d: blocks between grid points
    const end = dim === 'end', isVoid = h => end && h <= MINY + 1;
    // the grid one point wider on each side (from the neighbours), for the light's slopes at the tile's edges
    const E = HG + 2, G = new Float32Array(E * E);
    for (let j = 0; j < HG; j++) for (let i = 0; i < HG; i++) G[(j + 1) * E + i + 1] = H[j * HG + i];
    for (let k = 0; k < HG; k++) {
        G[(k + 1) * E] = nb[0] ? nb[0][k * HG + HG - 2] : H[k * HG];                     // west: its second last column
        G[(k + 1) * E + E - 1] = nb[1] ? nb[1][k * HG + 1] : H[k * HG + HG - 1];         // east: its second column
        G[k + 1] = nb[2] ? nb[2][(HG - 2) * HG + k] : H[k];                                // north
        G[(E - 1) * E + k + 1] = nb[3] ? nb[3][HG + k] : H[(HG - 1) * HG + k];           // south
    }
    // the light at each grid point: Lambert, sun from the north-west 45° up, relative to flat ground (1). Zoomed out, the
    // grid's points are far apart and the slopes between them gentle: lifted (√(bpp/4)) so the hills still read.
    const ve = Math.max(1, Math.sqrt(bpp / 4)), L = new Float32Array(HG * HG), lx = -0.5, ly = Math.SQRT1_2, lz = -0.5;
    const g = (i, j) => { const h = G[j * E + i]; return isVoid(h) ? 0 : h; };   // (the End's void as a floor at 0: the islands' edges a cliff)
    for (let j = 0; j < HG; j++) for (let i = 0; i < HG; i++) {
        const gx = (g(i + 2, j + 1) - g(i, j + 1)) / (2 * d) * ve, gz = (g(i + 1, j + 2) - g(i + 1, j)) / (2 * d) * ve;
        L[j * HG + i] = (-gx * lx + ly - gz * lz) / Math.sqrt(gx * gx + 1 + gz * gz) / ly;
    }
    const step = contourStep(bpp), band = mode === 'elevation' ? step / 2 : 0, rgb = [0, 0, 0];
    const at = (i, j) => {   // the height at pixel corner (i, j), 0..S: the map's own reading of the grid
        const fx = Math.min(HG - 1.001, i / cell), fz = Math.min(HG - 1.001, j / cell), a = Math.floor(fx), b = Math.floor(fz), u = fx - a, w = fz - b;
        return (H[b * HG + a] * (1 - u) + H[b * HG + a + 1] * u) * (1 - w) + (H[(b + 1) * HG + a] * (1 - u) + H[(b + 1) * HG + a + 1] * u) * w;
    };
    const hs = new Float32Array((S + 1) * (S + 1));
    for (let j = 0; j <= S; j++) for (let i = 0; i <= S; i++) hs[j * (S + 1) + i] = at(i, j);
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
        const o = (j * S + i) * 4, h = hs[j * (S + 1) + i];
        const fx = Math.min(HG - 1.001, i / cell), fz = Math.min(HG - 1.001, j / cell), a = Math.floor(fx), b = Math.floor(fz), u = fx - a, w = fz - b;
        const lit = (L[b * HG + a] * (1 - u) + L[b * HG + a + 1] * u) * (1 - w) + (L[(b + 1) * HG + a] * (1 - u) + L[(b + 1) * HG + a + 1] * u) * w;
        const under = h < sea - 1;
        // the End's void: the map's own pixel (shade, contours); in elevation colours anything under y 8, which is only ever the
        // grid's reading between an island and the void (islands stand at 50 and up): sharp edges, and no void lines along the
        // grid between two void points
        if (isVoid(h) || end && mode === 'elevation' && h < 8) {
            const c = mode === 'elevation' ? endVoid : base.subarray(o, o + 3);
            px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2]; px[o + 3] = 255; continue;
        }
        let r = base[o], gg = base[o + 1], bb = base[o + 2], f = 1;
        if (mode === 'shade') f = 1 + (Math.max(0.3, Math.min(1.5, lit)) - 1) * (under ? 0.5 : 1);
        else if (mode === 'elevation') {
            const q = Math.floor(h / band) * band + band / 2;
            if (dim === 'nether' && h < 31) { [r, gg, bb] = LAVA; f = 1; }
            else {
                ramp(dim === 'nether' ? NETHER : end ? END : under ? WATER : LAND, under ? Math.min(q, sea - 1) : Math.max(q, Math.min(sea, h)), rgb);
                [r, gg, bb] = rgb; f = 1 + (Math.max(0.35, Math.min(1.5, lit)) - 1) * (under ? 0.4 : 0.9);
            }
        } else {   // contours: a line on a pixel where a contour passes between it and its east or south neighbour
            const hr = hs[j * (S + 1) + i + 1], hd = hs[(j + 1) * (S + 1) + i];
            if (!isVoid(hr) && !isVoid(hd) && !(end && h < 0)) {
                const k = Math.floor(h / step), kr = Math.floor(hr / step), kd = Math.floor(hd / step);
                if (k !== kr || k !== kd) {
                    const major = ((Math.max(k, kr, kd) % 4) + 4) % 4 === 0;   // the line crossed is a multiple of 4 steps
                    f = (under ? 0.78 : 0.62) - (major ? 0.22 : 0);
                }
            }
        }
        px[o] = r * f; px[o + 1] = gg * f; px[o + 2] = bb * f; px[o + 3] = 255;
    }
    return px;
}
