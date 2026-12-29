// The game versions the engine-backed tools (structure finders, seed finder, spawn, speedrun) offer: the ones whose world
// generation is checked block by block against the official server (demo/vanilla/version.js WORLDGEN_VERSIONS and
// EXACT_LEGACY_VERSIONS; tools/vtest/NOTES.md "Older versions"). 26.3 is the tools' default. A version whose data is the same
// as another's (26.1 and 26.1.1 as 26.1.2, 1.21.9 as 1.21.10) is listed too: people pick the version they play.
export const DEFAULT_VERSION = '26.3';
export const EXACT_VERSIONS = ['26.3', '26.4.1', '26.4', '26.2', '26.1.2', '26.1.1', '26.1', '1.21.11', '1.21.10', '1.21.9', '1.21.8', '1.21.7', '1.21.6',
  '1.21.5', '1.21.4', '1.21.3', '1.21.2', '1.21.1', '1.21', '1.20.6', '1.20.5', '1.20.4', '1.20.3', '1.20.2', '1.20.1', '1.20'];
/** The versions the loot tool offers: those whose loot was also checked against their server (tools/loot/verify.mjs). Before
 *  1.21 the enchantments were the game's code rather than its data, which the loot tool reads. */
export const LOOT_VERSIONS = EXACT_VERSIONS.filter(v => !v.startsWith('1.20'));
export const lootVersionFrom = (v: string | null | undefined): string => (v && LOOT_VERSIONS.includes(v) ? v : DEFAULT_VERSION);
/** The version a link names (#v=…), if the tools offer it; else the default. */
export const versionFrom = (v: string | null | undefined): string => (v && EXACT_VERSIONS.includes(v) ? v : DEFAULT_VERSION);
