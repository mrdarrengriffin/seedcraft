// Beardifier (terrain adaptation around structures), float-exact port. Build with forChunk(starts, cx, cz) where `starts` are
// the structure starts referenced by the chunk (StructureManager.startsForStructure with terrain_adaptation != none).
import { BB } from './util.js';
import { JigsawPiece } from './jigsaw.js';

const f = Math.fround;
const KERNEL = new Float32Array(24 * 24 * 24);
for (let zi = 0; zi < 24; zi++) for (let xi = 0; xi < 24; xi++) for (let yi = 0; yi < 24; yi++) {
  const dx = xi - 12, dy = yi - 12 + 0.5, dz = zi - 12;
  KERNEL[zi * 576 + xi * 24 + yi] = Math.pow(Math.E, -(dx * dx + dy * dy + dz * dz) / 16.0);
}
// Mth.fastInvSqrt(double)
const F64 = new Float64Array(1), I64 = new BigInt64Array(F64.buffer);
function fastInvSqrt(x) {
  const xhalf = 0.5 * x;
  F64[0] = x;
  I64[0] = 6910469410427058090n - (I64[0] >> 1n);
  const y = F64[0];
  return y * (1.5 - xhalf * y * y);
}
const len2 = (x, y, z) => f(f(f(x * x) + f(y * y)) + f(z * z));
function bury(dx, dy, dz) { const d = len2(dx, dy, dz); return d >= 36 ? 0 : f(1 - f(f(Math.sqrt(d)) / 6)); }
function beard(dx, dy, dz, yToGround) {
  const xi = dx + 12, yi = dy + 12, zi = dz + 12;
  if (xi < 0 || xi >= 24 || yi < 0 || yi >= 24 || zi < 0 || zi >= 24) return 0;
  const dyo = f(yToGround + 0.5);
  const d = len2(dx, dyo, dz);
  const v = f(f(-dyo * f(fastInvSqrt(f(d / 2)))) / 2);
  return f(v * KERNEL[zi * 576 + xi * 24 + yi]);
}
// the same in doubles (Beardifier before 26.3)
function buryD(dx, dy, dz) { const t = Math.sqrt(dx * dx + dy * dy + dz * dz) / 6.0; return t < 0.0 ? 1.0 : t > 1.0 ? 0.0 : 1.0 + t * (0.0 - 1.0); }
function beardD(dx, dy, dz, yToGround) {
  const xi = dx + 12, yi = dy + 12, zi = dz + 12;
  if (xi < 0 || xi >= 24 || yi < 0 || yi >= 24 || zi < 0 || zi >= 24) return 0.0;
  const dyo = yToGround + 0.5, d = dx * dx + dyo * dyo + dz * dz;
  return -dyo * fastInvSqrt(d / 2.0) / 2.0 * KERNEL[zi * 576 + xi * 24 + yi];
}
const ADJ = { none: 0, bury: 1, beard_thin: 2, beard_box: 3, encapsulate: 4 };

