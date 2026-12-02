// src/lib/portal.ts — the nether portal tool's model: coordinate scaling and which portal a trip links to.
//
// How the game picks the portal (Java Edition 1.21 and later, PortalForcer.findClosestPortalPosition, as described on
// minecraft.wiki's "Nether portal" page; the decompiled 26.3 source wasn't available to check against):
//   1. The destination point is the entity's position scaled by the dimensions' coordinate scale (Overworld 1, Nether 8):
//      x and z ÷ 8 going to the Nether, × 8 coming back; y unchanged. It's clamped to the world border, then floored to a block.
//   2. Every nether portal block is a point of interest. The search takes those inside a square around the destination point:
//      |dx| ≤ 16 and |dz| ≤ 16 in the Nether, |dx| ≤ 128 and |dz| ≤ 128 in the Overworld (the same 128 Overworld blocks either
//      way), at any height within the world.
//   3. Of those, the one with the smallest 3D distance (squared, block to block) to the destination point wins; a tie goes to
//      the lower block (smaller y).
//   4. None found: the game builds a new portal near the destination point (the nearest safe spot within 16 blocks).
export type Dim = 'overworld' | 'nether';
export interface Pos { x: number; y: number; z: number }
export interface Portal extends Pos {
    dim: Dim;
    /** The axis the portal's width runs along ('x': it spans east–west, you walk through it north–south). */
    axis: 'x' | 'z';
    /** Inner size in portal blocks (2 × 3 for the smallest frame). x, y, z is the bottom block at the low-x / low-z end. */
    width: number;
    height: number;
    name?: string;
}

export const SCALE = 8;
export const RADIUS: Record<Dim, number> = {nether: 16, overworld: 128};   // the search square's half-side, in the destination's blocks
export const WORLD_Y: Record<Dim, [number, number]> = {overworld: [-64, 319], nether: [0, 255]};   // vanilla 26.x build limits
export const BORDER = 29_999_984;   // the default world border's half-size (blocks)
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const other = (d: Dim): Dim => d === 'overworld' ? 'nether' : 'overworld';

/** The block you arrive at in the Nether from an Overworld block (standing anywhere in that block gives the same one). */
export function toNether(p: Pos): Pos { return {x: Math.floor(clamp((p.x + 0.5) / SCALE, -BORDER, BORDER)), y: p.y, z: Math.floor(clamp((p.z + 0.5) / SCALE, -BORDER, BORDER))}; }
/** The block you arrive at in the Overworld from the middle of a Nether block (anywhere from ×8 to ×8 + 7, by where you stand). */
export function toOverworld(p: Pos): Pos { return {x: Math.floor(clamp((p.x + 0.5) * SCALE, -BORDER, BORDER)), y: p.y, z: Math.floor(clamp((p.z + 0.5) * SCALE, -BORDER, BORDER))}; }
export const scaleTo = (p: Pos, from: Dim) => from === 'overworld' ? toNether(p) : toOverworld(p);

/** The portal blocks a portal is made of. */
export function portalBlocks(p: Portal): Pos[] {
    const out: Pos[] = [];
    for (let h = 0; h < Math.max(1, p.height); h++) for (let w = 0; w < Math.max(1, p.width); w++)
        out.push(p.axis === 'x' ? {x: p.x + w, y: p.y + h, z: p.z} : {x: p.x, y: p.y + h, z: p.z + w});
    return out;
}

export interface Link {
    /** The portal (index into the list) the trip lands at, or -1: none in range, the game builds a new one near `centre`. */
    index: number;
    block: Pos | null;      // that portal's block the search found
    dist2: number;          // its squared distance to the centre
    centre: Pos;            // the destination point the search starts from
    radius: number;
    dim: Dim;               // the destination dimension
    /** Other portals exactly as close and as low (the game then takes whichever it reads first; we can't know which). */
    ties: number[];
    /** Portals in the search square (indexes), nearest first. */
    inRange: number[];
}

/** Where a trip through `from` (entering at its x, y, z block) lands, among `portals` (any mix of dimensions). */
export function linkTarget(from: Pos & {dim: Dim}, portals: Portal[]): Link {
    const dim = other(from.dim), centre = scaleTo(from, from.dim), radius = RADIUS[dim], [y0, y1] = WORLD_Y[dim];
    const found: {i: number; block: Pos; d2: number}[] = [];
    portals.forEach((p, i) => {
        if (p.dim !== dim) return;
        let best: {block: Pos; d2: number} | null = null;
        for (const b of portalBlocks(p)) {
            if (Math.abs(b.x - centre.x) > radius || Math.abs(b.z - centre.z) > radius || b.y < y0 || b.y > y1) continue;
            const d2 = (b.x - centre.x) ** 2 + (b.y - centre.y) ** 2 + (b.z - centre.z) ** 2;
            if (!best || d2 < best.d2 || (d2 === best.d2 && b.y < best.block.y)) best = {block: b, d2};
        }
        if (best) found.push({i, ...best});
    });
    found.sort((a, b) => a.d2 - b.d2 || a.block.y - b.block.y);
    const win = found[0];
    return {
        index: win ? win.i : -1, block: win?.block ?? null, dist2: win?.d2 ?? Infinity, centre, radius, dim,
        ties: win ? found.slice(1).filter(f => f.d2 === win.d2 && f.block.y === win.block.y).map(f => f.i) : [],
        inRange: found.map(f => f.i),
    };
}

/** Overworld portals that all land at the same Nether portal: [{target, sources}] (indexes into the list). */
export function overlaps(portals: Portal[]): {target: number; sources: number[]}[] {
    const by = new Map<number, number[]>();
    portals.forEach((p, i) => {
        if (p.dim !== 'overworld') return;
        const t = linkTarget(p, portals).index;
        if (t < 0) return;
        if (!by.has(t)) by.set(t, []);
        by.get(t)!.push(i);
    });
    return [...by].filter(([, s]) => s.length > 1).map(([target, sources]) => ({target, sources}));
}
