// Structure type → findGenerationPoint implementation. Each returns null or { pos: [x,y,z], pieces: Piece[] | () => Piece[] }.
import { mineshaft } from './mineshaft.js';
import { jigsaw } from './jigsaw.js';
import { stronghold } from './stronghold.js';
import { woodland_mansion } from './mansion.js';
import { fortress } from './fortress.js';
import { nether_fossil } from './nether-fossil.js';
import { end_city } from './end-city.js';
import { buried_treasure, desert_pyramid, jungle_temple, swamp_hut, igloo, shipwreck, ocean_ruin, ruined_portal, monument } from './simple.js';

export const STRUCTURE_TYPES = {
  mineshaft, buried_treasure, desert_pyramid, jungle_temple, swamp_hut, igloo, shipwreck, ocean_ruin, ruined_portal, jigsaw, stronghold, ocean_monument: monument, woodland_mansion,
  fortress, nether_fossil, end_city,
};
