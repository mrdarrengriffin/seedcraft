// BlockState.canSurvive for the blocks features place or test (would_survive), dispatched on the game's block class
// (block-info.js CLASSES). Support rules are the 26.x data-driven tags (supports_*) plus face-sturdiness from the state caches.
// Light-dependent rules (mushrooms, crops) are evaluated with the brightness model passed in (see decorate.js).

import { CLASSES } from './block-info.js';
import { DOWN, UP, NORTH, SOUTH, WEST, EAST, DIRS, OPPOSITE, dirByName, HORIZONTAL } from './blocks.js';

export function createSurvival(B) {
  const cache = new Map();   // block index → fn(L, id, x, y, z)
  const tag = t => B.tag('minecraft:' + t);
  const supportsVeg = tag('supports_vegetation');
  const vegetation = (t = supportsVeg) => (L, s, x, y, z) => t(L.getBlock(x, y - 1, z));
  const isWaterFluid = (L, x, y, z) => B.isWaterFluid(L.getBlock(x, y, z));
  // MultifaceBlock.canAttachTo(level, dirToNeighbour, neighbourPos, neighbourState)
  const canAttach = (L, d, x, y, z) => { const n = L.getBlock(x + DIRS[d][0], y + DIRS[d][1], z + DIRS[d][2]); return B.sturdy(n, OPPOSITE[d], 0) || B.collisionFull(n, OPPOSITE[d]); };
  const FACE_PROPS = ['down', 'up', 'north', 'south', 'west', 'east'];

  function forClass(name) {
    const chain = (CLASSES[name.slice(10)] ?? '').split(' ');
    const c = chain[0];
    const has = k => chain.includes(k);
    switch (c) {
      case 'MushroomBlock': {
        const over = tag('overrides_mushroom_light_requirement');
        return (L, s, x, y, z) => { const b = L.getBlock(x, y - 1, z); return over(b) || (L.rawBrightness(x, y, z) < 13 && B.solidRender(b)); };
      }
      case 'SugarCaneBlock': {
        const sup = tag('supports_sugar_cane'), adj = tag('supports_sugar_cane_adjacently');
        return (L, s, x, y, z) => {
          const b = L.getBlock(x, y - 1, z);
          if (B.is(b, 'sugar_cane')) return true;
          if (!sup(b)) return false;
          for (const d of HORIZONTAL) {
            const n = L.getBlock(x + DIRS[d][0], y - 1, z + DIRS[d][2]);
            if (B.isWaterFluid(n) || adj(n)) return true;   // fluid tag supports_sugar_cane_adjacently = #water
          }
          return false;
        };
      }
      case 'CactusBlock': {
        const sup = tag('supports_cactus');
        return (L, s, x, y, z) => {
          for (const d of HORIZONTAL) { const n = L.getBlock(x + DIRS[d][0], y, z + DIRS[d][2]); if (B.solid(n) || B.isLavaFluid(n)) return false; }
          const b = L.getBlock(x, y - 1, z);
          return (B.is(b, 'cactus') || sup(b)) && !B.liquid(L.getBlock(x, y + 1, z));
        };
      }
      case 'LeafLitterBlock': return (L, s, x, y, z) => B.sturdy(L.getBlock(x, y - 1, z), UP, 0);
      case 'DryVegetationBlock': case 'ShortDryGrassBlock': case 'TallDryGrassBlock': return vegetation(tag('supports_dry_vegetation'));
      case 'SeagrassBlock': {
        const no = tag('cannot_support_seagrass');
        return (L, s, x, y, z) => { const b = L.getBlock(x, y - 1, z); return B.sturdy(b, UP, 0) && !no(b); };
      }
      case 'TallSeagrassBlock': {
        const no = tag('cannot_support_seagrass');
        return (L, s, x, y, z) => {
          if (B.prop(s, 'half') === 'upper') { const b = L.getBlock(x, y - 1, z); return B.is(b, 'tall_seagrass') && B.prop(b, 'half') === 'lower'; }
          const b = L.getBlock(x, y - 1, z), here = L.getBlock(x, y, z);
          return B.sturdy(b, UP, 0) && !no(b) && B.isWaterFluid(here) && B.fluidAmount(here) === 8;
        };
      }
      case 'KelpBlock': case 'KelpPlantBlock': {
        const no = tag('cannot_support_kelp');
        return (L, s, x, y, z) => { const b = L.getBlock(x, y - 1, z); return !no(b) && (B.is(b, 'kelp') || B.is(b, 'kelp_plant') || B.sturdy(b, UP, 0)); };
      }
      case 'CaveVinesBlock': case 'CaveVinesPlantBlock': case 'WeepingVinesBlock': case 'WeepingVinesPlantBlock': {
        const head = c.startsWith('Cave') ? 'cave_vines' : 'weeping_vines';
        return (L, s, x, y, z) => { const b = L.getBlock(x, y + 1, z); return B.is(b, head) || B.is(b, head + '_plant') || B.sturdy(b, DOWN, 0); };
      }
      case 'TwistingVinesBlock': case 'TwistingVinesPlantBlock':
        return (L, s, x, y, z) => { const b = L.getBlock(x, y - 1, z); return B.is(b, 'twisting_vines') || B.is(b, 'twisting_vines_plant') || B.sturdy(b, UP, 0); };
      case 'SeaPickleBlock': return (L, s, x, y, z) => { const b = L.getBlock(x, y - 1, z); return B.collisionUpAny(b) || B.sturdy(b, UP, 0); };
      case 'LilyPadBlock': {
        const sup = tag('supports_lily_pad');
        return (L, s, x, y, z) => { const b = L.getBlock(x, y - 1, z); return (B.isWaterFluid(b) || sup(b)) && B.fluid(L.getBlock(x, y, z)) === 0; };
      }
      case 'CarpetBlock': return (L, s, x, y, z) => !B.isAir(L.getBlock(x, y - 1, z));
      case 'MossyCarpetBlock': return (L, s, x, y, z) => { const b = L.getBlock(x, y - 1, z); return B.prop(s, 'bottom') === 'true' ? !B.isAir(b) : B.is(b, 'pale_moss_carpet') && B.prop(b, 'bottom') === 'true'; };
      case 'SnowLayerBlock': {
        const no = tag('cannot_support_snow_layer'), over = tag('support_override_snow_layer');
        return (L, s, x, y, z) => {
          const b = L.getBlock(x, y - 1, z);
          if (no(b)) return false;
          return over(b) || B.collisionFull(b, UP) || (B.is(b, 'snow') && B.prop(b, 'layers') === '8');
        };
      }
      case 'MangrovePropaguleBlock': {
        const sup = tag('supports_mangrove_propagule'), hang = tag('supports_hanging_mangrove_propagule');
        return (L, s, x, y, z) => B.prop(s, 'hanging') === 'true' ? hang(L.getBlock(x, y + 1, z)) : sup(L.getBlock(x, y - 1, z));
      }
      case 'AzaleaBlock': return vegetation(tag('supports_azalea'));
      // NetherRootsBlock / NetherFungusBlock: their own supports_<block> tag; NetherSproutsBlock: supports_nether_sprouts
      case 'NetherRootsBlock': case 'NetherFungusBlock': case 'NetherSproutsBlock': return vegetation(tag('supports_' + name.slice(10)));
      case 'CactusFlowerBlock': {
        const over = tag('support_override_cactus_flower');
        return (L, s, x, y, z) => { const b = L.getBlock(x, y - 1, z); return over(b) || B.sturdy(b, UP, 1); };
      }
      case 'CropBlock': case 'CarrotBlock': case 'PotatoBlock': case 'BeetrootBlock': case 'TorchflowerCropBlock': {
        const sup = tag('supports_crops');
        return (L, s, x, y, z) => L.rawBrightness(x, y, z) >= 8 && sup(L.getBlock(x, y - 1, z));
      }
      case 'StemBlock': case 'AttachedStemBlock': {
        const sup = name.includes('melon') ? tag('supports_melon_stem') : tag('supports_pumpkin_stem');
        return vegetation(sup);
      }
      case 'CocoaBlock': {
        const sup = tag('supports_cocoa');
        return (L, s, x, y, z) => { const d = dirByName(B.prop(s, 'facing')); return sup(L.getBlock(x + DIRS[d][0], y + DIRS[d][1], z + DIRS[d][2])); };
      }
      case 'ShelfMushroomBlock': case 'BaseCoralWallFanBlock': case 'CoralWallFanBlock': case 'AmethystClusterBlock': case 'AbstractCrystalClusterBlock':
        return (L, s, x, y, z) => { const d = dirByName(B.prop(s, 'facing')), o = OPPOSITE[d]; return B.sturdy(L.getBlock(x + DIRS[o][0], y + DIRS[o][1], z + DIRS[o][2]), d, 0); };
      case 'CoralPlantBlock': case 'CoralFanBlock': case 'BaseCoralPlantTypeBlock': case 'BaseCoralPlantBlock': case 'BaseCoralFanBlock':
        return (L, s, x, y, z) => B.sturdy(L.getBlock(x, y - 1, z), UP, 0);
      case 'BambooStalkBlock': case 'BambooSaplingBlock': { const sup = tag('supports_bamboo'); return (L, s, x, y, z) => sup(L.getBlock(x, y - 1, z)); }
      case 'GlowLichenBlock': case 'SculkVeinBlock': case 'MultifaceBlock': case 'MultifaceSpreadeableBlock': case 'ResinClumpBlock':
        return (L, s, x, y, z) => {
          let any = false;
          for (let d = 0; d < 6; d++) if (B.prop(s, FACE_PROPS[d]) === 'true') { if (!canAttach(L, d, x, y, z)) return false; any = true; }
          return any;
        };
      case 'VineBlock':
        return (L, s, x, y, z) => {
          // hasFaces(getUpdatedState(state))
          let up = B.prop(s, 'up') === 'true' && canAttach(L, UP, x, y, z);
          if (up) return true;
          let above = -1;
          for (const d of HORIZONTAL) {
            const p = FACE_PROPS[d];
            if (B.prop(s, p) !== 'true') continue;
            let ok = canAttach(L, d, x, y, z);
            if (!ok) { if (above < 0) above = L.getBlock(x, y + 1, z); ok = B.is(above, 'vine') && B.prop(above, p) === 'true'; }
            if (ok) return true;
          }
          return false;
        };
      case 'HangingMossBlock': return (L, s, x, y, z) => canAttach(L, UP, x, y, z) || B.is(L.getBlock(x, y + 1, z), 'pale_hanging_moss');
      case 'HangingRootsBlock': return (L, s, x, y, z) => B.sturdy(L.getBlock(x, y + 1, z), DOWN, 0);
      case 'BigDripleafBlock': {
        const sup = tag('supports_big_dripleaf');
        return (L, s, x, y, z) => { const b = L.getBlock(x, y - 1, z); return B.is(b, 'big_dripleaf') || B.is(b, 'big_dripleaf_stem') || sup(b); };
      }
      case 'BigDripleafStemBlock': {
        const sup = tag('supports_big_dripleaf');
        return (L, s, x, y, z) => {
          const b = L.getBlock(x, y - 1, z), a = L.getBlock(x, y + 1, z);
          return (B.is(b, 'big_dripleaf_stem') || sup(b)) && (B.is(a, 'big_dripleaf_stem') || B.is(a, 'big_dripleaf'));
        };
      }
      case 'SmallDripleafBlock': {
        const sup = tag('supports_small_dripleaf');
        return (L, s, x, y, z) => {
          if (B.prop(s, 'half') === 'upper') { const b = L.getBlock(x, y - 1, z); return B.is(b, 'small_dripleaf') && B.prop(b, 'half') === 'lower'; }
          const b = L.getBlock(x, y - 1, z);
          return sup(b) || (B.isWaterSource(L.getBlock(x, y, z)) && supportsVeg(b));
        };
      }
      case 'PointedDripstoneBlock': case 'SulfurSpikeBlock': case 'SpeleothemBlock': {
        const self = name;
        return (L, s, x, y, z) => {
          const tip = dirByName(B.prop(s, 'vertical_direction') ?? B.prop(s, 'tip_direction')), o = OPPOSITE[tip];
          const bx = x + DIRS[o][0], by = y + DIRS[o][1], bz = z + DIRS[o][2], b = L.getBlock(bx, by, bz);
          return B.sturdy(b, tip, 0) || (B.blockName(b) === self && (B.prop(b, 'vertical_direction') ?? B.prop(b, 'tip_direction')) === (B.prop(s, 'vertical_direction') ?? B.prop(s, 'tip_direction')));
        };
      }
      case 'DoublePlantBlock': case 'TallFlowerBlock': case 'PitcherCropBlock':
        return (L, s, x, y, z) => {
          if (B.prop(s, 'half') === 'upper') { const b = L.getBlock(x, y - 1, z); return B.base(b) === B.base(s) && B.prop(b, 'half') === 'lower'; }
          return supportsVeg(L.getBlock(x, y - 1, z));
        };
      case 'SaplingBlock': case 'TallGrassBlock': case 'FlowerBlock': case 'EyeblossomBlock': case 'SweetBerryBushBlock': case 'FlowerBedBlock':
      case 'BushBlock': case 'FireflyBushBlock': case 'VegetationBlock': case 'WitherRoseBlock': case 'FungusBlock': case 'RootsBlock':
        if (c === 'FungusBlock' || c === 'RootsBlock') return () => true;
        return vegetation();
      default:
        if (has('VegetationBlock')) return vegetation();
        return () => true;
    }
  }
  return function canSurvive(L, s, x, y, z) {
    const b = B.base(s);
    let f = cache.get(b);
    if (!f) cache.set(b, f = forClass(B.blockName(s)));
    return f(L, s, x, y, z);
  };
}