export function forChunk(starts, cx, cz) {
  const x0 = cx << 4, z0 = cz << 4;
  const rigids = [], junctions = [];
  let any = null;
  const include = b => { any = any ? any.encapsulate(b) : b.copy(); };
  for (const st of starts) {
    const adj = ADJ[st.def.terrain_adaptation ?? 'none'];
    if (!adj) continue;
    for (const p of st.pieces) {
      if (!p.bb.intersectsXZ(x0 - 12, z0 - 12, x0 + 15 + 12, z0 + 15 + 12)) continue;
      if (p instanceof JigsawPiece) {
        if (p.element.rigid) { rigids.push({ b: p.bb, adj, gld: p.groundLevelDelta }); include(p.bb); }
        for (const j of p.junctions) {
          if (j.x > x0 - 12 && j.z > z0 - 12 && j.x < x0 + 15 + 12 && j.z < z0 + 15 + 12) {
            junctions.push(j); include(new BB(j.x, j.groundY, j.z, j.x, j.groundY, j.z));
          }
        }
      } else { rigids.push({ b: p.bb, adj, gld: 0 }); include(p.bb); }
    }
  }
  if (!any) return null;
  const box = any.inflated(24);
  // value over a subset (rigids R, junctions J): every term of a piece more than 12 blocks away horizontally is exactly 0 (the
  // culling keeps distance ≤ 12: the beard kernel spans -12..11)
  // (beard: outside the 24³ kernel; bury: distance ≥ 6, or ≥ 12 for encapsulate's halved distances), and n + 0 = n here
  // (n starts at +0 and never becomes -0), so per-column culling leaves the sums bit-identical.
  function value(x, y, z, R = rigids, J = junctions) {
    let n = 0;
    for (const { b, adj, gld } of R) {
      const dx = Math.max(0, Math.max(b.minX - x, x - b.maxX)), dz = Math.max(0, Math.max(b.minZ - z, z - b.maxZ));
      const groundY = b.minY + gld, dyToGround = y - groundY;
      switch (adj) {
        case 1: n = f(n + bury(dx, f(dyToGround / 2), dz)); break;
        case 2: n = f(n + f(beard(dx, dyToGround, dz, dyToGround) * f(0.8))); break;
        case 3: n = f(n + f(beard(dx, Math.max(0, Math.max(groundY - y, y - b.maxY)), dz, dyToGround) * f(0.8))); break;
        case 4: { const dy = Math.max(0, Math.max(b.minY - y, y - b.maxY)); n = f(n + f(bury(f(dx / 2), f(dy / 2), f(dz / 2)) * f(0.8))); break; }
      }
    }
    for (const j of J) { const dy = y - j.groundY; n = f(n + f(beard(x - j.x, dy, z - j.z, dy) * f(0.4))); }
    return n;
  }
  // before 26.3 the beardifier is a density function in doubles (legacy/terrain.js asks compute(x, y, z) per block)
  function valueD(x, y, z) {
    let n = 0.0;
    for (const { b, adj, gld } of rigids) {
      const dx = Math.max(0, Math.max(b.minX - x, x - b.maxX)), dz = Math.max(0, Math.max(b.minZ - z, z - b.maxZ));
      const groundY = b.minY + gld, dyToGround = y - groundY;
      switch (adj) {
        case 1: n += buryD(dx, dyToGround / 2.0, dz); break;
        case 2: n += beardD(dx, dyToGround, dz, dyToGround) * 0.8; break;
        case 3: n += beardD(dx, Math.max(0, Math.max(groundY - y, y - b.maxY)), dz, dyToGround) * 0.8; break;
        case 4: { const dy = Math.max(0, Math.max(b.minY - y, y - b.maxY)); n += buryD(dx / 2.0, dy / 2.0, dz / 2.0) * 0.8; break; }
      }
    }
    for (const j of junctions) { const dy = y - j.groundY; n += beardD(x - j.x, dy, z - j.z, dy) * 0.4; }
    return n;
  }
  return {
    box, rigids, junctions,
    compute: (x, y, z) => (box.isInside(x, y, z) ? valueD(x, y, z) : 0.0),
    sampleValue: (ctx, x, y, z) => (box.isInside(x, y, z) ? value(x, y, z) : 0),
    sampleVolume(ctx, out, vol) {
      out.fill(0);
      const vx1 = vol.minX + (vol.sizeX - 1) * vol.stepX, vy1 = vol.minY + (vol.sizeY - 1) * vol.stepY, vz1 = vol.minZ + (vol.sizeZ - 1) * vol.stepZ;
      if (box.maxX < vol.minX || box.minX > vx1 || box.maxY < vol.minY || box.minY > vy1 || box.maxZ < vol.minZ || box.minZ > vz1) return;
      const fd = (a, b) => Math.floor(a / b);
      const mnX = fd(Math.max(0, box.minX - vol.minX), vol.stepX), mnY = fd(Math.max(0, box.minY - vol.minY), vol.stepY), mnZ = fd(Math.max(0, box.minZ - vol.minZ), vol.stepZ);
      const mxX = Math.min(vol.sizeX - 1, fd(box.maxX - vol.minX, vol.stepX)), mxY = Math.min(vol.sizeY - 1, fd(box.maxY - vol.minY, vol.stepY)), mxZ = Math.min(vol.sizeZ - 1, fd(box.maxZ - vol.minZ, vol.stepZ));
      for (let z = mnZ; z <= mxZ; z++) for (let x = mnX; x <= mxX; x++) {
        const bx = vol.minX + x * vol.stepX, bz = vol.minZ + z * vol.stepZ;
        const R = rigids.filter(({ b }) => Math.max(b.minX - bx, bx - b.maxX) <= 12 && Math.max(b.minZ - bz, bz - b.maxZ) <= 12);
        const J = junctions.filter(j => Math.abs(bx - j.x) <= 12 && Math.abs(bz - j.z) <= 12);
        if (R.length === 0 && J.length === 0) continue;   // all terms 0: out stays 0
        for (let y = mnY; y <= mxY; y++) out[y + (x + z * vol.sizeX) * vol.sizeY] = value(bx, vol.minY + y * vol.stepY, bz, R, J);
      }
    },
  };
}
