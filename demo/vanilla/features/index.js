// Feature compiler: configured feature JSON (worldgen/feature, 26.x: config inline) → place(L, r, x, y, z) → boolean,
// plus the shared compile context K used by all feature modules.

import { createBlocks, DIRS, UP } from './blocks.js';
import { createSurvival } from './survive.js';
import { CLASSES } from './block-info.js';
import { compilePlaced, sortFeatures } from './placement.js';
import { biomeClimate } from '../surface.js';
import { FEATURES as BASIC } from './basic.js';
import { FEATURES as TREES } from './trees.js';
import { FEATURES as TERRAIN } from './terrain.js';
import { FEATURES as VEG } from './vegetation.js';
import { FEATURES as CAVE } from './cave.js';
import { FEATURES as DRIP } from './dripstone.js';
import { FEATURES as ICE } from './ice.js';
import { FEATURES as TPL } from './templates.js';
import { FEATURES as NETHER } from './nether.js';
import { FEATURES as END } from './end.js';
import { STATES } from '../surface.js';
import { createShapes } from './shapes.js';
import { flatLayers } from '../flat.js';

const FEATURES = { ...BASIC, ...TREES, ...TERRAIN, ...VEG, ...CAVE, ...DRIP, ...ICE, ...TPL, ...NETHER, ...END };
/** Every feature type this port places (version.js SUPPORTED_FEATURE_TYPES must list the same; feature-types-test.mjs). */
export const FEATURE_TYPES = Object.keys(FEATURES);

import { OVERWORLD_GEN } from './providers.js';
import { worldgenVersion, atLeast, isLegacyWorldgen } from '../version.js';
import { LEGACY_FEATURES } from '../legacy/features.js';
import { resPath } from '../ids.js';

