// /locate biome (26.3): BiomeSource.findClosestBiome3d as LocateCommand calls it (radius 6400, every 32 blocks across,
// every 64 blocks up and down), split into ranges of the spiral so several workers can search at once.
//
//   spiralLength(radius)                      -> number of columns the spiral visits (side 2r+1, squared)
//   spiralAt(i)                               -> [dx, dz] of the i-th column (BlockPos.spiralAround(ZERO, r, EAST, SOUTH))
//   sampleYs(y, minY, maxY, step)             -> the Y levels, nearest the origin first (Mth.outFromOrigin)
//   searchRange(getNoiseBiomeId, wanted, x, y, z, i0, i1, opts) -> {i, x, y, z, biome} of the first match in [i0, i1), or null
//
// The game answers with the first match along the spiral (and, within a column, the first Y in outFromOrigin order), so a
// range search that finds something makes every later range irrelevant; the answer is final once every earlier range is done.
export const LOCATE_BIOME = { radius: 6400, step: 32, stepY: 64, minY: -64, maxY: 319 };

export const spiralLength = r => (2 * r + 1) ** 2;

// BlockPos.spiralAround's order, by index: 0 is the centre; then rings, each starting one step east of the previous ring's
// end and turning east, south, west, north with legs 1, 1, 2, 2, 3, 3… (four legs per ring after the first).
export function* spiral(r, from = 0) {
  const dirs = [[1, 0], [0, 1], [-1, 0], [0, -1]];   // EAST, SOUTH, WEST(opposite of first), NORTH(opposite of second)
  // the iterator: cursor starts one step "second direction" from the centre and moves by directions[(leg + 4) % 4] before the
  // leg bookkeeping, with leg starting at -1 (so the first move is NORTH, back to the centre)
  let x = 0, z = 1, leg = -1, legSize = 0, legIndex = 0, i = 0;
  const legs = 4 * r;
  for (;;) {
    const d = dirs[(leg + 4) % 4];
    x += d[0]; z += d[1];
    if (legIndex >= legSize) {
      if (leg >= legs) return;
      leg++; legIndex = 0; legSize = (leg >> 1) + 1;
    }
    legIndex++;
    if (i++ >= from) yield [x, z];
  }
}

/** Mth.outFromOrigin(origin, lower, upper, step) */
export function sampleYs(origin, lower, upper, step) {
  const c = Math.min(Math.max(origin, lower), upper), out = [];
  let cur = c;
  for (;;) {
    out.push(cur);
    const dist = Math.abs(c - cur), prevNeg = cur <= c, canPos = c + dist + step <= upper;
    let next = null;
    if (!prevNeg || !canPos) { const a = c - dist - (prevNeg ? step : 0); if (a >= lower) next = a; }
    if (next === null) next = c + dist + step;
    cur = next;
    const d2 = Math.abs(c - cur);
    if (!(c - d2 >= lower || c + d2 <= upper)) break;
  }
  return out;
}

/**
 * The first column in spiral positions [i0, i1) whose biome (at the sample Ys) is in `wanted` (a Set of biome ids).
 * getNoiseBiomeId(qx, qy, qz) is the point-path biome (BiomeSource resolver). Returns {i, x, y, z, biome} or null.
 */
export function searchRange(getNoiseBiomeId, wanted, x, y, z, i0, i1, { step = LOCATE_BIOME.step, stepY = LOCATE_BIOME.stepY, radius = LOCATE_BIOME.radius,
  minY = LOCATE_BIOME.minY, maxY = LOCATE_BIOME.maxY, shouldStop = null } = {}) {
  const r = Math.floor(radius / step), ys = sampleYs(y, minY + 1, maxY + 1, stepY), qys = ys.map(v => v >> 2);
  let i = i0;
  for (const [dx, dz] of spiral(r, i0)) {
    if (i >= i1) break;
    if (shouldStop && (i & 1023) === 0 && shouldStop()) return null;
    const bx = x + dx * step, bz = z + dz * step, qx = bx >> 2, qz = bz >> 2;
    for (let k = 0; k < ys.length; k++) {
      const b = getNoiseBiomeId(qx, qys[k], qz);
      if (wanted.has(b)) return { i, x: bx, y: ys[k], z: bz, biome: b };
    }
    i++;
  }
  return null;
}

/** LocateCommand's distance for a biome: floor(sqrt((float) distSqr)) between block positions, Y included. */
export const locateBiomeDist = (fx, fy, fz, x, y, z) => Math.floor(Math.fround(Math.sqrt(Math.fround((fx - x) ** 2 + (fy - y) ** 2 + (fz - z) ** 2))));
