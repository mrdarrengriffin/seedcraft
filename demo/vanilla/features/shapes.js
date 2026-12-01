// BlockState.updateShape for the blocks that worldgen touches, and StructureTemplate.updateShapeAtEdge (used by trees).
// Scheduled ticks are ignored (they never run before the chunk is saved with ticking frozen).

import { DIRS, DOWN, UP, OPPOSITE } from './blocks.js';

const FACE_PROPS = ['down', 'up', 'north', 'south', 'west', 'east'];

export function createShapes(K) {
  const { B } = K;
  const snowTag = B.tag('minecraft:snow');
  const canAttach = (n, d) => B.sturdy(n, OPPOSITE[d], 0) || B.collisionFull(n, OPPOSITE[d]);
  const cache = new Map();
  function handler(s) {
    const cls = K.blockClass(s);
    if (/^(SnowyBlock|GrassBlock|MyceliumBlock|SnowyDirtBlock)|SnowyBlock/.test(cls) && B.hasProp(s, 'snowy')) {
      return (L, s, x, y, z, d, ns) => (d === UP ? B.with(s, 'snowy', snowTag(ns) ? 'true' : 'false') : s);
    }
    if (/DoublePlantBlock/.test(cls)) {
      return (L, s, x, y, z, d, ns) => {
        const half = B.prop(s, 'half');
        if (d < 2 && (half === 'lower') === (d === UP) && !(B.base(ns) === B.base(s) && B.prop(ns, 'half') !== half)) return 0;
        return !K.canSurvive(L, s, x, y, z) ? 0 : s;
      };
    }
    if (/VegetationBlock|CarpetBlock|SnowLayerBlock|SeaPickleBlock|HangingRootsBlock|BaseCoralPlantTypeBlock/.test(cls) && !/MossyCarpetBlock/.test(cls)) {
      if (/BaseCoralWallFanBlock/.test(cls)) return (L, s, x, y, z, d) => (OPPOSITE[d] === faceDir(s) && !K.canSurvive(L, s, x, y, z) ? 0 : s);
      return (L, s, x, y, z) => (K.canSurvive(L, s, x, y, z) ? s : 0);
    }
    if (/VineBlock/.test(cls)) {
      return (L, s, x, y, z, d) => {
        if (d === DOWN) return s;
        // getUpdatedState
        let st = s;
        if (B.prop(st, 'up') === 'true') st = B.with(st, 'up', canAttach(L.getBlock(x, y + 1, z), UP) ? 'true' : 'false');
        let above = -1;
        for (const h of [2, 5, 3, 4]) {
          const p = FACE_PROPS[h];
          if (B.prop(st, p) !== 'true') continue;
          let ok = canAttach(L.getBlock(x + DIRS[h][0], y, z + DIRS[h][2]), h);
          if (!ok) { if (above < 0) above = L.getBlock(x, y + 1, z); ok = B.is(above, 'vine') && B.prop(above, p) === 'true'; }
          st = B.with(st, p, ok ? 'true' : 'false');
        }
        return FACE_PROPS.some(p => p !== 'down' && B.prop(st, p) === 'true') ? st : 0;
      };
    }
    if (/MultifaceBlock/.test(cls)) {
      return (L, s, x, y, z, d, ns) => {
        if (!FACE_PROPS.some(p => B.prop(s, p) === 'true')) return 0;
        return B.prop(s, FACE_PROPS[d]) === 'true' && !canAttach(ns, d) ? B.with(s, FACE_PROPS[d], 'false') : s;
      };
    }
    if (/CocoaBlock/.test(cls)) return (L, s, x, y, z, d) => (d === faceDir(s) && !K.canSurvive(L, s, x, y, z) ? 0 : s);
    if (/HangingMossBlock/.test(cls)) return (L, s, x, y, z) => B.with(s, 'tip', B.is(L.getBlock(x, y - 1, z), 'pale_hanging_moss') ? 'false' : 'true');
    return null;
  }
  const faceDir = s => FACE_PROPS.indexOf(B.prop(s, 'facing'));
  function updateShape(L, s, x, y, z, d, ns) {
    const b = B.base(s);
    let h = cache.get(b);
    if (h === undefined) cache.set(b, h = handler(s));
    return h ? h(L, s, x, y, z, d, ns) : s;
  }
  // StructureTemplate.updateShapeAtEdge(level, flags, shape, start): every face between a filled voxel and the outside,
  // axis passes Z (a=x, b=y), then Y (a=z, b=x), then X (a=y, b=z); negative face before positive along each run.
  function updateShapeAtEdge(L, flags, shape, sx, sy, sz, x0, y0, z0) {
    const full = (x, y, z) => shape[(x * sy + y) * sz + z] === 1;
    const visit = (d, x, y, z) => {
      const px = x0 + x, py = y0 + y, pz = z0 + z, nx = px + DIRS[d][0], ny = py + DIRS[d][1], nz = pz + DIRS[d][2];
      const st = L.getBlock(px, py, pz), ns = L.getBlock(nx, ny, nz);
      const nst = updateShape(L, st, px, py, pz, d, ns);
      if (nst !== st) L.setBlock(px, py, pz, nst, flags & -2);
      const nns = updateShape(L, ns, nx, ny, nz, OPPOSITE[d], nst);
      if (nns !== ns) L.setBlock(nx, ny, nz, nns, flags & -2);
    };
    const pass = (aN, bN, cN, at, negD, posD) => {
      for (let a = 0; a < aN; a++) for (let b = 0; b < bN; b++) {
        let last = false;
        for (let c = 0; c <= cN; c++) {
          const f = c !== cN && full(...at(a, b, c));
          if (!last && f) visit(negD, ...at(a, b, c));
          if (last && !f) visit(posD, ...at(a, b, c - 1));
          last = f;
        }
      }
    };
    pass(sx, sy, sz, (a, b, c) => [a, b, c], 2, 3);   // Z axis: north / south
    pass(sz, sx, sy, (a, b, c) => [b, c, a], 0, 1);   // Y axis: down / up
    pass(sy, sz, sx, (a, b, c) => [c, a, b], 4, 5);   // X axis: west / east
  }
  return { updateShape, updateShapeAtEdge };
}