// gen: WorldGenerationContext {minY, height, seaLevel} for vertical anchors (OVERWORLD_GEN by default)
// version: the game version whose feature code applies (default: the one the last createGenerator detected, version.js)
export function createFeatureContext(loader, biomeSource, { seaLevel = 63, worldSeed = 0n, gen = OVERWORLD_GEN, genDepth = 384, version = worldgenVersion() } = {}) {
  const B = createBlocks(loader);
  const memoMap = new Map();
  const K = {
    B, loader, gen, genDepth, seaLevel, version, v264: atLeast(version, '26.4'), legacy: isLegacyWorldgen(version),   // genDepth: ChunkGenerator.getGenDepth (noise settings height)
    memo(key, fn) { let v = memoMap.get(key); if (v === undefined) { v = fn(); memoMap.set(key, v); } return v; },
    missing: new Map(),
    worldSeed,
    templatePlacer: null,
    stateName: id => STATES.names[id],
    stateId: s => STATES.id(s),
  };
  K.canSurvive = createSurvival(B);
  K.blockClass = id => CLASSES[B.blockName(id).slice(10)] ?? '';
  K.compileFeature = j => {
    if (typeof j === 'string') {
      const id = j.includes(':') ? j : 'minecraft:' + j;
      return K.memo('cf:' + id, () => {
        let fn = null;
        const f = (L, r, x, y, z) => (fn ?? (fn = compileJson(K.loader.json(resPath(id, 'worldgen/feature')), id)))(L, r, x, y, z);
        return f;
      });
    }
    return compileJson(j, null);
  };
  function compileJson(j, id) {
    const t = j.type.replace('minecraft:', '');
    const factory = (K.legacy && LEGACY_FEATURES[t]) || FEATURES[t];   // before 26.3 some types had code of their own (legacy/features.js)
    if (!factory) {
      K.missing.set(t, (K.missing.get(t) ?? 0) + 1);
      return () => false;
    }
    const fn = factory(K, j, id);
    fn.typeName = t;
    return fn;
  }
  K.compilePlaced = j => compilePlaced(K, j);
  const shapes = createShapes(K);
  K.updateShape = shapes.updateShape;
  K.updateShapeAtEdge = shapes.updateShapeAtEdge;

  // ---- biome data
  const names = biomeSource.names;
  const biomeJson = names.map(n => loader.json(resPath(n, 'worldgen/biome')));
  const climates = biomeJson.map(j => biomeClimate(j));
  const hasPrecip = biomeJson.map(j => j.has_precipitation !== false);
  const featureSets = biomeJson.map(j => new Set(j.features.flat().map(f => f.includes(':') ? f : 'minecraft:' + f)));
  K.biomeHasFeature = (biome, placedId) => featureSets[biome].has(placedId);
  K.biomeFeatures = biomeJson.map(j => j.features.map(s => s.map(f => f.includes(':') ? f : 'minecraft:' + f)));
  if (loader.flat && biomeSource.fixedId != null) flatFeatures(K, loader, biomeSource.fixedId, featureSets);
  // FeatureSorter runs over the biome source's possible biomes: a single-biome world has only its own biome's features, so
  // their order (and with it each feature's decoration seed) differs from the normal world's
  // (before 26.3 the biomes go in their own table's order: legacy versions' ids follow the 26.3 table)
  K.featureOrder = sortFeatures(biomeSource.fixedId != null ? [K.biomeFeatures[biomeSource.fixedId]]
    : K.legacy && biomeSource.possibleOrder ? biomeSource.possibleOrder().map(b => K.biomeFeatures[b]) : K.biomeFeatures);
  const fr = Math.fround;
  const warmEnoughToRain = (biome, x, y, z) => climates[biome].temperature(x, y, z, seaLevel) >= fr(0.15);
  const SNOW = B.state('minecraft:snow');
  K.shouldFreeze = (L, biome, x, y, z, checkNeighbours = false) => {
    if (warmEnoughToRain(biome, x, y, z)) return false;
    if (y < L.minY || y >= L.maxY) return false;
    const s = L.getBlock(x, y, z);
    if (!(B.isWaterFluid(s) && B.is(s, 'water'))) return false;   // water fluid in a LiquidBlock
    if (!checkNeighbours) return true;
    const w = (a, c) => B.isWaterFluid(L.getBlock(a, y, c));
    return !(w(x - 1, z) && w(x + 1, z) && w(x, z - 1) && w(x, z + 1));
  };
  K.shouldSnow = (L, biome, x, y, z) => {
    if (!hasPrecip[biome] || warmEnoughToRain(biome, x, y, z)) return false;
    if (y < L.minY || y >= L.maxY) return false;
    const s = L.getBlock(x, y, z);
    return (B.isAir(s) || B.is(s, 'snow')) && K.canSurvive(L, SNOW, x, y, z);
  };

  // ---- shared placement helpers
  K.markAboveForPostProcessing = (L, x, y, z) => {
    for (let i = 1; i <= 2; i++) { if (B.isAir(L.getBlock(x, y + i, z))) return; L.markPost(x, y + i, z); }
  };
  K.copyWaterloggedFrom = (L, x, y, z, s) => B.hasProp(s, 'waterlogged') ? B.with(s, 'waterlogged', B.isWaterFluid(L.getBlock(x, y, z)) ? 'true' : 'false') : s;
  K.placeDoublePlant = (L, s, x, y, z, flags) => {
    L.setBlock(x, y, z, K.copyWaterloggedFrom(L, x, y, z, B.with(s, 'half', 'lower')), flags);
    L.setBlock(x, y + 1, z, K.copyWaterloggedFrom(L, x, y + 1, z, B.with(s, 'half', 'upper')), flags);
  };
  K.placeMossyCarpet = (L, x, y, z, r, flags) => {
    // simplified MossyCarpetBlock.placeAt (sides from attachable neighbours; topper with 50% sides)
    const base = B.state('minecraft:pale_moss_carpet');
    const updated = (s, px, py, pz, createSides) => {
      createSides = createSides || B.prop(s, 'bottom') === 'true';
      let above = -1, below = -1;
      for (const [d, p] of [[2, 'north'], [5, 'east'], [3, 'south'], [4, 'west']]) {
        const n = L.getBlock(px + DIRS[d][0], py, pz + DIRS[d][2]);
        const sup = B.sturdy(n, d ^ 1, 0) || B.collisionFull(n, d ^ 1);
        let side = sup ? (createSides ? 'low' : B.prop(s, p)) : 'none';
        if (side === 'low') {
          if (above < 0) above = L.getBlock(px, py + 1, pz);
          if (B.is(above, 'pale_moss_carpet') && B.prop(above, p) !== 'none' && B.prop(above, 'bottom') !== 'true') side = 'tall';
          if (B.prop(s, 'bottom') !== 'true') {
            if (below < 0) below = L.getBlock(px, py - 1, pz);
            if (B.is(below, 'pale_moss_carpet') && B.prop(below, p) === 'none') side = 'none';
          }
        }
        s = B.with(s, p, side);
      }
      return s;
    };
    const adj = updated(base, x, y, z, true);
    L.setBlock(x, y, z, adj, flags);
    // topper
    const prev = L.getBlock(x, y + 1, z), isCarpet = B.is(prev, 'pale_moss_carpet');
    let top = 0;
    if ((!isCarpet || B.prop(prev, 'bottom') !== 'true') && (isCarpet || B.replaceable(prev))) {
      let t = updated(B.with(base, 'bottom', 'false'), x, y + 1, z, true);
      for (const p of ['north', 'east', 'south', 'west']) if (B.prop(t, p) !== 'none' && !r.nextBoolean()) t = B.with(t, p, 'none');
      const hasFaces = ['north', 'east', 'south', 'west'].some(p => B.prop(t, p) !== 'none');
      if (hasFaces && t !== prev) top = t;
    }
    if (top) {
      L.setBlock(x, y + 1, z, top, flags);
      L.setBlock(x, y, z, updated(adj, x, y, z, true), flags);
    }
  };
  return K;
}

