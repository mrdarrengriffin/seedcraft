// Block-state model for the features stage: properties, behaviour flags (from the game's state caches, block-info.js),
// fluid states and block tags (data/minecraft/tags/block). All lookups are by STATES id (surface.js registry).
//
//   const B = createBlocks(loader);
//   B.base(id) → block index; B.blockName(id) → "minecraft:oak_log"; B.is(id, 'oak_log')
//   B.prop(id, 'axis') → 'y'; B.with(id, 'axis', 'x') → id; B.state('minecraft:vine[east=true]') → id
//   B.isAir(id), B.replaceable(id), B.solid(id) (legacy isSolid), B.solidRender(id), B.fullCollision(id)
//   B.sturdy(id, dir, type)    dir 0..5 = D,U,N,S,W,E; type 0 FULL, 1 CENTER, 2 RIGID
//   B.fluid(id) → 0 none, 1 water source, 2 flowing water, 3 lava source, 4 flowing lava;  B.fluidAmount(id)
//   B.tag('minecraft:logs') → (id) => bool  (memoised per tag)

import { STATES } from '../surface.js';
import { INFO } from './block-info.js';
import { defaultState } from '../block-defaults.js';
import { resPath } from '../ids.js';
import { CODE_TAGS as LEGACY_CODE_TAGS } from '../legacy/code-tags.js';

export const DIRS = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];   // Direction.values()
export const DOWN = 0, UP = 1, NORTH = 2, SOUTH = 3, WEST = 4, EAST = 5;
export const DIR_NAMES = ['down', 'up', 'north', 'south', 'west', 'east'];
export const OPPOSITE = [1, 0, 3, 2, 5, 4];
export const HORIZONTAL = [NORTH, EAST, SOUTH, WEST];   // Direction.Plane.HORIZONTAL order
export const CLOCKWISE = { [NORTH]: EAST, [EAST]: SOUTH, [SOUTH]: WEST, [WEST]: NORTH };
export const COUNTER_CLOCKWISE = { [NORTH]: WEST, [WEST]: SOUTH, [SOUTH]: EAST, [EAST]: NORTH };
export const dirByName = n => DIR_NAMES.indexOf(n);

const F_AIR = 1, F_REPL = 2, F_SOLID = 4, F_RENDER = 8, F_FULL = 16, F_BE = 32, F_LIQUID = 64, F_UPFULL = 128, F_UPANY = 256;

