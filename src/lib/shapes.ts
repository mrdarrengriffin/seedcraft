// src/lib/shapes.ts — block plans for circles, ellipses, spheres, domes and tori.
//
// A block is in the shape when its centre is: for a shape w blocks across, block x (0 … w−1) has its centre at
// x + ½ − w/2 from the middle, and a circle or ellipse keeps (cx / (w/2))² + (cz / (d/2))² ≤ 1 (an ellipsoid adds the
// height). That's the rule the usual pixel-circle charts and generators (plotz among them) follow: a 7-wide circle is rows
// of 3, 5, 7, 7, 7, 5, 3. Outlines keep the shape's blocks that touch an empty block: "thin" counts only the 4 side
// neighbours (6 faces in 3D), so the wall steps diagonally; "thick" counts all 8 (26 in 3D), so the wall is joined by sides.
export type Kind = 'circle' | 'ellipse' | 'sphere' | 'dome' | 'torus';
export type Fill = 'filled' | 'thick' | 'thin';
export interface ShapeSpec {
    kind: Kind;
    w: number;   // across (x)
    h: number;   // height in layers (sphere, dome, torus: the tube's thickness); 2D shapes: ignored
    d: number;   // the other way across (z); circles, spheres and tori use w
    fill: Fill;
}
export interface Grid {
    w: number; h: number; d: number;   // x, layers (y, bottom first), z
    cells: Uint8Array;                 // index (y * d + z) * w + x
    at(x: number, y: number, z: number): number;
    layers: number[];                  // blocks per layer, bottom first
    total: number;
}
export const is3D = (k: Kind) => k === 'sphere' || k === 'dome' || k === 'torus';
export const MAX = 512, MAX_3D = 192;

/** The shape's real sizes (x, layers, z) for a spec, with the fixed relations (a circle is w × w…) applied. */
export function sizes(s: ShapeSpec): {w: number; h: number; d: number} {
    const c = (v: number, hi: number) => Math.max(1, Math.min(hi, Math.round(v) || 1));
    switch (s.kind) {
        case 'circle': return {w: c(s.w, MAX), h: 1, d: c(s.w, MAX)};
        case 'ellipse': return {w: c(s.w, MAX), h: 1, d: c(s.d, MAX)};
        case 'sphere': return {w: c(s.w, MAX_3D), h: c(s.w, MAX_3D), d: c(s.w, MAX_3D)};
        case 'dome': return {w: c(s.w, MAX_3D), h: c(s.h, MAX_3D), d: c(s.d, MAX_3D)};
        case 'torus': { const w = c(s.w, MAX_3D); return {w, h: Math.min(c(s.h, MAX_3D), w), d: w}; }
    }
}

/** inside(x, y, z) for every integer block, also outside the box (so outlines know what's beyond the edge). */
function insideFn(kind: Kind, w: number, h: number, d: number): (x: number, y: number, z: number) => boolean {
    const off = (i: number, n: number) => i + 0.5 - n / 2;
    if (kind === 'circle' || kind === 'ellipse') {
        const a = w / 2, b = d / 2;
        return (x, y, z) => y === 0 && (off(x, w) / a) ** 2 + (off(z, d) / b) ** 2 <= 1;
    }
    if (kind === 'sphere') {
        const a = w / 2, b = h / 2, c = d / 2;
        return (x, y, z) => (off(x, w) / a) ** 2 + (off(y, h) / b) ** 2 + (off(z, d) / c) ** 2 <= 1;
    }
    if (kind === 'dome') {
        // the top half of an ellipsoid. With an odd width the bottom layer is the equator (as in an odd sphere's middle
        // layer); with an even width the equator falls between two layers, so the bottom layer sits half a block above it.
        // So a dome of width D and height ⌈D/2⌉ is exactly the top half of the D sphere. Below the bottom layer the shape
        // mirrors (the floor is not an outline).
        const odd = w % 2 === 1, a = w / 2, c = d / 2, b = odd ? h - 0.5 : h;
        return (x, y, z) => { const t = odd ? Math.abs(y) : Math.abs(y + 0.5); return y < h && (off(x, w) / a) ** 2 + (t / b) ** 2 + (off(z, d) / c) ** 2 <= 1; };
    }
    // torus: outer diameter w, tube thickness h
    const r = h / 2, R = (w - h) / 2;
    return (x, y, z) => { const px = off(x, w), pz = off(z, w), py = off(y, h); return (Math.hypot(px, pz) - R) ** 2 + py * py <= r * r; };
}

const N2_THIN = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const N2_THICK = [...N2_THIN, [1, 1], [1, -1], [-1, 1], [-1, -1]];
const N3_THIN = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const N3_THICK: number[][] = [];
for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) if (a || b || c) N3_THICK.push([a, b, c]);

/** The blocks of a shape. */
export function shape(spec: ShapeSpec): Grid {
    const {w, h, d} = sizes(spec), threeD = is3D(spec.kind), inside = insideFn(spec.kind, w, h, d);
    const cells = new Uint8Array(w * h * d), layers = new Array(h).fill(0);
    const nb = threeD ? (spec.fill === 'thin' ? N3_THIN : N3_THICK) : (spec.fill === 'thin' ? N2_THIN : N2_THICK).map(([a, b]) => [a, 0, b]);
    let total = 0;
    for (let y = 0; y < h; y++) for (let z = 0; z < d; z++) for (let x = 0; x < w; x++) {
        if (!inside(x, y, z)) continue;
        if (spec.fill !== 'filled' && nb.every(([a, b, c]) => inside(x + a, y + b, z + c))) continue;
        cells[(y * d + z) * w + x] = 1; layers[y]++; total++;
    }
    return {w, h, d, cells, layers, total, at: (x, y, z) => x < 0 || y < 0 || z < 0 || x >= w || y >= h || z >= d ? 0 : cells[(y * d + z) * w + x]};
}

/** Outline a filled 2D grid (w × d, row-major), keeping filled cells next to an empty one (or the edge). */
export function outline(cells: ArrayLike<number>, w: number, d: number, _h: number, fill: Exclude<Fill, 'filled'>): Uint8Array {
    const nb = fill === 'thin' ? N2_THIN : N2_THICK, out = new Uint8Array(w * d), get = (x: number, z: number) => x >= 0 && z >= 0 && x < w && z < d && cells[z * w + x] ? 1 : 0;
    for (let z = 0; z < d; z++) for (let x = 0; x < w; x++) if (get(x, z) && nb.some(([a, b]) => !get(x + a, z + b))) out[z * w + x] = 1;
    return out;
}

/** 200 → "3 stacks + 8"; 64 → "1 stack". */
export function stacks(n: number) {
    const s = Math.floor(n / 64), r = n % 64;
    if (!s) return `${r}`;
    return `${s} stack${s === 1 ? '' : 's'}${r ? ` + ${r}` : ''}`;
}
