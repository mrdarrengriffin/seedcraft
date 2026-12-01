// Template-based features (fossils, desert well, sulfur spring) via the structures stage's template placer
// (structures/place.js createPlacer: template(), placeTemplate(), processorList()). Without a placer they place nothing.
// Approximation: the game's StructurePlaceSettings.setRandom(featureRandom) makes processors (fossil rot / coal) draw from the
// feature random; the shared placer uses positional randoms, so processor-randomised blocks can differ (positions, rotation
// and template choice are exact).

import { HORIZONTAL, NORTH, SOUTH, WEST, EAST, DIRS, CLOCKWISE, COUNTER_CLOCKWISE, OPPOSITE } from './blocks.js';
import { HM } from './world.js';
import { templateBB, rotatedSize, BB } from '../structures/util.js';

export const FEATURES = {};
const R_NONE = 0, R_CW90 = 1, R_180 = 2, R_CCW90 = 3;
const ROT_NAMES = { none: 0, clockwise_90: 1, '180': 2, clockwise_180: 2, counterclockwise_90: 3 };

// StructureTemplate.getZeroPositionWithTransform (mirror NONE)
function zeroPos(x, y, z, rot, sx, sz) {
  sx--; sz--;
  switch (rot) {
    case R_CCW90: return [x, y, z + sx];
    case R_CW90: return [x + sz, y, z];
    case R_180: return [x + sx, y, z + sz];
    default: return [x, y, z];
  }
}
function worldAdapter(K, L) {
  const { B } = K;
  const names = B.blockNames;
  return {
    cx: L.cx, cz: L.cz, minY: L.minY, ySize: L.height,
    get: (x, y, z) => K.stateName(L.getBlock(x, y, z)),
    set: (x, y, z, s) => { L.setBlock(x, y, z, K.stateId(s), 2); },
    height: (type, x, z) => L.getHeight(HM[type], x, z),
  };
}

FEATURES.fossil = (K, j) => {
  const { B } = K;
  const fossils = j.fossil_structures, overlays = j.overlay_structures, maxEmpty = j.max_empty_corners_allowed;
  return (L, r, ox, oy, oz) => {
    const P = K.templatePlacer;
    const rot = r.nextIntBound(4);
    const idx = r.nextIntBound(fossils.length);
    if (!P) return false;
    const base = P.template(fossils[idx]), over = P.template(overlays[idx]);
    const cx = ox >> 4, cz = oz >> 4;
    const bb = new BB((cx << 4) - 16, L.minY, (cz << 4) - 16, (cx << 4) + 31, L.maxY - 1, (cz << 4) + 31);
    const size = rotatedSize(base.size, rot);
    const lx = ox - Math.trunc(size[0] / 2), lz = oz - Math.trunc(size[2] / 2);
    let low = oy;
    for (let xs = 0; xs < size[0]; xs++) for (let zs = 0; zs < size[2]; zs++) low = Math.min(low, L.getHeight(HM.OCEAN_FLOOR_WG, lx + xs, lz + zs));
    const ty = Math.max(low - 15 - r.nextIntBound(10), L.minY + 10);
    const pos = zeroPos(lx, ty, lz, rot, base.size[0], base.size[2]);
    const tb = templateBB(pos, rot, [0, 0, 0], 0, base.size);
    let empty = 0;
    for (const x of [tb.minX, tb.maxX]) for (const y of [tb.minY, tb.maxY]) for (const z of [tb.minZ, tb.maxZ]) {
      const s = L.getBlock(x, y, z);
      if (B.isAir(s) || B.is(s, 'lava') || B.is(s, 'water')) empty++;
    }
    if (empty > maxEmpty) return false;
    const w = worldAdapter(K, L);
    P.placeTemplate(w, base, pos, pos, { rotation: rot, mirror: 0, pivot: [0, 0, 0], bb, processors: P.processorList(j.fossil_processors), waterlog: true, random: r });
    P.placeTemplate(w, over, pos, pos, { rotation: rot, mirror: 0, pivot: [0, 0, 0], bb, processors: P.processorList(j.overlay_processors), waterlog: true, random: r });
    return true;
  };
};

FEATURES.template = (K, j) => {
  const entries = j.templates.map(e => ({ w: e.weight, id: e.data.id, rots: (e.data.rotations ?? ['none', 'clockwise_90', 'clockwise_180', 'counterclockwise_90']).map(n => ROT_NAMES[n.replace('minecraft:', '')]) }));
  const total = entries.reduce((s, e) => s + e.w, 0);
  const rotDir = (rot, d) => (rot === R_CW90 ? CLOCKWISE[d] : rot === R_180 ? OPPOSITE[d] : rot === R_CCW90 ? COUNTER_CLOCKWISE[d] : d);
  return (L, r, ox, oy, oz) => {
    let s = r.nextIntBound(total), e = entries[entries.length - 1];
    for (const x of entries) { s -= x.w; if (s < 0) { e = x; break; } }
    const rot = e.rots[r.nextIntBound(e.rots.length)];
    const P = K.templatePlacer;
    if (!P) return false;
    const t = P.template(e.id);
    const dx = rotDir(rot, WEST), dz = rotDir(rot, NORTH);
    const hx = Math.trunc(t.size[0] / 2), hz = Math.trunc(t.size[2] / 2);
    const pos = [ox + DIRS[dx][0] * hx + DIRS[dz][0] * hz, oy, oz + DIRS[dx][2] * hx + DIRS[dz][2] * hz];
    const procs = j.processors ? P.processorList(j.processors) : [];
    return P.placeTemplate(worldAdapter(K, L), t, pos, pos, { rotation: rot, mirror: 0, pivot: [0, 0, 0], bb: null, processors: procs, waterlog: true, random: r }) !== false;
  };
};
