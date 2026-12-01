// BlockState.rotate / mirror for structure placement, on canonical state strings "minecraft:name[k=v,...]" (sorted keys).
// Covers the property conventions vanilla blocks use: facing, axis, rotation (16), horizontal connection booleans/enums,
// stairs shape, rails, door hinge, chest type, jigsaw/crafter orientation. Blocks without these properties are unchanged.
import { R_NONE, R_CW90, R_180, R_CCW90, M_NONE, M_LEFT_RIGHT, M_FRONT_BACK, DIR_BY_NAME, DIR_NAMES, rotateDir, mirrorDir } from './util.js';
import { defaultState } from '../block-defaults.js';

export function parseState(s) {
  const i = s.indexOf('[');
  const name = i < 0 ? s : s.slice(0, i), props = {};
  if (i >= 0) for (const kv of s.slice(i + 1, -1).split(',')) { const [k, v] = kv.split('='); props[k] = v; }
  return { name, props };
}
export function stateString(name, props) {
  const keys = Object.keys(props).sort();
  return keys.length ? `${name}[${keys.map(k => k + '=' + props[k]).join(',')}]` : name;
}
// NbtUtils.readBlockState-like: palette entry / processor output → canonical string with all default properties filled in
export function canonical(entry) {
  if (typeof entry === 'string') {
    const { name, props } = parseState(entry.includes(':') || entry.startsWith('[') ? entry : 'minecraft:' + entry);
    return withDefaults(name, props);
  }
  const name = entry.Name ?? entry.id ?? entry.name ?? entry[''];
  return withDefaults(name.includes(':') ? name : 'minecraft:' + name, entry.Properties ?? entry.properties ?? {});
}
const defCache = new Map();
function withDefaults(name, props) {
  let d = defCache.get(name);
  if (d === undefined) { d = parseState(defaultState(name)).props; defCache.set(name, d); }
  return stateString(name, { ...d, ...Object.fromEntries(Object.entries(props).map(([k, v]) => [k, String(v)])) });
}

const HORIZ = ['north', 'east', 'south', 'west'];
const rotName = (rot, n) => DIR_NAMES[rotateDir(rot, DIR_BY_NAME[n])];
const mirName = (m, n) => DIR_NAMES[mirrorDir(m, DIR_BY_NAME[n])];
// Mirror.getRotation(direction)
const mirrorRotation = (m, dirName) => {
  if (m === M_LEFT_RIGHT && (dirName === 'north' || dirName === 'south')) return R_180;
  if (m === M_FRONT_BACK && (dirName === 'east' || dirName === 'west')) return R_180;
  return R_NONE;
};
const RAIL_ROT = {
  [R_180]: { ascending_east: 'ascending_west', ascending_west: 'ascending_east', ascending_north: 'ascending_south', ascending_south: 'ascending_north',
    south_east: 'north_west', south_west: 'north_east', north_west: 'south_east', north_east: 'south_west' },
  [R_CCW90]: { north_south: 'east_west', east_west: 'north_south', ascending_east: 'ascending_north', ascending_west: 'ascending_south',
    ascending_north: 'ascending_west', ascending_south: 'ascending_east', south_east: 'north_east', south_west: 'south_east', north_west: 'south_west', north_east: 'north_west' },
  [R_CW90]: { north_south: 'east_west', east_west: 'north_south', ascending_east: 'ascending_south', ascending_west: 'ascending_north',
    ascending_north: 'ascending_east', ascending_south: 'ascending_west', south_east: 'south_west', south_west: 'north_west', north_west: 'north_east', north_east: 'south_east' },
};
const RAIL_MIRROR = {
  [M_LEFT_RIGHT]: { ascending_north: 'ascending_south', ascending_south: 'ascending_north', south_east: 'north_east', south_west: 'north_west', north_west: 'south_west', north_east: 'south_east' },
  [M_FRONT_BACK]: { ascending_east: 'ascending_west', ascending_west: 'ascending_east', south_east: 'south_west', south_west: 'south_east', north_west: 'north_east', north_east: 'north_west' },
};
const FLIP_SHAPE = { inner_left: 'inner_right', inner_right: 'inner_left', outer_left: 'outer_right', outer_right: 'outer_left' };

