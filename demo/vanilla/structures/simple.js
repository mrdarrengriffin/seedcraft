// Single-piece and template-based structures: buried treasure, swamp hut, desert pyramid, jungle temple, igloo, shipwreck,
// ocean ruins, ruined portals (layout + the per-piece data the chunk NBT stores).
import { BB, NORTH, SOUTH, WEST, EAST, randomHorizontal, isZAxis, transformPos, templateBB, M_NONE, M_FRONT_BACK, ROT_NAMES, MIRROR_NAMES,
  randomRotation, randomBetweenInclusive } from './util.js';
import { Piece } from './pieces.js';
import { coldEnoughToSnow } from './climate.js';

const f32 = Math.fround;
const nextIntMth = (r, a, b) => (a >= b ? a : r.nextIntBound(b - a + 1) + a);

// Structure.onTopOfChunkCenter
function onTopOfChunkCenter(ctx, heightmap, gen, biomeCheck = true) {
  if (biomeCheck && !ctx.couldExistOnTopOfChunkCenter()) return null;
  const x = ctx.minX + 8, z = ctx.minZ + 8;
  return { pos: [x, ctx.firstOccupied(x, z, heightmap), z], pieces: gen };
}

// ---------------------------------------------------------------- scattered features (ScatteredFeaturePiece)
export class ScatteredPiece extends Piece {
  constructor(type, west, floor, north, w, h, d, dir, extra) {
    super(type, 0, isZAxis(dir) ? new BB(west, floor, north, west + w - 1, floor + h - 1, north + d - 1) : new BB(west, floor, north, west + d - 1, floor + h - 1, north + w - 1));
    this.width = w; this.height = h; this.depth = d; this.heightPosition = -1; this.setOrientation(dir); this.extraTag = extra;
    this.hasPlacedChest = [false, false, false, false]; this.sandPositions = [];
  }
  extra() { return { Width: this.width, Height: this.height, Depth: this.depth, HPos: this.heightPosition, ...this.extraTag }; }
}
// SinglePieceStructure.findGenerationPoint
function singlePiece(make, width, depth) {
  return ctx => {
    if (!ctx.couldExistOnTopOfChunkCenter()) return null;
    if (ctx.lowestY(ctx.minX, ctx.minZ, width, depth) < ctx.seaLevel) return null;
    return onTopOfChunkCenter(ctx, 'WORLD_SURFACE_WG', () => [make(ctx.random, ctx.minX, ctx.minZ)], false);
  };
}
export const desert_pyramid = singlePiece((r, x, z) => new ScatteredPiece('minecraft:tedp', x, 64, z, 21, 15, 21, randomHorizontal(r),
  { hasPlacedChest0: 0, hasPlacedChest1: 0, hasPlacedChest2: 0, hasPlacedChest3: 0 }), 21, 21);
export const jungle_temple = singlePiece((r, x, z) => new ScatteredPiece('minecraft:tejp', x, 64, z, 12, 10, 15, randomHorizontal(r),
  { placedMainChest: 0, placedHiddenChest: 0, placedTrap1: 0, placedTrap2: 0 }), 12, 15);
export const swamp_hut = ctx => onTopOfChunkCenter(ctx, 'WORLD_SURFACE_WG', () =>
  [new ScatteredPiece('minecraft:tesh', ctx.minX, 64, ctx.minZ, 7, 7, 9, randomHorizontal(ctx.random), { Witch: 0, Cat: 0 })]);

// ---------------------------------------------------------------- buried treasure
export class BuriedTreasurePiece extends Piece {
  constructor(x, y, z) { super('minecraft:btp', 0, new BB(x, y, z, x, y, z)); }
}
export const buried_treasure = ctx => onTopOfChunkCenter(ctx, 'OCEAN_FLOOR_WG', () => [new BuriedTreasurePiece(ctx.minX + 9, 90, ctx.minZ + 9)]);

// ---------------------------------------------------------------- template pieces
export class TemplatePiece extends Piece {
  constructor(type, gd, ctx, templateId, rot, mirror, pivot, pos, settings = {}) {
    const t = ctx.templates(templateId);
    const size = [...t.size].map(Number);
    super(type, gd, templateBB(pos, rot, pivot, mirror, size));
    this.setOrientation(NORTH);
    this.templateId = templateId; this.template = t; this.size = size;
    this.rot = rot; this.mirrorT = mirror; this.pivot = pivot; this.tpos = pos.slice(); this.settings = settings;
  }
  extra() { return { TPX: this.tpos[0], TPY: this.tpos[1], TPZ: this.tpos[2], Template: this.templateId }; }
}