// A superflat world's one biome decorates with FlatLevelGeneratorSettings.adjustGenerationSettings's list: the two lava lakes
// (`lakes`), the biome's own features but its structure steps (`features`; its lakes step too when `lakes`), and a fill_layer
// feature for each layer that doesn't block motion (laid over the terrain where it is air). The biome filter checks this list.
const LAKES = 1, UNDERGROUND_STRUCTURES = 3, SURFACE_STRUCTURES = 4, TOP_LAYER = 10;
function flatFeatures(K, loader, b, featureSets) {
  const s = loader.flat, own = K.biomeFeatures[b], steps = [];
  const add = (step, id) => { while (steps.length <= step) steps.push([]); steps[step].push(id); };
  if (s.lakes) for (const id of ['minecraft:lake_lava_underground', 'minecraft:lake_lava_surface']) add(LAKES, id);
  if (s.features) own.forEach((list, step) => {
    if (step === UNDERGROUND_STRUCTURES || step === SURFACE_STRUCTURES || (s.lakes && step === LAKES)) return;
    for (const id of list) add(step, id);
  });
  for (const { height, state } of flatLayers(loader, s).fill) {
    const id = `seedcraft:fill_layer_${height}`;
    K.memo('pf:' + id, () => ({ id, feature: null, typeName: 'fill_layer', place: (L, r, x, y, z) => {   // FillLayerFeature, at the chunk's origin
      const fy = L.minY + height;
      for (let dx = 0; dx < 16; dx++) for (let dz = 0; dz < 16; dz++) if (K.B.isAir(L.getBlock(x + dx, fy, z + dz))) L.setBlock(x + dx, fy, z + dz, state, 2);
      return true;
    } }));
    add(TOP_LAYER, id);
  }
  K.biomeFeatures[b] = steps;
  featureSets[b] = new Set(steps.flat());
}
