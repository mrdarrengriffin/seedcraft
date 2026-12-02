// Reporting only (the /loot/ tool): where world generation gives a container, a chest minecart or a suspicious block its loot
// table and loot-table seed. Generation never reads this: every call site draws exactly what the game draws there, whether or
// not anyone listens, and a listener only gets copies (positions, the seed as a BigInt, the piece it came from).
//
//   import { LOOT } from './loot-hook.js';
//   LOOT.on = e => …   // e: {kind, x, y, z, seed (BigInt, signed 64-bit), table?, block?, piece?, marker?}
//   (structures/place.js also sets LOOT.start to the structure start being placed, while a listener is set)
//
// kind: 'chest' (StructurePiece.createChest), 'dispenser' (StructurePiece.createDispenser), 'minecart' (a mineshaft's chest
// minecart), 'dungeon' (MonsterRoomFeature), 'template' (a template's container with a LootTable: villages, bastions…),
// 'marker' (a data marker's container: shipwrecks, igloos, ocean ruins, End cities, mansions), 'brushable' (suspicious sand or
// gravel; table always set).
export const LOOT = { on: null, start: null };