// igloo
const IGLOO = { top: ['minecraft:igloo/top', [3, 5, 5], [0, 0, 0]], middle: ['minecraft:igloo/middle', [1, 3, 1], [2, -3, 4]], bottom: ['minecraft:igloo/bottom', [3, 6, 7], [0, -3, -2]] };
class IglooPiece extends TemplatePiece {
  constructor(ctx, which, pos, rot, depth) {
    const [id, pivot, off] = IGLOO[which];
    super('minecraft:iglu', 0, ctx, id, rot, M_NONE, pivot, [pos[0] + off[0], pos[1] + off[1] - depth, pos[2] + off[2]]);
  }
  extra() { return { ...super.extra(), Rot: ROT_NAMES[this.rot] }; }
}
export const igloo = ctx => onTopOfChunkCenter(ctx, 'WORLD_SURFACE_WG', () => {
  const r = ctx.random, pos = [ctx.minX, 90, ctx.minZ], rot = randomRotation(r), out = [];
  if (r.nextDouble() < 0.5) {
    const depth = r.nextIntBound(8) + 4;
    out.push(new IglooPiece(ctx, 'bottom', pos, rot, depth * 3));
    for (let i = 0; i < depth - 1; i++) out.push(new IglooPiece(ctx, 'middle', pos, rot, i * 3));
  }
  out.push(new IglooPiece(ctx, 'top', pos, rot, 0));
  return out;
});

// shipwreck
const SW = s => s.split(' ').map(n => 'minecraft:shipwreck/' + n);
const SHIPWRECK_BEACHED = SW('with_mast sideways_full sideways_fronthalf sideways_backhalf rightsideup_full rightsideup_fronthalf rightsideup_backhalf with_mast_degraded rightsideup_full_degraded rightsideup_fronthalf_degraded rightsideup_backhalf_degraded');
const SHIPWRECK_OCEAN = SW('with_mast upsidedown_full upsidedown_fronthalf upsidedown_backhalf sideways_full sideways_fronthalf sideways_backhalf rightsideup_full rightsideup_fronthalf rightsideup_backhalf with_mast_degraded upsidedown_full_degraded upsidedown_fronthalf_degraded upsidedown_backhalf_degraded sideways_full_degraded sideways_fronthalf_degraded sideways_backhalf_degraded rightsideup_full_degraded rightsideup_fronthalf_degraded rightsideup_backhalf_degraded');
class ShipwreckPiece extends TemplatePiece {
  constructor(ctx, id, pos, rot, beached) { super('minecraft:shipwreck', 0, ctx, id, rot, M_NONE, [4, 0, 15], pos); this.isBeached = beached; this.heightAdjusted = false; }
  extra() { return { ...super.extra(), isBeached: +this.isBeached, Rot: ROT_NAMES[this.rot], height_adjusted: +this.heightAdjusted }; }
  tooBig() { return this.size[0] > 32 || this.size[1] > 32; }
  adjustHeight(y) { this.heightAdjusted = true; this.tpos[1] = y; }
}
export const shipwreck = (ctx, def) => {
  const beached = !!def.is_beached;
  return onTopOfChunkCenter(ctx, beached ? 'WORLD_SURFACE_WG' : 'OCEAN_FLOOR_WG', () => {
    const r = ctx.random, rot = randomRotation(r);
    const list = beached ? SHIPWRECK_BEACHED : SHIPWRECK_OCEAN;
    const p = new ShipwreckPiece(ctx, list[r.nextIntBound(list.length)], [ctx.minX, 90, ctx.minZ], rot, beached);
    if (p.tooBig()) {
      const b = p.bb;
      const h = beached ? ctx.lowestY(b.minX, b.minZ, b.xSpan, b.zSpan) - (p.size[1] / 2 | 0) - r.nextIntBound(3)
        : ctx.meanFirstOccupied(b.minX, b.xSpan, b.minZ, b.zSpan);
      p.adjustHeight(h);
    }
    return [p];
  });
};

