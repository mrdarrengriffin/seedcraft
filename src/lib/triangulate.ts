// src/lib/triangulate.ts — eye of ender triangulation for the /spawn/ tool. Plain maths, no engine: each throw is a line
// from where it was thrown along the direction the eye flew; the stronghold is where the lines meet.
//
// Method: every throw gives a point (x, z) and a heading. The best meeting point is the one with the smallest summed squared
// sideways distance to all the lines (least squares). Each line is weighted by how far it is from that point, because an
// angle error of e radians moves a line sideways by about distance × e: far throws count for less. The same sums give the
// uncertainty: an ellipse whose size follows from the angle error you assume (default 0.3°, a careful F3 reading of the
// eye's direction).

export interface Throw { x: number; z: number; yaw: number; label?: string }
export interface Estimate {
    x: number; z: number;
    /** 1-sigma ellipse: semi-axes in blocks and the angle of the major axis (radians, from +x towards +z). */
    major: number; minor: number; theta: number;
    /** Radius of a circle that holds the stronghold's chunk ~95% of the time (2.45 × the major semi-axis). */
    r95: number;
    /** Distance from the last throw to the estimate. */
    dist: number;
    /** Each throw's angle to the estimate minus its own heading, in degrees (how well the lines agree). */
    residuals: number[];
    /** false when a line points away from the estimate (the eye flew the other way): check the inputs. */
    ahead: boolean;
}

const RAD = Math.PI / 180;
/** The game's heading: yaw 0 looks south (+z), 90 west (−x), −90 east (+x). */
export const dirOf = (yaw: number): [number, number] => [-Math.sin(yaw * RAD), Math.cos(yaw * RAD)];
/** The yaw that looks from (x0, z0) towards (x1, z1), in (−180, 180]. */
export const yawTo = (x0: number, z0: number, x1: number, z1: number) => Math.atan2(-(x1 - x0), z1 - z0) / RAD;
/** a − b in degrees, wrapped to (−180, 180]. */
export const angleDiff = (a: number, b: number) => { let d = (a - b) % 360; if (d > 180) d -= 360; if (d <= -180) d += 360; return d; };

/** Parse pasted text: F3+C lines (/execute in … run tp @s x y z yaw pitch), or "x z angle" (also "x, z, angle"), one
 *  throw per line. Lines that aren't throws are ignored. */
export function parseThrows(text: string): Throw[] {
    const out: Throw[] = [];
    for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim();
        if (!line) continue;
        const tp = /\btp\s+@\w+\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)/.exec(line);
        if (tp) { out.push({x: +tp[1], z: +tp[3], yaw: +tp[4]}); continue; }
        const nums = line.replace(/[,;]/g, ' ').split(/\s+/).filter(Boolean).map(Number);
        if (nums.length === 3 && nums.every(Number.isFinite)) out.push({x: nums[0], z: nums[1], yaw: nums[2]});
        else if (nums.length === 4 && nums.every(Number.isFinite)) out.push({x: nums[0], z: nums[2], yaw: nums[3]});   // x y z yaw
    }
    return out;
}

/** The meeting point of two or more throws, with its uncertainty for an angle error of sigmaDeg (1 sigma, degrees). null
 *  when the lines are (nearly) parallel: throw again from further to the side. */
export function triangulate(throws: Throw[], sigmaDeg = 0.3): Estimate | null {
    if (throws.length < 2) return null;
    const sig = Math.max(1e-4, sigmaDeg * RAD);
    const dirs = throws.map(t => dirOf(t.yaw));
    // weights: 1 / (distance × sigma)²; first pass unweighted, then re-weighted at the estimate (a few rounds)
    let w = throws.map(() => 1), p: [number, number] | null = null;
    for (let round = 0; round < 6; round++) {
        let a = 0, b = 0, c = 0, rx = 0, rz = 0;   // Σ w (I − d dᵀ) and Σ w (I − d dᵀ) p_i
        throws.forEach((t, i) => {
            const [dx, dz] = dirs[i], m11 = 1 - dx * dx, m12 = -dx * dz, m22 = 1 - dz * dz;
            a += w[i] * m11; b += w[i] * m12; c += w[i] * m22;
            rx += w[i] * (m11 * t.x + m12 * t.z); rz += w[i] * (m12 * t.x + m22 * t.z);
        });
        const det = a * c - b * b, scale = (a + c) ** 2;
        if (!(det > 1e-9 * scale)) return null;
        p = [(c * rx - b * rz) / det, (a * rz - b * rx) / det];
        const q = p;
        w = throws.map(t => { const r = Math.max(16, Math.hypot(q[0] - t.x, q[1] - t.z)); return 1 / (r * sig) ** 2; });
    }
    // covariance = (Σ w (I − d dᵀ))⁻¹ with the final weights
    let a = 0, b = 0, c = 0;
    throws.forEach((t, i) => { const [dx, dz] = dirs[i]; a += w[i] * (1 - dx * dx); b += w[i] * -dx * dz; c += w[i] * (1 - dz * dz); });
    const det = a * c - b * b, sxx = c / det, sxz = -b / det, szz = a / det;
    const tr = (sxx + szz) / 2, disc = Math.sqrt(Math.max(0, ((sxx - szz) / 2) ** 2 + sxz * sxz));
    const l1 = tr + disc, l2 = Math.max(0, tr - disc), theta = 0.5 * Math.atan2(2 * sxz, sxx - szz);
    const [x, z] = p!, last = throws[throws.length - 1];
    const residuals = throws.map(t => angleDiff(yawTo(t.x, t.z, x, z), t.yaw));
    const ahead = throws.every((t, i) => (x - t.x) * dirs[i][0] + (z - t.z) * dirs[i][1] > 0);
    return {x, z, major: Math.sqrt(l1), minor: Math.sqrt(l2), theta, r95: 2.45 * Math.sqrt(l1), dist: Math.hypot(x - last.x, z - last.z), residuals, ahead};
}

/** Seed-aware: the stronghold an eye thrown at (x, z) flies to is the nearest one (the game's own search), so a single throw
 *  is enough. points: the eyes' targets of every stronghold ({x, z} = the chunk's corner, what /locate reports). */
export function nearestTo<T extends {x: number; z: number}>(points: T[], x: number, z: number): {p: T; d: number} | null {
    let best: T | null = null, bd = Infinity;
    for (const p of points) { const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < bd) { bd = d; best = p; } }
    return best ? {p: best, d: Math.sqrt(bd)} : null;
}