function rotateProps(name, p, rot) {
  if (rot === R_NONE) return p;
  const q = { ...p };
  if (q.facing && HORIZ.includes(q.facing)) q.facing = rotName(rot, q.facing);
  if (q.orientation) { const [a, b] = q.orientation.split('_'); q.orientation = rotName(rot, a) + '_' + rotName(rot, b); }
  if (q.axis && (rot === R_CW90 || rot === R_CCW90)) q.axis = q.axis === 'x' ? 'z' : q.axis === 'z' ? 'x' : q.axis;
  if (q.rotation !== undefined && /^\d+$/.test(q.rotation)) q.rotation = String((Number(q.rotation) + rot * 4) % 16);
  if (HORIZ.every(k => q[k] !== undefined)) for (const k of HORIZ) q[rotName(rot, k)] = p[k];
  if (q.shape && /rail/.test(name)) q.shape = RAIL_ROT[rot][q.shape] ?? q.shape;
  return q;
}
function mirrorProps(name, p, m) {
  if (m === M_NONE) return p;
  let q = { ...p };
  if (/_stairs$/.test(name) && q.facing) {
    const fz = q.facing === 'north' || q.facing === 'south', fx = q.facing === 'east' || q.facing === 'west';
    if ((m === M_LEFT_RIGHT && fz) || (m === M_FRONT_BACK && fx)) { q = rotateProps(name, q, R_180); if (FLIP_SHAPE[q.shape]) q.shape = FLIP_SHAPE[q.shape]; return q; }
    return q;
  }
  if (/_door$/.test(name) && q.facing) { q = rotateProps(name, q, mirrorRotation(m, q.facing)); q.hinge = q.hinge === 'left' ? 'right' : 'left'; return q; }
  if ((name === 'minecraft:chest' || name === 'minecraft:trapped_chest') && q.facing) return rotateProps(name, q, mirrorRotation(m, q.facing));   // 26.x: type kept
  if (q.facing && HORIZ.includes(q.facing)) q.facing = mirName(m, q.facing);
  if (q.orientation) { const [a, b] = q.orientation.split('_'); q.orientation = mirName(m, a) + '_' + mirName(m, b); }
  if (q.rotation !== undefined && /^\d+$/.test(q.rotation)) {   // Mirror.mirror(rotation, 16)
    const r = Number(q.rotation), half = 8, rr = r > half ? r - 16 : r;
    q.rotation = String(m === M_LEFT_RIGHT ? ((half - rr) % 16 + 16) % 16 : ((16 - rr) % 16 + 16) % 16);
  }
  if (HORIZ.every(k => q[k] !== undefined)) {
    if (m === M_LEFT_RIGHT) { q.north = p.south; q.south = p.north; } else { q.east = p.west; q.west = p.east; }
  }
  if (q.shape && /rail/.test(name)) q.shape = RAIL_MIRROR[m][q.shape] ?? q.shape;
  return q;
}
const cache = new Map();
// state.mirror(mirror).rotate(rotation) as StructureTemplate.placeInWorld applies it
export function transformState(s, mirror, rot) {
  if (mirror === M_NONE && rot === R_NONE) return s;
  const key = s + '|' + mirror + rot;
  let r = cache.get(key);
  if (r === undefined) {
    const { name, props } = parseState(s);
    r = stateString(name, rotateProps(name, mirrorProps(name, props, mirror), rot));
    cache.set(key, r);
  }
  return r;
}
export const blockOf = s => { const i = s.indexOf('['); return i < 0 ? s : s.slice(0, i); };