// ocean ruins
const UR = (pre, nums) => nums.map(n => `minecraft:underwater_ruin/${pre}${n}`);
const RUINS = {
  warm: UR('warm_', [1, 2, 3, 4, 5, 6, 7, 8]), bigWarm: UR('big_warm_', [4, 5, 6, 7]),
  brick: UR('brick_', [1, 2, 3, 4, 5, 6, 7, 8]), cracked: UR('cracked_', [1, 2, 3, 4, 5, 6, 7, 8]), mossy: UR('mossy_', [1, 2, 3, 4, 5, 6, 7, 8]),
  bigBrick: UR('big_brick_', [1, 2, 3, 8]), bigMossy: UR('big_mossy_', [1, 2, 3, 8]), bigCracked: UR('big_cracked_', [1, 2, 3, 8]),
};
class OceanRuinPiece extends TemplatePiece {
  constructor(ctx, id, pos, rot, integrity, temp, large) {
    super('minecraft:orp', 0, ctx, id, rot, M_NONE, [0, 0, 0], pos);
    this.integrity = f32(integrity); this.biomeType = temp; this.isLarge = large;
  }
  extra() { return { ...super.extra(), Rot: ROT_NAMES[this.rot], Integrity: this.integrity, BiomeType: this.biomeType.toUpperCase(), IsLarge: +this.isLarge }; }
}
export const ocean_ruin = (ctx, def) => onTopOfChunkCenter(ctx, 'OCEAN_FLOOR_WG', () => {
  const r = ctx.random, temp = def.biome_temp, pieces = [];
  const pos = [ctx.minX, 90, ctx.minZ], rot = randomRotation(r);
  const addPiece = (p, rt, large, integ) => {
    if (temp === 'cold') {
      const b = large ? RUINS.bigBrick : RUINS.brick, c = large ? RUINS.bigCracked : RUINS.cracked, m = large ? RUINS.bigMossy : RUINS.mossy;
      const i = r.nextIntBound(b.length);
      pieces.push(new OceanRuinPiece(ctx, b[i], p, rt, integ, temp, large));
      pieces.push(new OceanRuinPiece(ctx, c[i], p, rt, 0.7, temp, large));
      pieces.push(new OceanRuinPiece(ctx, m[i], p, rt, 0.5, temp, large));
    } else {
      const l = large ? RUINS.bigWarm : RUINS.warm;
      pieces.push(new OceanRuinPiece(ctx, l[r.nextIntBound(l.length)], p, rt, integ, temp, large));
    }
  };
  const isLarge = r.nextFloat() <= f32(def.large_probability);
  addPiece(pos, rot, isLarge, isLarge ? 0.9 : 0.8);
  if (isLarge && r.nextFloat() <= f32(def.cluster_probability)) {
    const parent = [pos[0], 90, pos[2]];
    const pc = transformPos(15, 0, 15, M_NONE, rot, 0, 0); pc[0] += parent[0]; pc[1] += parent[1]; pc[2] += parent[2];
    const parentBB = BB.fromCorners(parent, pc);
    const o = [Math.min(parent[0], pc[0]), parent[1], Math.min(parent[2], pc[2])];
    const n = (a, b) => nextIntMth(r, a, b);
    const all = [];
    const at = (dx, dz) => all.push([o[0] + dx, o[1], o[2] + dz]);
    { const a = -16 + n(1, 8), b = 16 + n(1, 7); at(a, b); }
    { const a = -16 + n(1, 8), b = n(1, 7); at(a, b); }
    { const a = -16 + n(1, 8), b = -16 + n(4, 8); at(a, b); }
    { const a = n(1, 7), b = 16 + n(1, 7); at(a, b); }
    { const a = n(1, 7), b = -16 + n(4, 6); at(a, b); }
    { const a = 16 + n(1, 7), b = 16 + n(3, 8); at(a, b); }
    { const a = 16 + n(1, 7), b = n(1, 7); at(a, b); }
    { const a = 16 + n(1, 7), b = -16 + n(4, 8); at(a, b); }
    const count = n(4, 8);
    for (let i = 0; i < count; i++) {
      if (!all.length) continue;
      const p = all.splice(r.nextIntBound(all.length), 1)[0];
      const nr = randomRotation(r);
      const nc = transformPos(5, 0, 6, M_NONE, nr, 0, 0); nc[0] += p[0]; nc[1] += p[1]; nc[2] += p[2];
      if (!BB.fromCorners(p, nc).intersects(parentBB)) addPiece(p, nr, false, 0.8);
    }
  }
  return pieces;
});