export function createBlocks(loader) {
  const blockNames = Object.keys(INFO).map(n => 'minecraft:' + n);
  const blockIndex = new Map(blockNames.map((n, i) => [n, i]));
  // per-id caches (grown lazily as STATES gets new ids)
  const baseOf = [], propsOf = [], flagsOf = [], sturdyOf = [], fluidOf = [], amountOf = [];
  const withCache = new Map();

  function tupleFor(name, props) {
    let e = INFO[name.slice(10)];
    if (e === undefined) return '';
    if (typeof e === 'string' && e.startsWith('=')) e = INFO[e.slice(1)];
    if (typeof e === 'string') return e;
    const [keys, table] = e;
    return table[keys.map(k => props[k]).join(',')] ?? '';
  }
  function compute(id) {
    const full = STATES.names[id];
    const i = full.indexOf('[');
    const name = i < 0 ? full : full.slice(0, i);
    const props = {};
    if (i >= 0) for (const kv of full.slice(i + 1, -1).split(',')) { const j = kv.indexOf('='); props[kv.slice(0, j)] = kv.slice(j + 1); }
    let b = blockIndex.get(name);
    if (b === undefined) { b = blockNames.length; blockNames.push(name); blockIndex.set(name, b); }
    baseOf[id] = b; propsOf[id] = props;
    const [fl = '', st = '0'] = tupleFor(name, props).split(' ');
    let f = 0;
    for (const c of fl) f |= c === 'a' ? F_AIR : c === 'r' ? F_REPL : c === 's' ? F_SOLID : c === 'o' ? F_RENDER : c === 'c' ? F_FULL : c === 'e' ? F_BE : c === 'l' ? F_LIQUID : c === 'u' ? F_UPFULL : c === 'p' ? F_UPANY : 0;
    flagsOf[id] = f; sturdyOf[id] = parseInt(st, 36);
    let fluid = 0, amount = 0;
    if (name === 'minecraft:water' || name === 'minecraft:lava') {
      const lvl = +props.level, lava = name === 'minecraft:lava';
      if (lvl === 0) { fluid = lava ? 3 : 1; amount = 8; } else { fluid = lava ? 4 : 2; amount = lvl >= 8 ? 8 : 8 - lvl; }
    } else if (props.waterlogged === 'true' || name === 'minecraft:bubble_column' || name === 'minecraft:kelp' || name === 'minecraft:kelp_plant'
      || name === 'minecraft:seagrass' || name === 'minecraft:tall_seagrass') { fluid = 1; amount = 8; }
    fluidOf[id] = fluid; amountOf[id] = amount;
  }
  const ensure = id => { if (baseOf[id] === undefined) compute(id); };

  const B = {
    blockNames, blockIndex,
    state(name) { return STATES.id(name); },
    base(id) { ensure(id); return baseOf[id]; },
    blockName(id) { ensure(id); return blockNames[baseOf[id]]; },
    props(id) { ensure(id); return propsOf[id]; },
    prop(id, k) { ensure(id); return propsOf[id][k]; },
    hasProp(id, k) { ensure(id); return propsOf[id][k] !== undefined; },
    // BlockState.setValue (returns id unchanged if the block has no such property)
    with(id, k, v) {
      ensure(id);
      v = String(v);
      const p = propsOf[id];
      if (p[k] === undefined || p[k] === v) return id;
      const key = id + '|' + k + '|' + v;
      let r = withCache.get(key);
      if (r === undefined) {
        const np = { ...p, [k]: v };
        r = STATES.id(blockNames[baseOf[id]] + '[' + Object.keys(np).sort().map(x => x + '=' + np[x]).join(',') + ']');
        withCache.set(key, r);
      }
      return r;
    },
    defaultOf(id) { return STATES.id(B.blockName(id)); },
    is(id, name) { ensure(id); return blockNames[baseOf[id]] === (name.includes(':') ? name : 'minecraft:' + name); },
    isAir(id) { ensure(id); return (flagsOf[id] & F_AIR) !== 0; },
    replaceable(id) { ensure(id); return (flagsOf[id] & F_REPL) !== 0; },
    solid(id) { ensure(id); return (flagsOf[id] & F_SOLID) !== 0; },
    solidRender(id) { ensure(id); return (flagsOf[id] & F_RENDER) !== 0; },
    fullCollision(id) { ensure(id); return (flagsOf[id] & F_FULL) !== 0; },
    hasBlockEntity(id) { ensure(id); return (flagsOf[id] & F_BE) !== 0; },
    liquid(id) { ensure(id); return (flagsOf[id] & F_LIQUID) !== 0; },
    collisionUpAny(id) { ensure(id); return (flagsOf[id] & F_UPANY) !== 0; },
    sturdy(id, dir, type = 0) { ensure(id); return Math.floor(sturdyOf[id] / 2 ** (29 - (dir * 3 + type))) % 2 === 1; },
    collisionFull(id, dir) { ensure(id); return Math.floor(sturdyOf[id] / 2 ** (11 - dir)) % 2 === 1; },
    occlusionFull(id, dir) { ensure(id); return Math.floor(sturdyOf[id] / 2 ** (5 - dir)) % 2 === 1; },
    fluid(id) { ensure(id); return fluidOf[id]; },
    fluidAmount(id) { ensure(id); return amountOf[id]; },
    isWaterFluid(id) { ensure(id); const f = fluidOf[id]; return f === 1 || f === 2; },
    isLavaFluid(id) { ensure(id); const f = fluidOf[id]; return f === 3 || f === 4; },
    isWaterSource(id) { ensure(id); return fluidOf[id] === 1; },
    isLiquidBlock(id) { ensure(id); const n = blockNames[baseOf[id]]; return n === 'minecraft:water' || n === 'minecraft:lava'; },
    tag: null,
    tagSet: null,
  };

  // ---- block tags (resolved recursively; memoised as per-block-index Uint8Array)
  const tagSets = new Map();
  function tagSet(t) {
    t = t.replace(/^#/, ''); if (!t.includes(':')) t = 'minecraft:' + t;
    let s = tagSets.get(t);
    if (s) return s;
    s = new Set(); tagSets.set(t, s);
    let j;
    try { j = loader.json(resPath(t, 'tags/block')); } catch { j = { values: [] }; }
    for (let v of j.values) {
      const req = typeof v === 'object' ? v.required !== false : true; v = typeof v === 'object' ? v.id : v;
      if (v.startsWith('#')) for (const x of tagSet(v)) s.add(x); else s.add(v);
    }
    return s;
  }
  const tagFns = new Map();
  B.tagSet = tagSet;
  // Tags 26.3 made out of what older versions kept in code: data from before 26.3 doesn't have them, so they are worked out as
  // that code did (Heightmap's blocksMotion: legacy solid, but not cobweb or a bamboo sapling; the no-leaves one without leaves)
  const motion = id => B.solid(id) && !B.is(id, 'cobweb') && !B.is(id, 'bamboo_sapling');
  const CODE_TAGS = {
    'minecraft:blocks_motion_in_heightmap': motion,
    'minecraft:blocks_motion_in_heightmap_no_leaves': id => motion(id) && !/_leaves$/.test(B.blockName(id)),
    'minecraft:sculk_growth_inhibitors': id => B.is(id, 'sculk_sensor') || B.is(id, 'sculk_shrieker'),   // SculkBlock.canPlaceGrowth
  };
  const hasTagFile = t => { try { loader.json(`minecraft/tags/block/${t.slice(10)}.json`); return true; } catch { return false; } };
  B.tag = t => {
    let f = tagFns.get(t);
    if (!f && CODE_TAGS[t] && !hasTagFile(t)) { f = CODE_TAGS[t]; tagFns.set(t, f); }
    // before 26.1 more of these were code (legacy/code-tags.js: their blocks, as 26.1's tags put them)
    if (!f && LEGACY_CODE_TAGS[t.slice(10)] && !hasTagFile(t)) {
      const set = new Set();
      for (const v of LEGACY_CODE_TAGS[t.slice(10)]) { if (v.startsWith('#')) for (const x of tagSet(v)) set.add(x); else set.add(v); }
      f = id => set.has(B.blockName(id)); tagFns.set(t, f);
    }
    if (!f) {
      const set = tagSet(t), memo = [];
      f = id => { ensure(id); const b = baseOf[id]; let v = memo[b]; if (v === undefined) memo[b] = v = set.has(blockNames[b]); return v; };
      tagFns.set(t, f);
    }
    return f;
  };
  B.inTag = (id, t) => B.tag(t)(id);
  return B;
}

// Parse a BlockState JSON ({Name, Properties}, or {id, properties} as 26.3 writes it) or "name[k=v]" string into a STATES id
// (properties merged over the default state).
export function stateFromJson(s) {
  if (typeof s === 'string') return STATES.id(s.includes(':') || s.includes('[') ? s : 'minecraft:' + s);
  const n = s.Name ?? s.id, P = s.Properties ?? s.properties;
  const name = n.includes(':') ? n : 'minecraft:' + n;
  if (!P) return STATES.id(name);
  const def = defaultState(name), i = def.indexOf('[');
  const props = {};
  if (i >= 0) for (const kv of def.slice(i + 1, -1).split(',')) { const j = kv.indexOf('='); props[kv.slice(0, j)] = kv.slice(j + 1); }
  Object.assign(props, P);
  const keys = Object.keys(props).sort();
  return STATES.id(keys.length ? name + '[' + keys.map(k => k + '=' + props[k]).join(',') + ']' : name);
}