// ruined portals
const PORTALS = Array.from({ length: 10 }, (_, i) => `minecraft:ruined_portal/portal_${i + 1}`);
const GIANT_PORTALS = [1, 2, 3].map(i => `minecraft:ruined_portal/giant_portal_${i}`);
class RuinedPortalPiece extends TemplatePiece {
  constructor(ctx, id, pos, placement, props, rot, mirror, pivot) {
    super('minecraft:rupo', 0, ctx, id, rot, mirror, pivot, pos);
    this.placement = placement; this.props = props;
  }
  extra() {
    const p = this.props;
    return { ...super.extra(), Rotation: ROT_NAMES[this.rot], Mirror: MIRROR_NAMES[this.mirrorT], VerticalPlacement: this.placement,
      Properties: { cold: +p.cold, mossiness: f32(p.mossiness), air_pocket: +p.airPocket, overgrown: +p.overgrown, vines: +p.vines, replace_with_blackstone: +p.replaceWithBlackstone } };
  }
}
export function ruined_portal(ctx, def) {
  const r = ctx.random, setups = def.setups;
  let setup = null;
  if (setups.length > 1) {
    let total = 0; for (const s of setups) total = f32(total + f32(s.weight));
    let pick = r.nextFloat();
    for (const s of setups) { pick = f32(pick - f32(f32(s.weight) / total)); if (pick < 0) { setup = s; break; } }
  } else setup = setups[0];
  if (!setup) throw new Error('ruined portal setup');
  const app = f32(setup.air_pocket_probability);
  const airPocket = app === 0 ? false : app === 1 ? true : r.nextFloat() < app;
  const id = r.nextFloat() < f32(0.05) ? GIANT_PORTALS[r.nextIntBound(GIANT_PORTALS.length)] : PORTALS[r.nextIntBound(PORTALS.length)];
  const t = ctx.templates(id), size = [...t.size].map(Number);
  const rot = r.nextIntBound(4);
  const mirror = r.nextFloat() < 0.5 ? M_NONE : M_FRONT_BACK;
  const pivot = [size[0] / 2 | 0, 0, size[2] / 2 | 0];
  const base = [ctx.minX, 0, ctx.minZ];
  const box = templateBB(base, rot, pivot, mirror, size);
  const c = box.center();
  const placement = setup.placement;
  const surfaceY = ctx.baseHeight(c[0], c[2], placement === 'on_ocean_floor' ? 'OCEAN_FLOOR_WG' : 'WORLD_SURFACE_WG') - 1;
  const y = findSuitableY(ctx, r, placement, airPocket, surfaceY, box.ySpan, box);
  const origin = [base[0], y, base[2]];
  return {
    pos: origin,
    info: { template: id },   // locate.js: giant portals
    pieces: () => {
      const biome = ctx.biomeAt(origin[0] >> 2, origin[1] >> 2, origin[2] >> 2);
      const props = { cold: !!setup.can_be_cold && coldEnoughToSnow(ctx.loader, biome, origin, ctx.seaLevel), mossiness: setup.mossiness, airPocket,
        overgrown: !!setup.overgrown, vines: !!setup.vines, replaceWithBlackstone: !!setup.replace_with_blackstone };
      return [new RuinedPortalPiece(ctx, id, origin, placement, props, rot, mirror, pivot)];
    },
  };
}
function findSuitableY(ctx, r, placement, airPocket, surfaceY, ySpan, box) {
  const minY = ctx.minY + 15;
  const within = (lo, hi) => (lo < hi ? randomBetweenInclusive(r, lo, hi) : hi);
  let y;
  if (placement === 'in_nether') {
    if (airPocket) y = randomBetweenInclusive(r, 32, 100);
    else if (r.nextFloat() < 0.5) y = randomBetweenInclusive(r, 27, 29);
    else y = randomBetweenInclusive(r, 29, 100);
  } else if (placement === 'in_mountain') y = within(70, surfaceY - ySpan);
  else if (placement === 'underground') y = within(minY, surfaceY - ySpan);
  else if (placement === 'partly_buried') y = surfaceY - ySpan + randomBetweenInclusive(r, 2, 8);
  else y = surfaceY;
  const cols = [[box.minX, box.minZ], [box.maxX, box.minZ], [box.minX, box.maxZ], [box.maxX, box.maxZ]].map(([x, z]) => ctx.column(x, z));
  const oceanFloor = placement === 'on_ocean_floor';
  for (; y > minY; y--) {
    let n = 0;
    for (const col of cols) {
      const i = y - ctx.minY, s = i >= 0 && i < col.length ? col[i] : 0;   // NoiseColumn.getBlock: air outside the column
      if (oceanFloor ? s === 1 : s !== 0) { if (++n === 3) return y; }
    }
  }
  return y;
}

// ---------------------------------------------------------------- ocean monument (OceanMonumentStructure; the stored start holds only the building piece)
export class MonumentBuilding extends Piece {
  constructor(west, north, dir) { super('minecraft:omb', 0, new BB(west, 39, north, west + 57, 61, north + 57)); this.setOrientation(dir); }
}
export function monument(ctx) {
  const x = ctx.minX + 9, z = ctx.minZ + 9, y = ctx.seaLevel, R = 29;
  const req = ctx.tags.biomeSet('#minecraft:required_ocean_monument_surrounding');
  for (let qz = (z - R) >> 2; qz <= (z + R) >> 2; qz++) for (let qx = (x - R) >> 2; qx <= (x + R) >> 2; qx++)
    for (let qy = (y - R) >> 2; qy <= (y + R) >> 2; qy++) if (!req.has(ctx.biomeAt(qx, qy, qz))) return null;
  return onTopOfChunkCenter(ctx, 'OCEAN_FLOOR_WG', () => {
    const r = ctx.random;
    const p = new MonumentBuilding(ctx.minX - 29, ctx.minZ - 29, randomHorizontal(r));
    p.random = r;   // the building's room layout continues from here (place.js)
    return [p];
  });
}
