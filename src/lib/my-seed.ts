// src/lib/my-seed.ts — the Seed finder's "Search my seed" mode (issue #10): chains of steps inside one seed. A chain starts at a
// point (0, 0, the world spawn or one typed in), then each step is found near the step before it: a structure within r blocks,
// a biome patch within r blocks, or a cluster of structures close enough for one farm. Results are whole chains, nearest first.
// The engine is the Explorer's own finder in workers (demo/finder-api.js: exact structure placement and biome checks, the
// /locate biome search and the patch flood fill); nothing here generates terrain.
const load = (u: string) => import(/* @vite-ignore */ u);

export type Kind = 'structure' | 'biome' | 'cluster' | 'slime' | 'height' | 'find' | 'ore' | 'loot';
/** One step. structure: s (a src seed finder STRUCTURES key) and v (a variant: 'zombie', 'giant'); biome: b (a biome name);
 *  cluster: s and n (how many); slime: n slime chunks wholly within 128 blocks of one spot (1: a slime chunk); height: m, the
 *  terrain's top solid block at or above y ('above'), at or below y ('below'), or land with water all round ('island'); find
 *  (slower, near an earlier step only): s a FINDS key (a dungeon, a desert well, a lava lake…), v one of its kinds (a dungeon
 *  spawner's mob, a lava lake at the surface or underground); ore (slower, near an earlier step only): s an ORES key, n the
 *  fewest blocks a vein has (1: any). r: how far from `f`, the place it's measured from: the step before (left out), 'start', an
 *  earlier step's index (0 = step 1), or a fixed place: 's' the world spawn, 'o' 0, 0, [x, z] a point. So a chain can mix
 *  steps relative to each other with searches around fixed places. */
export type From = 'start' | 's' | 'o' | number | [number, number];
export interface Step { k: Kind; s?: string; b?: string; v?: string; n?: number; r: number; f?: From; m?: 'above' | 'below' | 'island'; y?: number; w?: 'overworld' | 'nether' }
export type Start = 'o' | 's' | [number, number];
export interface Chain { seed: string; start: Start; steps: Step[] }
/** What a step found: the point the next step measures from, and what to show. block: a block's own place (Copy /tp goes to
 *  its y, not the ground's). */
export interface Found { x: number; z: number; y?: number; dim: Dim; label: string; d: number; of?: string; detail?: string; members?: {x: number; z: number; label: string}[]; block?: boolean }
type Dim = 'overworld' | 'nether' | 'end';
type Pt = {x: number; z: number};

/** Structures a cluster can be made of, and the range everything must be within (the AFK spot's mob-spawning reach). */
export const CLUSTERS: Record<string, {label: string; range: number}> = {
    swamp_hut: {label: 'witch huts', range: 128}, monument: {label: 'ocean monuments', range: 128}, pillager_outpost: {label: 'pillager outposts', range: 128},
};
/** The farthest a slime or height step looks (their searches cover every chunk or column in range). */
export const SLIME_MAX = 8000, HEIGHT_MAX = 4000, FIND_MAX = 300;
/** Decoration finds (a slower step: the chunks around are generated in full, as the Explorer does): the features each is,
 *  roughly how many a chunk has, and the biomes they need (none: any). Dungeons and geodes: counted on 3 × 1,024 chunks of
 *  three seeds (0.030 and 0.048 a chunk); wells: the game's 1 in 1,000 desert chunks; fossils: 2 chances in 64 a chunk of
 *  desert or swamp, of which some fail (too much air or water around), so a guess; lava lakes: LAVA_LAKE_RATE.
 *  kinds: what a step's v can ask for, with the share of them each is (id: a feature of its own; else a dungeon's mob);
 *  kindLabel: the field's name. */
export interface FindKind { label: string; share: number; id?: string }
export const FINDS: Record<string, {label: string; ids: string[]; perChunk: number; biomes?: string[]; kinds?: Record<string, FindKind>; kindLabel?: string}> = {
    dungeon: {label: 'Dungeon', ids: ['monster_room', 'monster_room_deep'], perChunk: 0.030},
    well: {label: 'Desert well', ids: ['desert_well'], perChunk: 0.001, biomes: ['desert']},
    fossil: {label: 'Fossil', ids: ['fossil_upper', 'fossil_lower'], perChunk: 0.02, biomes: ['desert', 'swamp', 'mangrove_swamp']},
    geode: {label: 'Amethyst geode', ids: ['amethyst_geode'], perChunk: 0.048},
    lava_lake: {label: 'Lava lake', ids: ['lake_lava_underground', 'lake_lava_surface'], perChunk: 0},
};
/** A dungeon's spawner: its mob (the game picks skeleton, zombie, zombie, spider). */
export const SPAWNER_MOBS: Record<string, FindKind> = {skeleton: {label: 'Skeleton', share: 0.25}, zombie: {label: 'Zombie', share: 0.5}, spider: {label: 'Spider', share: 0.25}};
FINDS.dungeon.kinds = SPAWNER_MOBS; FINDS.dungeon.kindLabel = 'Spawner';
/** Lava lakes a chunk: underground (the game tries one chunk in 9, somewhere below the surface; most fail for air or water
 *  around): 50 on 3 × 1,024 chunks of three seeds and 400 of a fourth, so about 0.015; at the surface (one chunk in 200, on
 *  the ground; they fail on any slope or water): none in those, so a guess. */
export const LAVA_LAKE_RATE = {underground: 0.015, surface: 0.0005};
FINDS.lava_lake.perChunk = LAVA_LAKE_RATE.underground + LAVA_LAKE_RATE.surface;
FINDS.lava_lake.kindLabel = 'Where';
FINDS.lava_lake.kinds = {
    surface: {label: 'At the surface', share: LAVA_LAKE_RATE.surface / FINDS.lava_lake.perChunk, id: 'lake_lava_surface'},
    underground: {label: 'Underground', share: LAVA_LAKE_RATE.underground / FINDS.lava_lake.perChunk, id: 'lake_lava_underground'},
};
/** Ores (a slower step, as the finds: the chunks around generated in full, then their blocks read; demo/finds-job.js BLOCKS
 *  has their block names): the dimension each is in, and veins a chunk with at least 1, 2, … 8 blocks (`veins[n - 1]`),
 *  counted on 3 × 1,024 chunks of three seeds (ancient debris: 3 × 1,024 Nether chunks; emeralds only form in mountains, so
 *  their rate is the seeds' average and a mountain has many more). */
export const ORES: Record<string, {label: string; dim: Dim; veins: number[]}> = {
    diamond: {label: 'Diamond ore', dim: 'overworld', veins: [5.644, 5.17, 4.127, 3.342, 2.204, 1.571, 0.817, 0.741]},
    ancient_debris: {label: 'Ancient debris', dim: 'nether', veins: [1.063, 0.41, 0.082, 0, 0, 0, 0, 0]},
    emerald: {label: 'Emerald ore', dim: 'overworld', veins: [0.147, 0.046, 0.003, 0.001, 0, 0, 0, 0]},
    gold: {label: 'Gold ore', dim: 'overworld', veins: [4.006, 3.884, 3.753, 3.61, 3.115, 2.648, 1.73, 1.438]},
    lapis: {label: 'Lapis lazuli ore', dim: 'overworld', veins: [4.943, 4.786, 4.489, 4.047, 2.255, 1.392, 0.58, 0.469]},
};
/** Chest loot (a slower step: the loot tool's own engine, demo/loot-api.js, on every chest, barrel or chest minecart within
 *  300 blocks of an earlier step, dungeons included): the items a step can ask for, and the dimension where they're found
 *  (the step's `w` can say otherwise). perChunk: chests holding it a chunk, counted with the loot tool's scan around the
 *  spawn of three seeds (26.3; filled in below from LOOT_RATES). */
export const LOOT_ITEMS: Record<string, {label: string; dim?: Dim}> = {
    enchanted_golden_apple: {label: 'Enchanted golden apple'},
    golden_apple: {label: 'Golden apple'},
    enchanted_book: {label: 'Enchanted book'},
    diamond: {label: 'Diamond'},
    emerald: {label: 'Emerald'},
    name_tag: {label: 'Name tag'},
    saddle: {label: 'Saddle'},
    diamond_horse_armor: {label: 'Diamond horse armour'},
    heart_of_the_sea: {label: 'Heart of the sea'},
    echo_shard: {label: 'Echo shard'},
    netherite_upgrade_smithing_template: {label: 'Netherite upgrade', dim: 'nether'},
    netherite_ingot: {label: 'Netherite ingot', dim: 'nether'},
    music_disc_pigstep: {label: 'Music disc (Pigstep)', dim: 'nether'},
    snout_armor_trim_smithing_template: {label: 'Snout armour trim', dim: 'nether'},
    rib_armor_trim_smithing_template: {label: 'Rib armour trim', dim: 'nether'},
    coast_armor_trim_smithing_template: {label: 'Coast armour trim'},
    dune_armor_trim_smithing_template: {label: 'Dune armour trim'},
    eye_armor_trim_smithing_template: {label: 'Eye armour trim'},
    sentry_armor_trim_smithing_template: {label: 'Sentry armour trim'},
    silence_armor_trim_smithing_template: {label: 'Silence armour trim'},
    vex_armor_trim_smithing_template: {label: 'Vex armour trim'},
    ward_armor_trim_smithing_template: {label: 'Ward armour trim'},
    wild_armor_trim_smithing_template: {label: 'Wild armour trim'},
};
/** Enchanted books a step can ask for: the enchantment (any level; the result says which). */
export const BOOK_ENCHANTMENTS = ['mending', 'unbreaking', 'efficiency', 'fortune', 'silk_touch', 'looting', 'sharpness', 'protection', 'feather_falling',
    'depth_strider', 'frost_walker', 'soul_speed', 'swift_sneak', 'respiration', 'aqua_affinity', 'thorns', 'power', 'infinity', 'riptide', 'channeling', 'density', 'breach', 'wind_burst'];
/** A loot step's item as LOOT_RATES and LOOT_ODDS name it: 'diamond', 'enchanted_book', 'enchanted_book:mending'. */
export const lootKey = (s: Step) => { const item = s.s ?? 'enchanted_golden_apple'; return item === 'enchanted_book' && s.v ? `${item}:${s.v}` : item; };
/** Where a loot step searches: its `w`, else its item's dimension. */
export const lootDim = (s: Step): Dim => s.w === 'nether' ? 'nether' : s.w === 'overworld' ? 'overworld' : LOOT_ITEMS[s.s ?? 'enchanted_golden_apple']?.dim ?? 'overworld';
/** How many of an item a container's stacks hold (an enchanted book: with that enchantment, if asked), and the levels of
 *  that enchantment among them. A stack: loot.js's {id, count, enchantments?: [[id, level]…]}. */
export function lootCount(slots: any[] | undefined, item: string, ench?: string) {
    let n = 0; const levels: number[] = [];
    for (const s of slots ?? []) {
        if (!s || s.id !== 'minecraft:' + item) continue;
        if (ench) {
            const e = (s.enchantments ?? []).find((x: any) => x[0] === 'minecraft:' + ench);
            if (!e) continue;
            levels.push(e[1]);
        }
        n += s.count ?? 1;
    }
    return {n, levels};
}
/** Chests holding an item, a chunk, by `dim:item` (an enchanted book with an enchantment: `dim:enchanted_book:ench`): measured
 *  with the loot tool's scan of 512 × 512 blocks around 0, 0 of three seeds (3,267 chunks a dimension), dungeons included
 *  (26.3): 356 containers in the Overworld, 20 in the Nether. Rough: chests come with structures, so a step near a structure
 *  that has them does much better. Not seen there: LOOT_RARE. */
export const LOOT_RATES: Record<string, number> = {
    'overworld:diamond_horse_armor': 0.00367, 'overworld:enchanted_book': 0.00949, 'overworld:enchanted_golden_apple': 0.00184,
    'overworld:echo_shard': 0.00153, 'overworld:name_tag': 0.01377, 'overworld:golden_apple': 0.00735, 'overworld:emerald': 0.01377,
    'overworld:diamond': 0.00153, 'overworld:ward_armor_trim_smithing_template': 0.00061, 'overworld:saddle': 0.00031,
    'overworld:enchanted_book:density': 0.00092, 'overworld:enchanted_book:swift_sneak': 0.00214, 'overworld:enchanted_book:feather_falling': 0.00031,
    'overworld:enchanted_book:thorns': 0.00061, 'overworld:enchanted_book:silk_touch': 0.00061, 'overworld:enchanted_book:infinity': 0.00061,
    'overworld:enchanted_book:respiration': 0.00031, 'overworld:enchanted_book:channeling': 0.00061, 'overworld:enchanted_book:unbreaking': 0.00031,
    'overworld:enchanted_book:power': 0.00031, 'overworld:enchanted_book:looting': 0.00031,
    'nether:snout_armor_trim_smithing_template': 0.00061, 'nether:netherite_upgrade_smithing_template': 0.00122, 'nether:diamond': 0.00061,
    'nether:saddle': 0.00031, 'nether:netherite_ingot': 0.00031,
};
export const LOOT_RARE = 0.0002;
/** The chance one container of a loot table holds each item (an enchanted book: `enchanted_book:<enchantment>`), from the loot
 *  engine itself over 4,000 random loot seeds a table (tools/seedfinder/loot-odds.mjs, 26.3's tables; 0.0005 or more). */
export const LOOT_ODDS: Record<string, Record<string, number>> = {
    'abandoned_mineshaft': {'enchanted_book': 0.1457, 'enchanted_book:infinity': 0.0032, 'golden_apple': 0.2885, 'name_tag': 0.415, 'enchanted_book:unbreaking': 0.0045, 'enchanted_book:breach': 0.0032, 'diamond': 0.0887, 'enchanted_book:silk_touch': 0.0043, 'enchanted_golden_apple': 0.0168, 'enchanted_book:aqua_affinity': 0.004, 'enchanted_book:sharpness': 0.0047, 'enchanted_book:fortune': 0.0043, 'enchanted_book:mending': 0.0032, 'enchanted_book:respiration': 0.0035, 'enchanted_book:efficiency': 0.0032, 'enchanted_book:frost_walker': 0.0032, 'enchanted_book:riptide': 0.006, 'enchanted_book:protection': 0.0027, 'enchanted_book:feather_falling': 0.0022, 'enchanted_book:depth_strider': 0.001, 'enchanted_book:thorns': 0.0037, 'enchanted_book:density': 0.0053, 'enchanted_book:channeling': 0.004, 'enchanted_book:power': 0.003, 'enchanted_book:looting': 0.0018},
    'ancient_city': {'diamond_horse_armor': 0.166, 'echo_shard': 0.2923, 'enchanted_book': 0.5112, 'ward_armor_trim_smithing_template': 0.0465, 'enchanted_book:swift_sneak': 0.2395, 'enchanted_book:looting': 0.0088, 'enchanted_book:efficiency': 0.0127, 'enchanted_book:thorns': 0.0088, 'enchanted_book:feather_falling': 0.0105, 'enchanted_book:riptide': 0.0097, 'enchanted_golden_apple': 0.0785, 'enchanted_book:protection': 0.0135, 'enchanted_book:aqua_affinity': 0.013, 'enchanted_book:sharpness': 0.0115, 'enchanted_book:unbreaking': 0.009, 'enchanted_book:silk_touch': 0.0088, 'enchanted_book:frost_walker': 0.011, 'enchanted_book:breach': 0.0105, 'enchanted_book:respiration': 0.011, 'enchanted_book:fortune': 0.0112, 'silence_armor_trim_smithing_template': 0.012, 'enchanted_book:power': 0.0135, 'enchanted_book:depth_strider': 0.0105, 'enchanted_book:channeling': 0.01, 'enchanted_book:mending': 0.0105, 'enchanted_book:density': 0.01, 'enchanted_book:infinity': 0.0118},
    'bastion_bridge': {'snout_armor_trim_smithing_template': 0.079, 'netherite_upgrade_smithing_template': 0.0945},
    'bastion_hoglin_stable': {'netherite_upgrade_smithing_template': 0.1098, 'snout_armor_trim_smithing_template': 0.0835, 'saddle': 0.1195, 'golden_apple': 0.106},
    'bastion_other': {'netherite_upgrade_smithing_template': 0.107, 'snout_armor_trim_smithing_template': 0.0853, 'music_disc_pigstep': 0.0563, 'golden_apple': 0.1, 'enchanted_book': 0.1175, 'enchanted_book:soul_speed': 0.1175},
    'bastion_treasure': {'netherite_upgrade_smithing_template': 1, 'diamond': 0.122, 'netherite_ingot': 0.359, 'snout_armor_trim_smithing_template': 0.0875, 'enchanted_golden_apple': 0.0495},
    'buried_treasure': {'emerald': 0.5288, 'heart_of_the_sea': 1, 'diamond': 0.5165},
    'desert_pyramid': {'enchanted_book': 0.217, 'dune_armor_trim_smithing_template': 0.1343, 'golden_apple': 0.215, 'diamond': 0.0542, 'emerald': 0.169, 'enchanted_book:depth_strider': 0.0057, 'diamond_horse_armor': 0.0628, 'enchanted_book:feather_falling': 0.0065, 'enchanted_book:channeling': 0.0057, 'enchanted_book:frost_walker': 0.004, 'enchanted_book:mending': 0.0067, 'enchanted_book:infinity': 0.0063, 'enchanted_book:density': 0.004, 'enchanted_book:riptide': 0.0043, 'enchanted_book:efficiency': 0.0065, 'enchanted_book:looting': 0.0088, 'enchanted_book:unbreaking': 0.0057, 'enchanted_golden_apple': 0.024, 'enchanted_book:power': 0.0045, 'enchanted_book:thorns': 0.0085, 'enchanted_book:breach': 0.0065, 'enchanted_book:fortune': 0.007, 'enchanted_book:aqua_affinity': 0.0045, 'enchanted_book:respiration': 0.0047, 'enchanted_book:protection': 0.006, 'enchanted_book:silk_touch': 0.0047, 'enchanted_book:sharpness': 0.0037},
    'igloo_chest': {'golden_apple': 1, 'emerald': 0.077},
    'jungle_temple': {'emerald': 0.081, 'wild_armor_trim_smithing_template': 0.342, 'enchanted_book': 0.0415, 'enchanted_book:feather_falling': 0.0005, 'diamond': 0.1212, 'enchanted_book:mending': 0.0005, 'enchanted_book:unbreaking': 0.002, 'diamond_horse_armor': 0.0462, 'enchanted_book:fortune': 0.0013, 'enchanted_book:efficiency': 0.005, 'enchanted_book:depth_strider': 0.0025, 'enchanted_book:power': 0.0057, 'enchanted_book:protection': 0.004, 'enchanted_book:density': 0.003, 'enchanted_book:looting': 0.002, 'enchanted_book:riptide': 0.0022, 'enchanted_book:sharpness': 0.0073, 'enchanted_book:silk_touch': 0.001, 'enchanted_book:breach': 0.0013, 'enchanted_book:aqua_affinity': 0.0005, 'enchanted_book:channeling': 0.0008, 'enchanted_book:thorns': 0.0008, 'enchanted_book:infinity': 0.001, 'enchanted_book:frost_walker': 0.0005, 'enchanted_book:respiration': 0.0008},
    'nether_bridge': {'saddle': 0.3277, 'diamond_horse_armor': 0.1103, 'diamond': 0.1683, 'rib_armor_trim_smithing_template': 0.0638},
    'pillager_outpost': {'enchanted_book': 0.115, 'sentry_armor_trim_smithing_template': 0.253, 'enchanted_book:fortune': 0.003, 'enchanted_book:power': 0.0035, 'enchanted_book:riptide': 0.003, 'enchanted_book:aqua_affinity': 0.0037, 'enchanted_book:frost_walker': 0.003, 'enchanted_book:protection': 0.0013, 'enchanted_book:sharpness': 0.004, 'enchanted_book:depth_strider': 0.0037, 'enchanted_book:unbreaking': 0.0025, 'enchanted_book:breach': 0.0025, 'enchanted_book:channeling': 0.0027, 'enchanted_book:infinity': 0.0025, 'enchanted_book:thorns': 0.0027, 'enchanted_book:mending': 0.0022, 'enchanted_book:density': 0.0022, 'enchanted_book:silk_touch': 0.0035, 'enchanted_book:respiration': 0.0025, 'enchanted_book:feather_falling': 0.003, 'enchanted_book:looting': 0.0027, 'enchanted_book:efficiency': 0.0032},
    'ruined_portal': {'golden_apple': 0.207, 'enchanted_golden_apple': 0.0185},
    'shipwreck_supply': {'coast_armor_trim_smithing_template': 0.177},
    'shipwreck_treasure': {'emerald': 0.7488, 'diamond': 0.1375, 'coast_armor_trim_smithing_template': 0.177},
    'simple_dungeon': {'name_tag': 0.2547, 'enchanted_book': 0.1355, 'golden_apple': 0.182, 'enchanted_book:looting': 0.0043, 'diamond_horse_armor': 0.068, 'enchanted_book:frost_walker': 0.0053, 'enchanted_golden_apple': 0.023, 'enchanted_book:aqua_affinity': 0.0032, 'enchanted_book:efficiency': 0.0043, 'enchanted_book:riptide': 0.003, 'enchanted_book:mending': 0.0037, 'enchanted_book:breach': 0.0027, 'enchanted_book:protection': 0.0027, 'enchanted_book:density': 0.003, 'enchanted_book:infinity': 0.004, 'enchanted_book:depth_strider': 0.0022, 'enchanted_book:unbreaking': 0.0037, 'enchanted_book:power': 0.0027, 'enchanted_book:thorns': 0.0032, 'enchanted_book:respiration': 0.0035, 'enchanted_book:channeling': 0.0025, 'enchanted_book:silk_touch': 0.0037, 'enchanted_book:fortune': 0.003, 'enchanted_book:sharpness': 0.0037, 'enchanted_book:feather_falling': 0.0027},
    'stronghold_corridor': {'enchanted_book': 0.022, 'eye_armor_trim_smithing_template': 0.11, 'enchanted_book:mending': 0.0022, 'enchanted_book:density': 0.0018, 'diamond': 0.0732, 'diamond_horse_armor': 0.025, 'golden_apple': 0.025, 'enchanted_book:sharpness': 0.0027, 'enchanted_book:efficiency': 0.003, 'enchanted_book:riptide': 0.001, 'enchanted_book:protection': 0.003, 'enchanted_book:unbreaking': 0.0015, 'enchanted_book:respiration': 0.0005, 'enchanted_book:infinity': 0.001, 'enchanted_book:thorns': 0.0008, 'enchanted_book:power': 0.0025, 'enchanted_book:depth_strider': 0.001, 'enchanted_book:fortune': 0.001, 'enchanted_book:frost_walker': 0.001, 'enchanted_book:aqua_affinity': 0.001, 'enchanted_book:feather_falling': 0.0005},
    'stronghold_crossing': {'enchanted_book': 0.0457, 'enchanted_book:looting': 0.0025, 'enchanted_book:sharpness': 0.0063, 'enchanted_book:efficiency': 0.0073, 'enchanted_book:breach': 0.0008, 'enchanted_book:mending': 0.001, 'enchanted_book:protection': 0.0085, 'enchanted_book:density': 0.0025, 'enchanted_book:riptide': 0.0013, 'enchanted_book:depth_strider': 0.0015, 'enchanted_book:power': 0.0053, 'enchanted_book:respiration': 0.0008, 'enchanted_book:thorns': 0.0008, 'enchanted_book:unbreaking': 0.0032, 'enchanted_book:feather_falling': 0.001, 'enchanted_book:fortune': 0.0005, 'enchanted_book:frost_walker': 0.0005, 'enchanted_book:aqua_affinity': 0.0005, 'enchanted_book:infinity': 0.0008, 'enchanted_book:silk_touch': 0.0005},
    'stronghold_library': {'enchanted_book': 0.6823, 'eye_armor_trim_smithing_template': 1, 'enchanted_book:unbreaking': 0.0858, 'enchanted_book:sharpness': 0.1265, 'enchanted_book:efficiency': 0.1452, 'enchanted_book:respiration': 0.031, 'enchanted_book:density': 0.0762, 'enchanted_book:breach': 0.0267, 'enchanted_book:protection': 0.1427, 'enchanted_book:depth_strider': 0.0375, 'enchanted_book:power': 0.1435, 'enchanted_book:fortune': 0.0297, 'enchanted_book:frost_walker': 0.0338, 'enchanted_book:aqua_affinity': 0.0305, 'enchanted_book:looting': 0.0288, 'enchanted_book:channeling': 0.0177, 'enchanted_book:riptide': 0.0362, 'enchanted_book:feather_falling': 0.0177, 'enchanted_book:mending': 0.0323, 'enchanted_book:thorns': 0.0152, 'enchanted_book:infinity': 0.0135, 'enchanted_book:silk_touch': 0.0165},
    'underwater_ruin_big': {'emerald': 0.1462, 'enchanted_book': 0.2245, 'enchanted_book:looting': 0.0057, 'golden_apple': 0.0375, 'enchanted_book:density': 0.0057, 'enchanted_book:fortune': 0.006, 'enchanted_book:power': 0.0043, 'enchanted_book:thorns': 0.0088, 'enchanted_book:depth_strider': 0.007, 'enchanted_book:silk_touch': 0.0057, 'enchanted_book:efficiency': 0.0043, 'enchanted_book:sharpness': 0.0063, 'enchanted_book:aqua_affinity': 0.0037, 'enchanted_book:breach': 0.0055, 'enchanted_book:frost_walker': 0.0045, 'enchanted_book:respiration': 0.0057, 'enchanted_book:mending': 0.0055, 'enchanted_book:riptide': 0.008, 'enchanted_book:channeling': 0.007, 'enchanted_book:unbreaking': 0.0053, 'enchanted_book:protection': 0.0047, 'enchanted_book:infinity': 0.006, 'enchanted_book:feather_falling': 0.0043},
    'underwater_ruin_small': {'emerald': 0.1585},
    'woodland_mansion': {'enchanted_book': 0.1658, 'golden_apple': 0.2525, 'vex_armor_trim_smithing_template': 0.5055, 'enchanted_book:thorns': 0.0057, 'enchanted_golden_apple': 0.0385, 'enchanted_book:looting': 0.0045, 'enchanted_book:sharpness': 0.0043, 'enchanted_book:mending': 0.0043, 'enchanted_book:depth_strider': 0.0063, 'enchanted_book:power': 0.0053, 'enchanted_book:efficiency': 0.0055, 'enchanted_book:feather_falling': 0.004, 'enchanted_book:respiration': 0.0043, 'enchanted_book:fortune': 0.006, 'enchanted_book:riptide': 0.0032, 'enchanted_book:protection': 0.0057, 'enchanted_book:density': 0.0043, 'enchanted_book:aqua_affinity': 0.0045, 'enchanted_book:silk_touch': 0.0045, 'enchanted_book:unbreaking': 0.0043, 'enchanted_book:frost_walker': 0.0047, 'enchanted_book:infinity': 0.0043, 'enchanted_book:breach': 0.0032, 'enchanted_book:channeling': 0.0032},
    'end_city_treasure': {'saddle': 0.1275, 'diamond_horse_armor': 0.0428, 'emerald': 0.0848, 'diamond': 0.1988},
    'trial_chambers/reward': {'emerald': 0.3743, 'diamond': 0.0872, 'enchanted_book': 0.14, 'enchanted_book:fortune': 0.0103, 'golden_apple': 0.0917, 'enchanted_book:riptide': 0.0143, 'enchanted_book:silk_touch': 0.0123, 'enchanted_book:mending': 0.0147, 'enchanted_book:channeling': 0.0127, 'enchanted_book:sharpness': 0.0107, 'enchanted_book:efficiency': 0.0138, 'enchanted_book:feather_falling': 0.0147},
    'abandoned_camp_secret_chest': {'diamond': 0.3748},
};
/** The chests a structure has (rough counts a structure: some vary), by their loot tables: a chest step measured from a step that
 *  found one of these expects its chests' odds (LOOT_ODDS) on top of the area's average. */
export const STRUCTURE_CHESTS: Record<string, [string, number][]> = {
    desert_pyramid: [['desert_pyramid', 4]], jungle_pyramid: [['jungle_temple', 2]], igloo: [['igloo_chest', 0.5]],
    pillager_outpost: [['pillager_outpost', 1]], mansion: [['woodland_mansion', 6]], ancient_city: [['ancient_city', 12]],
    ruined_portal: [['ruined_portal', 1]], shipwreck: [['shipwreck_supply', 1], ['shipwreck_treasure', 0.7]],
    ocean_ruin: [['underwater_ruin_small', 0.5], ['underwater_ruin_big', 0.3]], buried_treasure: [['buried_treasure', 1]],
    abandoned_camp: [['abandoned_camp_secret_chest', 1]], trial_chambers: [['trial_chambers/reward', 2]],
    stronghold: [['stronghold_corridor', 3], ['stronghold_crossing', 1], ['stronghold_library', 1.5]],
    fortress: [['nether_bridge', 3]], bastion: [['bastion_other', 4], ['bastion_bridge', 0.5], ['bastion_hoglin_stable', 0.5], ['bastion_treasure', 0.25]],
    end_city: [['end_city_treasure', 3]],
};
const words = (id: string) => id.replace(/^minecraft:/, '').replace(/_/g, ' ').replace(/\barmor\b/g, 'armour');
/** An enchantment's name: 'silk_touch' → 'silk touch'. */
export const enchLabel = (e: string) => words(e);
/** Structures as the loot scan names them, in the seed finder's words. */
const LOOT_STRUCTURES: Record<string, string> = {desert_pyramid: 'desert temple', jungle_pyramid: 'jungle temple', mansion: 'woodland mansion', fortress: 'nether fortress', bastion_remnant: 'bastion', feature: ''};
const pretty = (s: string) => { const w = LOOT_STRUCTURES[String(s).replace(/^minecraft:/, '')] ?? words(String(s ?? '')).replace(/^village (\w+)$/, '$1 village'); return w ? w[0].toUpperCase() + w.slice(1) : ''; };
const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V'];
/** A container's stacks in words: "3 bread, an enchanted book (mending), 2 iron ingots…" (each item once, counts added up). */
function stacks(slots: any[]) {
    const by = new Map<string, number>();
    for (const s of slots ?? []) {
        if (!s) continue;
        const e = s.id === 'minecraft:enchanted_book' && s.enchantments?.length ? ` (${s.enchantments.map((x: any) => `${words(x[0])}${ROMAN[x[1]] ? ' ' + ROMAN[x[1]] : ' ' + x[1]}`).join(', ')})` : '';
        const k = words(s.id) + e; by.set(k, (by.get(k) ?? 0) + (s.count ?? 1));
    }
    return [...by].map(([k, n]) => `${n} ${k}`).join(', ') || 'nothing';
}
/** Game versions the loot engine works for: 1.21 and later (before, enchantments were the game's code, not its data). */
export const lootWorks = (version: string) => !/^1\.(20|1\d|[0-9])(\.|$)/.test(version);
/** Blocks (each [x, y, z]) grouped into veins: blocks that touch, at a face, an edge or a corner. */
export function veinsOf(blocks: [number, number, number][]): [number, number, number][][] {
    const at = new Map(blocks.map(b => [b.join(','), b])), out: [number, number, number][][] = [];
    for (const b of blocks) {
        if (!at.has(b.join(','))) continue;
        const v = [b], st = [b]; at.delete(b.join(','));
        while (st.length) {
            const [x, y, z] = st.pop()!;
            for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
                const k = `${x + dx},${y + dy},${z + dz}`, q = at.get(k);
                if (q) { at.delete(k); v.push(q); st.push(q); }
            }
        }
        out.push(v.sort((p, q) => q[1] - p[1] || p[0] - q[0] || p[2] - q[2]));
    }
    return out;
}
/** ms to generate and decorate a chunk in full (measured in Node on a desktop). */
const CHUNK_MS = 40;
/** ms a chunk of a loot scan (decorated twice, in two orders; containers filled), measured in Node on a desktop. */
const LOOT_CHUNK_MS = 45;
/** A slime farm's reach: slimes spawn within 128 blocks of the player (flat distance here). */
export const SLIME_RANGE = 128;
/** The terrain's sample spacing for a height step searching out to r blocks (every column would be too slow). */
export const heightStep = (r: number) => r <= 400 ? 16 : r <= 1500 ? 32 : 64;
/** ms per column of the terrain's noise column (measured in Node on a desktop). */
const COLUMN_MS = 0.3;
export const VARIANTS: Record<string, {key: string; label: string; field: string; re: string}[]> = {
    village: [{key: 'zombie', label: 'Zombie (abandoned)', field: 'start', re: '/zombie/'}],
    ruined_portal: [{key: 'giant', label: 'Giant portal', field: 'template', re: 'giant_portal'}],
};
export const PRESETS: {key: string; label: string; chain: Omit<Chain, 'seed'>}[] = [
    {key: 'quad-huts', label: 'Quad witch huts', chain: {start: 'o', steps: [{k: 'cluster', s: 'swamp_hut', n: 4, r: 10000}]}},
    {key: 'triple-huts', label: 'Triple witch huts', chain: {start: 'o', steps: [{k: 'cluster', s: 'swamp_hut', n: 3, r: 5000}]}},
    {key: 'double-huts', label: 'Double witch huts', chain: {start: 's', steps: [{k: 'cluster', s: 'swamp_hut', n: 2, r: 3000}]}},
    {key: 'double-monuments', label: 'Double ocean monuments', chain: {start: 'o', steps: [{k: 'cluster', s: 'monument', n: 2, r: 5000}]}},
    {key: 'village-portal', label: 'Village next to a ruined portal', chain: {start: 's', steps: [{k: 'structure', s: 'village', r: 1500}, {k: 'structure', s: 'ruined_portal', r: 150}]}},
    {key: 'mushroom-spawn', label: 'Mushroom island near spawn', chain: {start: 's', steps: [{k: 'biome', b: 'mushroom_fields', r: 3000}]}},
    {key: 'stronghold-village', label: 'Stronghold under a village', chain: {start: 's', steps: [{k: 'structure', s: 'stronghold', r: 3000}, {k: 'structure', s: 'village', r: 150}]}},
    {key: 'slime-farm', label: 'Slime farm near spawn', chain: {start: 's', steps: [{k: 'slime', n: 25, r: 2000}]}},
    {key: 'island', label: 'An island near spawn', chain: {start: 's', steps: [{k: 'height', m: 'island', r: 3000}]}},
    {key: 'mountain-village', label: 'Village by a mountain', chain: {start: 's', steps: [{k: 'structure', s: 'village', r: 3000}, {k: 'height', m: 'above', y: 150, r: 300}]}},
    {key: 'village-dungeon', label: 'Village with a dungeon nearby', chain: {start: 's', steps: [{k: 'structure', s: 'village', r: 1500}, {k: 'find', s: 'dungeon', r: 150}]}},
    {key: 'portal-lava', label: 'Ruined portal with a lava lake nearby', chain: {start: 's', steps: [{k: 'structure', s: 'ruined_portal', r: 1000}, {k: 'find', s: 'lava_lake', r: 150}]}},
    {key: 'pyramid-gapple', label: 'Desert temple with an enchanted golden apple', chain: {start: 's', steps: [{k: 'structure', s: 'desert_pyramid', r: 5000}, {k: 'loot', s: 'enchanted_golden_apple', r: 30}]}},
    {key: 'city-swift-sneak', label: 'Ancient city with a Swift Sneak book', chain: {start: 's', steps: [{k: 'structure', s: 'ancient_city', r: 3000}, {k: 'loot', s: 'enchanted_book', v: 'swift_sneak', r: 100}]}},
    {key: 'village-diamonds', label: 'Diamonds near a village', chain: {start: 's', steps: [{k: 'structure', s: 'village', r: 1000}, {k: 'ore', s: 'diamond', n: 4, r: 100}]}},
    {key: 'fortress-debris', label: 'Ancient debris near a fortress', chain: {start: 's', steps: [{k: 'structure', s: 'fortress', r: 300}, {k: 'ore', s: 'ancient_debris', n: 2, r: 100}]}},
    {key: 'chain', label: 'Village, then a mushroom island, then a stronghold', chain: {start: 's', steps: [{k: 'structure', s: 'village', r: 500}, {k: 'biome', b: 'mushroom_fields', r: 2500}, {k: 'structure', s: 'stronghold', r: 2500}]}},
];

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.z - b.z);
/** A point in another dimension: the Nether is the Overworld ÷ 8; the End has its own origin. */
function into(p: Pt, from: Dim, to: Dim): Pt {
    if (from === to) return p;
    if (to === 'end' || from === 'end') return {x: 0, z: 0};
    return to === 'nether' ? {x: Math.floor(p.x / 8), z: Math.floor(p.z / 8)} : {x: p.x * 8, z: p.z * 8};
}

/** The smallest circle around some points (brute force over pairs and triples: a cluster has at most 16 corners). */
function enclosing(pts: Pt[]): {x: number; z: number; r: number} {
    const inside = (c: {x: number; z: number; r: number}) => pts.every(p => dist(p, c) <= c.r + 1e-7);
    let best = {x: pts[0].x, z: pts[0].z, r: Infinity};
    const take = (c: {x: number; z: number; r: number} | null) => { if (c && c.r < best.r && inside(c)) best = c; };
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
        const c = {x: (pts[i].x + pts[j].x) / 2, z: (pts[i].z + pts[j].z) / 2}; take({...c, r: dist(pts[i], c)});
        for (let k = j + 1; k < pts.length; k++) take(circum(pts[i], pts[j], pts[k]));
    }
    return best.r === Infinity ? {x: pts[0].x, z: pts[0].z, r: 0} : best;
}
function circum(a: Pt, b: Pt, c: Pt) {
    const d = 2 * (a.x * (b.z - c.z) + b.x * (c.z - a.z) + c.x * (a.z - b.z));
    if (Math.abs(d) < 1e-9) return null;
    const a2 = a.x * a.x + a.z * a.z, b2 = b.x * b.x + b.z * b.z, c2 = c.x * c.x + c.z * c.z;
    const x = (a2 * (b.z - c.z) + b2 * (c.z - a.z) + c2 * (a.z - b.z)) / d, z = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d;
    return {x, z, r: dist({x, z}, a)};
}

/** What a search will probably find and cost, before it runs (estimate()): expected matches per step, the expected number of
 *  whole chains, the chance of at least one, and a rough time. */
export interface Estimate { steps: {expected: number; note: string}[]; chains: number; chance: number; seconds: number }
/** The engine a search runs on: in the browser, the finder workers (ready() makes it); a Node test hands one in. */
export interface Engine {
    pool: {run(msg: any): Promise<any>; nearest(q: any): Promise<any>; terminate(): void; workers?: unknown[]};
    Q: any; VBIOMES: string[]; spiralLength: (r: number) => number; spawn: () => Promise<Pt>;
    /** The decoration-finds workers (finds-worker.js's messages); made when a chain first needs them. */
    findsPool?: () => Promise<{run(msg: any): Promise<any>; terminate(): void; workers?: unknown[]}>;
    /** The loot tool's scan (loot-api.js LootPool's scan(q, progress)), made when a chain first needs it. */
    lootPool?: () => Promise<{scan(q: any, progress?: (p: any) => void): Promise<any>; terminate(): void}>;
}
/** Biome search costs, measured in Node on a desktop (a phone's are a few times longer): ms per spiral position of
 *  /locate biome (7 heights each, and the check against patches already found), and per 32-block cell of a patch's fill. */
const BIOME_MS = 0.0104, PATCH_MS = 0.016;
/** The mean of a Poisson count capped at `cap` (the search keeps at most that many of a step: on average fewer than
 *  min(expected, cap), which matters near the cap). */
function cappedMean(lambda: number, cap: number) {
    if (lambda <= 0) return 0;
    if (lambda > cap + 8 * Math.sqrt(cap) + 20) return cap;
    let p = Math.exp(-lambda), below = 0, sum = 0;
    for (let k = 0; k < cap; k++) { sum += k * p; below += p; p *= lambda / (k + 1); }
    return sum + cap * Math.max(0, 1 - below);
}
/** What a density sample found: matches per block², how far a match reaches (a biome patch's radius: a patch counts when any
 *  of it is in range), how long the sample's search took per block² (measured as it ran), and a patch's 32-block cells. */
interface Density { perArea: number; spread: number; msPerArea: number; patchCells: number }

/** The search: one pool of finder workers for a seed and version, shared by the estimate and the search (the estimate's
 *  samples and the structures it has worked out stay in the workers for the search). Stop terminates it. */
export class ChainSearch {
    stopped = false;
    private seed: string; private version: string; private onStatus: (t: string) => void;
    private pool: any; private Q: any; private VBIOMES: string[] = []; private spiralLength: (r: number) => number = r => (2 * r + 1) ** 2;
    private details = new Map<string, any>();
    private spawnP: Promise<Pt> | null = null; private spawnOf: (() => Promise<Pt>) | null = null;
    private dens = new Map<string, Promise<Density>>();
    private readyP: Promise<unknown> | null = null;
    private findsPoolOf: (() => Promise<any>) | null = null; private findsP: Promise<any> | null = null; private fpool: any = null;
    private lootPoolOf: (() => Promise<any>) | null = null; private lootP: Promise<any> | null = null; private lpool: any = null; private lootScans = new Map<string, Promise<any[]>>();
    private chunkFinds = new Map<string, any[]>(); private chunkBlocks = new Map<string, any[]>(); private decorated = new Set<string>();
    /** While a slow step searches: its share of the progress (0…1), set by run(). */
    private sub: (f: number) => void = () => {};
    constructor(seed: string, version: string, onStatus: (t: string) => void) { this.seed = seed; this.version = version; this.onStatus = onStatus; }

    /** Load the game data and start the workers (once). engine: a ready-made one instead (tests in Node). */
    ready(engine?: Engine) { return this.readyP ??= this.start(engine); }
    private async start(engine?: Engine) {
        if (engine) { ({pool: this.pool, Q: this.Q, VBIOMES: this.VBIOMES, spiralLength: this.spiralLength, spawn: this.spawnOf} = engine as any); this.findsPoolOf = engine.findsPool ?? null; this.lootPoolOf = engine.lootPool ?? null; return null; }
        const api: any = await load('/demo/finder-api.js');
        this.Q = await load('/demo/seedfinder/query.js');
        ({VBIOMES: this.VBIOMES} = await load('/demo/exact.js'));
        ({spiralLength: this.spiralLength} = await load('/demo/vanilla/biome-locate.js'));
        const data = await api.loadFinderData({version: this.version, onProgress: (t: string) => this.onStatus(t)});
        if (this.stopped) throw new Error('stopped');
        this.pool = new api.FinderPool(data.pack);
        return data;
    }
    stop() { this.stopped = true; this.pool?.terminate(); this.fpool?.terminate(); this.lpool?.terminate(); }
    /** The decoration-finds workers, started when first needed (they read every structure template, and each builds the
     *  Explorer's whole generator). */
    private findsPool(): Promise<any> {
        return this.findsP ??= (async () => {
            if (this.findsPoolOf) return this.fpool = await this.findsPoolOf();
            const api: any = await load('/demo/finder-api.js');
            const data = await api.loadFinderData({version: this.version, stage: 'structures', onProgress: (t: string) => this.onStatus(t)});
            if (this.stopped) throw new Error('stopped');
            return this.fpool = new api.FinderPool(data.pack, Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 4) - 1)), api.FINDS_WORKER);
        })();
    }
    private get workers() { return Math.max(1, this.pool?.workers?.length ?? 1); }

    /** The world spawn's chunk (the game's spawn search, as the Spawn tool works it out), as a point; worked out once. */
    spawn(): Promise<Pt> { return this.spawnP ??= this.spawnOf ? this.spawnOf() : this.spawnInWorker(); }
    private async spawnInWorker(): Promise<Pt> {
        const api: any = await load('/demo/spawn-api.js');
        const w = new api.SpawnWorker();
        await api.loadSpawnData({version: this.version, onPack: (pack: any, o: any) => w.data(pack, o?.templates)});
        try { const r = await w.ask({op: 'origin', seed: this.seed}); return {x: r.origin.x, z: r.origin.z}; } finally { w.terminate?.(); }
    }
    private fixed(f: 's' | 'o' | [number, number]): Promise<Pt> | Pt { return f === 'o' ? {x: 0, z: 0} : f === 's' ? this.spawn() : {x: f[0], z: f[1]}; }

    /** Estimate a chain from samples of this seed, before searching. Each step's matches are counted in a sample around where
     *  the step looks (its fixed place, else the start): structures by the finder's own placement and biome checks within
     *  4,000 blocks, biome patches on a coarse map of 8,192 blocks square, clusters by the search's own range check on the
     *  structures within 6,000 blocks. Then:
     *  - a step's expected matches = density × the area within its distance (for a patch, the distance plus the patch's
     *    radius), and the search keeps at most `first` (a step measured from a fixed place) or `each` (from an earlier step);
     *  - a step measured from a fixed place is searched once whatever came before, so it is a separate chance: the chain's
     *    chance is the product, over each run of steps that starts at a fixed place, of 1 − e^−(that run's expected chains);
     *  - the time is the searches each step makes times what one costs (the samples' own search times, per block²).
     *  The samples are kept, so changing a distance re-estimates at once. */
    async estimate(chain: Omit<Chain, 'seed'>, {first = 40, each = 3, max = 20} = {}): Promise<Estimate> {
        const start: Pt = await this.fixed(chain.start);
        const steps: Estimate['steps'] = [];
        let chains = 1, run = 1, chance = 1, paths = 1, firstMs = 0, laterMs = 0, setup = 0, lootSetup = 0;
        for (let i = 0; i < chain.steps.length; i++) {
            const s = chain.steps[i], dim = this.dimOf(s), relative = i > 0 && (s.f === undefined || typeof s.f === 'number');
            const near = relative || s.f === undefined || s.f === 'start' || typeof s.f === 'number' ? start : await this.fixed(s.f);
            const d = await this.density(s, into(near, 'overworld', dim), dim, s.r);
            const r = Math.min(s.r, s.k === 'biome' ? 6400 : s.k === 'slime' ? SLIME_MAX : s.k === 'height' ? HEIGHT_MAX : s.k === 'find' || s.k === 'ore' || s.k === 'loot' ? FIND_MAX : Infinity);   // how far each search reaches
            // (a chest step next to a structure with chests: that structure's own chests' odds too)
            const anchor = s.k === 'loot' ? chain.steps[typeof s.f === 'number' ? s.f : i - 1] : undefined;
            const own = anchor?.k === 'structure' && lootWorks(this.version) ? (STRUCTURE_CHESTS[anchor.s!] ?? []).reduce((t, [table, n]) => t + n * (LOOT_ODDS[table]?.[lootKey(s)] ?? 0), 0) : 0;
            const expected = d.perArea * Math.PI * (r + d.spread) ** 2 + own, cap = relative ? each : first, kept = cappedMean(expected, cap);
            if (i > 0 && !relative) { chance *= 1 - Math.exp(-run); run = 1; }
            // the searches this step makes: one per path reaching it (one in all for a fixed place), each costing…
            const searches = relative ? paths : i === 0 ? 1 : 1 - Math.exp(-paths);
            let ms: number;
            if (s.k === 'biome') {   // …a /locate biome out to each patch kept (and to the edge when fewer than wanted), and their fills
                // (biomeHit asks a batch of ranges at once, one a worker: on average half a batch more than needed)
                const total = this.spiralLength(r / 32), batch = 6144 * this.workers / 2;
                let pos = 0;
                for (let j = 1; j <= Math.ceil(kept); j++) pos += Math.min(total, batch + this.spiralLength(Math.max(0, Math.sqrt(j / (Math.PI * Math.max(d.perArea, 1e-12))) - d.spread) / 32));
                if (kept < cap) pos += total;
                ms = pos * BIOME_MS / this.workers + kept * d.patchCells * PATCH_MS;
            } else if (s.k === 'height') {   // …every column of the area, on a grid
                ms = (2 * (r + 2 * heightStep(r)) / heightStep(r) + 1) ** 2 * COLUMN_MS / this.workers;
            } else if (s.k === 'find' || s.k === 'ore') {   // …every chunk in range generated in full (the first time: chunks are shared between searches)
                ms = Math.PI * (r + 16) ** 2 / 256 * CHUNK_MS / Math.max(1, Math.min(3, ((globalThis.navigator?.hardwareConcurrency) || 4) - 1));
                if (!this.findsP && !setup) firstMs += setup = 4000;   // once: the structure files and each worker's generator
            } else if (s.k === 'loot') {   // …every chunk in range decorated twice (in two orders), and every container filled
                ms = Math.PI * (r + 16) ** 2 / 256 * LOOT_CHUNK_MS / Math.max(1, Math.min(3, ((globalThis.navigator?.hardwareConcurrency) || 4) - 1));
                if (!this.lootP && !lootSetup) firstMs += lootSetup = 6000;   // once: the loot tables and each worker's generator
            } else if (s.k === 'slime') {   // …seed maths over every chunk in range (a few ms)
                ms = 5 + Math.PI * r * r / 256 * 0.002 * ((s.n ?? 1) > 1 ? 10 : 1);
            } else {   // …the nearest search out to the distance (or as far as the matches it needs), at the sample's cost per block²
                const want = s.k === 'cluster' ? 400 : cap + 4, area = Math.min(Math.PI * (r + (s.k === 'cluster' ? 256 : 200)) ** 2, d.perArea > 0 && s.k !== 'cluster' ? want / d.perArea : Infinity);
                ms = d.msPerArea * area;
            }
            if (i === 0) firstMs += ms * searches; else laterMs += ms * searches;
            paths *= kept; run *= kept; chains *= kept;
            steps.push({expected, note: s.k === 'loot' && !lootWorks(this.version) ? 'Chest loot works on 1.21 and later: pick a newer version' : (expected >= 10 ? `about ${Math.round(expected)} in range` : expected >= 1 ? `about ${expected.toFixed(1)} in range` :
                expected >= 0.05 ? `about ${expected < 0.1 ? expected.toFixed(2) : expected.toFixed(1)} in range: a larger distance helps` : 'very rare at this distance')
                + (r < s.r ? ` (this step looks ${r.toLocaleString('en-GB')} blocks at most)` : '')});
        }
        chance *= 1 - Math.exp(-run);
        // the search stops after `max` chains: about that share of the later steps' work
        const seconds = (firstMs + laterMs * Math.min(1, max / Math.max(chains, 1e-9))) / 1000 + (chain.start === 's' || chain.steps.some(s => s.f === 's') ? 0.2 : 0);
        return {steps, chains, chance, seconds};
    }
    /** Matches per block² near `c` (see estimate()), from a sample at least as wide as the step's distance r (so a rare thing
     *  within a large distance is in it), within limits. */
    private density(s: Step, c: Pt, dim: Dim, r: number): Promise<Density> {
        // the sample's size: biomes, tiles of 4,096 blocks a side (2 to 8 a side); structures, a radius in steps of 2,000
        const size = s.k === 'biome' ? Math.min(8, Math.max(2, 2 * Math.ceil((Math.min(r, 6400) + 1000) / 4096)))
            : s.k === 'slime' || s.k === 'height' ? 2048
            : dim === 'nether' ? Math.min(4000, Math.max(1500, 500 * Math.ceil((r + 100) / 500)))
            : Math.min(s.k === 'cluster' ? 20000 : 16000, Math.max(s.k === 'cluster' ? 6000 : 4000, 2000 * Math.ceil((r + 200) / 2000)));
        // samples are kept per place (to the nearest 1,000 blocks) and size: a different start, fixed place or size samples again
        const key = [s.k, s.s, s.b, s.v, s.n, s.m, s.y, dim, Math.round(c.x / 1000), Math.round(c.z / 1000), size].join('|');
        if (!this.dens.has(key)) {
            const p = s.k === 'biome' ? this.biomeDensity(s, c, size) : s.k === 'slime' ? this.slimeDensity(s, c, size)
                : s.k === 'height' ? this.heightDensity(s, c, size) : s.k === 'find' ? this.findDensity(s, c) : s.k === 'ore' ? this.oreDensity(s) : s.k === 'loot' ? this.lootDensity(s) : this.structureDensity(s, c, dim, size);
            p.catch(() => this.dens.delete(key));
            this.dens.set(key, p);
        }
        return this.dens.get(key)!;
    }
    /** Ore veins of at least n blocks: ORES' counted rate a chunk (beyond 8 blocks, halved for each block more). */
    private async oreDensity(s: Step): Promise<Density> {
        const v = (ORES[s.s ?? 'diamond'] ?? ORES.diamond).veins, n = Math.max(1, s.n ?? 1);
        return {perArea: (n <= v.length ? v[n - 1] : v.at(-1)! / 2 ** (n - v.length)) / 256, spread: 0, msPerArea: 0, patchCells: 0};
    }
    /** Chests holding an item: LOOT_RATES' rate a chunk in the step's dimension (none for a version the loot engine can't do). */
    private async lootDensity(s: Step): Promise<Density> {
        const rate = !lootWorks(this.version) ? 0 : LOOT_RATES[`${lootDim(s)}:${lootKey(s)}`] ?? LOOT_RARE;
        return {perArea: rate / 256, spread: 0, msPerArea: 0, patchCells: 0};
    }
    /** Decoration finds: FINDS' rough rate a chunk (a dungeon's mob: its share), times the share of the biomes they need in a
     *  coarse map of 8,192 blocks around c. */
    private async findDensity(s: Step, c: Pt): Promise<Density> {
        const F = FINDS[s.s ?? 'dungeon'] ?? FINDS.dungeon;
        let share = 1;
        if (F.biomes) {
            const ids = new Set(F.biomes.map(b => this.VBIOMES.indexOf('minecraft:' + b))), tx = Math.round(c.x / 4096), tz = Math.round(c.z / 4096);
            const tiles = await Promise.all([[tx - 1, tz - 1], [tx, tz - 1], [tx - 1, tz], [tx, tz]].map(([x, z]) => this.pool.run({op: 'grid', seed: this.seed, dim: 'overworld', tx: x, tz: z, bpp: 64, S: 64, y: 64})));
            let n = 0, all = 0;
            for (const t of tiles as any[]) for (const id of t.ids) { all++; if (ids.has(id)) n++; }
            share = n / all;
        }
        return {perArea: F.perChunk * share * (s.v ? F.kinds?.[s.v]?.share ?? 1 : 1) / 256, spread: 0, msPerArea: 0, patchCells: 0};
    }
    /** Slime chunks: one chunk in ten, exactly (the formula is uniform); farm spots counted within R of c. */
    private async slimeDensity(s: Step, c: Pt, R: number): Promise<Density> {
        if ((s.n ?? 1) <= 1) return {perArea: 0.1 / 256, spread: 0, msPerArea: 0, patchCells: 0};
        const res = await this.pool.run({op: 'slime', seed: this.seed, x: c.x, z: c.z, r: R, n: s.n, k: 100000, range: SLIME_RANGE});
        return {perArea: res.found.length / (Math.PI * R * R), spread: 0, msPerArea: 0, patchCells: 0};
    }
    /** Height areas (or islands) on a grid every 64 blocks, R around c. */
    private async heightDensity(s: Step, c: Pt, R: number): Promise<Density> {
        const g = await this.terrain(c, R, 64), areas = heightAreas(g, s);
        const mean = areas.length ? areas.reduce((t, a) => t + a.cells, 0) / areas.length * 64 * 64 : 0;
        return {perArea: areas.length / (g.n * 64) ** 2, spread: s.m === 'island' ? 0 : Math.sqrt(mean / Math.PI), msPerArea: 0, patchCells: 0};
    }
    /** Patches on a coarse map: T × T tiles of 64 × 64 samples, 64 blocks apart (4,096 blocks a tile), centred on c;
     *  4-connected. */
    private async biomeDensity(s: Step, c: Pt, T: number): Promise<Density> {
        const id = this.VBIOMES.indexOf('minecraft:' + s.b), S = 64, bpp = 64, span = S * bpp;
        const tx = Math.round(c.x / span) - T / 2, tz = Math.round(c.z / span) - T / 2;
        const tiles = await Promise.all(Array.from({length: T * T}, (_, k) => this.pool.run({op: 'grid', seed: this.seed, dim: 'overworld', tx: tx + k % T, tz: tz + Math.floor(k / T), bpp, S, y: 64})));
        const W = T * S, grid = new Uint8Array(W * W);
        tiles.forEach((t: any, k) => { const ox = (k % T) * S, oz = Math.floor(k / T) * S; for (let j = 0; j < S; j++) for (let q = 0; q < S; q++) grid[(oz + j) * W + ox + q] = t.ids[j * S + q] === id ? 1 : 0; });
        let patches = 0, cells = 0;
        for (let k = 0; k < grid.length; k++) if (grid[k] === 1) {
            patches++; const st = [k]; grid[k] = 2;
            while (st.length) {
                const v = st.pop()!, x = v % W, z = (v - x) / W; cells++;
                for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, nz = z + dz, n = nz * W + nx; if (nx >= 0 && nz >= 0 && nx < W && nz < W && grid[n] === 1) { grid[n] = 2; st.push(n); } }
            }
        }
        const mean = patches ? cells / patches * bpp * bpp : 0;   // block² a patch
        return {perArea: patches / (W * bpp) ** 2, spread: Math.sqrt(mean / Math.PI), msPerArea: 0, patchCells: mean / (32 * 32)};
    }
    /** Structures (filters included) within R blocks, or as far as the 400 nearest reach; clusters: the groups the search
     *  itself would accept (outlines within range) around the structures within R. */
    private async structureDensity(s: Step, c: Pt, dim: Dim, R: number): Promise<Density> {
        const {set, filter} = this.target(s), n = 400;
        const res = await this.pool.nearest({seed: this.seed, dim, set, x: c.x, z: c.z, n, filter, maxDist: R + (s.k === 'cluster' ? 256 : 0), timeLimit: 30000});
        const sts = res.starts as any[];
        // how far the sample really reaches: R, or the 400th nearest, or where the time limit stopped it
        const reach = Math.min(R, sts.length >= n ? sts[n - 1].d : res.reach ?? R), area = Math.PI * reach * reach, msPerArea = (res.ms ?? 0) / area;
        if (s.k === 'structure') return {perArea: sts.filter(st => st.d <= reach).length / area, spread: 0, msPerArea, patchCells: 0};
        const groups = (await this.groups(s, c, dim, sts)).filter(g => g.d <= reach);
        return {perArea: groups.length / area, spread: 0, msPerArea, patchCells: 0};
    }

    /** Every chain, nearest first, handed to onChain as it's found; at most `max`. The first step keeps its `first` nearest
     *  matches (as does a step measured from a fixed place), later steps their `each` nearest to the step before.
     *  onProgress(0…1): the share of the search done (each step's matches split the share of the one before; the
     *  search stops at `max` chains, so finding them counts too). */
    async run(chain: Chain, onChain: (found: Found[]) => void, {max = 20, first = 40, each = 3, onProgress = (_f: number) => {}} = {}) {
        let count = 0, done = 0;
        const report = (f: number) => { done = Math.max(done, f, count / max); onProgress(done); };
        const start = await this.fixed(chain.start);
        // where a step measures from, and in which dimension: the step before, an earlier step, the start or a fixed place
        const anchor = async (f: From | undefined, i: number, path: Found[]): Promise<[Pt, Dim]> => {
            if (f === undefined) return i ? [path[i - 1], path[i - 1].dim] : [start, 'overworld'];
            if (typeof f === 'number') return f >= 0 && f < i ? [path[f], path[f].dim] : [start, 'overworld'];
            return f === 'start' ? [start, 'overworld'] : [await this.fixed(f), 'overworld'];
        };
        // a search around a fixed place gives the same answer whatever came before: asked once
        const cache = new Map<string, Promise<Found[]>>();
        const walk = async (i: number, path: Found[], lo: number, hi: number): Promise<void> => {
            if (this.stopped || count >= max) return;
            if (i === chain.steps.length) { count++; onChain(path); report(hi); return; }
            const step = chain.steps[i], dim = this.dimOf(step), [at, atDim] = await anchor(step.f, i, path), a = into(at, atDim, dim);
            const relative = step.f === undefined || typeof step.f === 'number', k = i === 0 || !relative ? first : each;
            this.onStatus(`Step ${i + 1} of ${chain.steps.length}: looking near ${Math.round(a.x)}, ${Math.round(a.z)}…`);
            const key = i > 0 && !relative ? `${i}|${a.x}|${a.z}` : '';
            // a slow step (decoration finds) takes the first part of its share of the progress while it searches
            const slow = step.k === 'find' || step.k === 'ore' || step.k === 'loot' ? 0.6 : 0;
            this.sub = f => report(lo + (hi - lo) * slow * f);
            const found = await (key ? (cache.get(key) ?? (cache.set(key, this.find(step, a, dim, k)), cache.get(key)!)) : this.find(step, a, dim, k));
            this.sub = () => {};
            lo += (hi - lo) * slow;
            const of = step.f === undefined ? (i ? 'the step before' : 'the start') : typeof step.f === 'number' ? `step ${step.f + 1}`
                : step.f === 'start' ? 'the start' : step.f === 's' ? 'spawn' : step.f === 'o' ? '0, 0' : `${step.f[0]}, ${step.f[1]}`;
            for (let q = 0; q < found.length; q++) {
                const a1 = lo + (hi - lo) * (q + 1) / found.length;
                await walk(i + 1, [...path, {...found[q], of}], lo + (hi - lo) * q / found.length, a1);
                report(a1);
                if (this.stopped || count >= max) return;
            }
            report(hi);
        };
        await walk(0, [], 0, 1);
        return count;
    }

    private dimOf(step: Step): Dim { return step.k === 'biome' || step.k === 'slime' || step.k === 'height' || step.k === 'find' ? 'overworld' : step.k === 'ore' ? (ORES[step.s ?? 'diamond']?.dim ?? 'overworld') : step.k === 'loot' ? lootDim(step) : (this.Q.STRUCTURE_BY_KEY[step.s!]?.dim ?? 'overworld'); }

    private find(step: Step, a: Pt, dim: Dim, k: number): Promise<Found[]> {
        return step.k === 'biome' ? this.biomes(step, a, k) : step.k === 'cluster' ? this.clusters(step, a, dim, k)
            : step.k === 'slime' ? this.slimes(step, a, k) : step.k === 'height' ? this.heights(step, a, k)
            : step.k === 'find' ? this.finds(step, a, k) : step.k === 'ore' ? this.ores(step, a, dim, k) : step.k === 'loot' ? this.chests(step, a, dim, k) : this.structures(step, a, dim, k);
    }

    private target(step: Step) {
        const S = this.Q.STRUCTURE_BY_KEY[step.s!], set = 'minecraft:' + S.set;
        const v = VARIANTS[step.s!]?.find(x => x.key === step.v);
        const filter = {...(S.ids ? {ids: S.ids.map((x: string) => 'minecraft:' + x)} : {}), ...(S.ship ? {field: 'ship', re: 'ship'} : {}), ...(v ? {field: v.field, re: v.re} : {})};
        return {S, set, filter: Object.keys(filter).length ? filter : null, label: v ? `${v.label.split(' ')[0]} ${S.label[0].toLowerCase() + S.label.slice(1)}` : S.label};
    }

    /** Slime chunks (each at its middle), or farm spots with at least n slime chunks wholly within 128 blocks, within r of a:
     *  the game's own slime-chunk formula, exact. */
    private async slimes(step: Step, a: Pt, k: number): Promise<Found[]> {
        const n = Math.max(1, step.n ?? 1), r = Math.min(step.r, SLIME_MAX);
        const res = await this.pool.run({op: 'slime', seed: this.seed, x: Math.round(a.x), z: Math.round(a.z), r, n, k, range: SLIME_RANGE});
        return (res.found as any[]).map(f => n > 1
            ? {x: f.x, z: f.z, dim: 'overworld' as Dim, label: `${f.count} slime chunks`, d: f.d, detail: `AFK spot with ${f.count} slime chunks wholly within ${SLIME_RANGE} blocks (slimes don't spawn in mushroom fields)`}
            : {x: f.x, z: f.z, dim: 'overworld' as Dim, label: 'Slime chunk', d: f.d, detail: `chunk ${f.x >> 4}, ${f.z >> 4}: blocks ${f.x - 8}…${f.x + 7}, ${f.z - 8}…${f.z + 7}, below Y 40`});
    }
    /** The terrain's top solid block on a grid (n × n columns, `step` apart, centred on c, out to R and two steps beyond), from
     *  the generator's noise column on the workers, a band of rows each. */
    private async terrain(c: Pt, R: number, step: number): Promise<Grid> {
        const pad = 2 * step, x0 = Math.floor((c.x - R - pad) / step) * step, z0 = Math.floor((c.z - R - pad) / step) * step;
        const n = Math.ceil((2 * (R + pad)) / step) + 1, band = Math.max(1, Math.ceil(n / (this.workers * 4)));
        const top = new Int16Array(n * n), wet = new Uint8Array(n * n), jobs = [];
        for (let j = 0; j < n; j += band) {
            const rows = Math.min(band, n - j);
            jobs.push(this.pool.run({op: 'heights', seed: this.seed, dim: 'overworld', x0, z0: z0 + j * step, nx: n, nz: rows, step})
                .then((r: any) => { top.set(r.top, j * n); wet.set(r.wet, j * n); }));
        }
        await Promise.all(jobs);
        return {x0, z0, n, step, top, wet};
    }
    /** Areas of the terrain at or above / below a height, or islands, within r of a: each at its highest point (above), its
     *  lowest (below) or its middle (an island). The heights are the game's own (the noise column, before caves, trees and
     *  structures), exact at each column; between the grid's columns it is a sample. */
    private async heights(step: Step, a: Pt, k: number): Promise<Found[]> {
        const r = Math.min(step.r, HEIGHT_MAX), g = await this.terrain(a, r, heightStep(r)), m = step.m ?? 'above';
        return heightAreas(g, step).map(ar => {
            const p = {x: g.x0 + ar.i * g.step, z: g.z0 + ar.j * g.step}, size = (ar.cells * g.step * g.step).toLocaleString('en-GB');
            return {...p, y: ar.y, dim: 'overworld' as Dim, d: dist(a, p),
                label: m === 'island' ? 'Island' : `Ground at Y ${ar.y}`,
                detail: m === 'island' ? `about ${size} blocks² of land with water all round, up to Y ${ar.top} (sampled every ${g.step} blocks)`
                    : m === 'above' ? `the highest point of about ${size} blocks² at or above Y ${step.y ?? 150} (sampled every ${g.step} blocks)`
                    : `the lowest point of about ${size} blocks² at or below Y ${step.y ?? 40}${ar.wet ? ', under water' : ''} (sampled every ${g.step} blocks)`};
        }).filter(f => f.d <= r).sort((p, q) => p.d - q.d).slice(0, k);
    }

    /** Every chunk within r of a (in `dim`), generated in full on the finds workers, once per search engine whichever step or
     *  path asked: their finds and blocks kept per chunk (keys `dim|cx,cz`). → the chunks within r. */
    private async generate(a: Pt, r: number, dim: Dim): Promise<string[]> {
        const want: string[] = [], todo: [number, number][] = [];
        for (let cz = Math.floor((a.z - r) / 16); cz <= Math.floor((a.z + r) / 16); cz++) for (let cx = Math.floor((a.x - r) / 16); cx <= Math.floor((a.x + r) / 16); cx++) {
            const nx = Math.max(cx * 16, Math.min(a.x, cx * 16 + 15)), nz = Math.max(cz * 16, Math.min(a.z, cz * 16 + 15));
            if (Math.hypot(nx - a.x, nz - a.z) > r) continue;
            want.push(`${dim}|${cx},${cz}`);
            if (!this.decorated.has(want.at(-1)!)) todo.push([cx, cz]);
        }
        if (!todo.length) return want;
        const pool = await this.findsPool();
        // 4 × 4 chunk groups: a worker decorates a group's chunks on one shared neighbourhood
        const groups = new Map<string, [number, number][]>();
        for (const c of todo) { const g = (c[0] >> 2) + ',' + (c[1] >> 2); if (!groups.has(g)) groups.set(g, []); groups.get(g)!.push(c); }
        let done = 0;
        this.onStatus(`Generating ${todo.length.toLocaleString('en-GB')} chunks in full near ${Math.round(a.x)}, ${Math.round(a.z)}${dim === 'nether' ? ' (Nether)' : ''} (slower)…`);
        const add = (map: Map<string, any[]>, key: string, f: any[]) => {
            let l = map.get(key); if (!l) map.set(key, l = []);
            if (!l.some(g => g[0] === f[0] && g[1] === f[1] && g[2] === f[2] && g[3] === f[3])) l.push(f);
        };
        await Promise.all([...groups.values()].map(chunks => pool.run({op: 'finds', seed: this.seed, chunks, dim}).then((res: any) => {
            for (const f of res.finds as any[]) add(this.chunkFinds, `${dim}|${f[1] >> 4},${f[3] >> 4}`, f);
            for (const b of res.blocks ?? []) add(this.chunkBlocks, `${dim}|${b[1] >> 4},${b[3] >> 4}`, b);
            for (const [cx, cz] of chunks) this.decorated.add(`${dim}|${cx},${cz}`);
            done += chunks.length;
            this.sub(done / todo.length);
        })));
        return want;
    }

    /** Ore veins within r (at most FIND_MAX) of a: the chunks around generated in full (generate()), the step's ore blocks
     *  grouped into veins (blocks touching, edges and corners too), the veins of at least n blocks, nearest first. Each at its
     *  highest block (Copy /tp goes there), with every block listed. */
    private async ores(step: Step, a: Pt, dim: Dim, k: number): Promise<Found[]> {
        const O = ORES[step.s ?? 'diamond'] ?? ORES.diamond, r = Math.min(step.r, FIND_MAX), n = Math.max(1, step.n ?? 1);
        const want = await this.generate(a, r, dim), blocks: [number, number, number][] = [];
        for (const key of want) for (const b of this.chunkBlocks.get(key) ?? []) if (b[0] === (step.s ?? 'diamond')) blocks.push([b[1], b[2], b[3]]);
        const veins = veinsOf(blocks).filter(v => v.some(([x, , z]) => dist(a, {x, z}) <= r));
        const all = veins.reduce((t, v) => t + v.length, 0);
        const out: Found[] = [];
        for (const v of veins) {
            if (v.length < n) continue;
            const top = v.reduce((p, q) => q[1] > p[1] ? q : p), p = {x: top[0], z: top[2]};
            out.push({...p, y: top[1], dim, d: dist(a, p), block: true,
                label: `${O.label} (${v.length === 1 ? 'one block' : `a vein of ${v.length}`})`,
                detail: `${v.length === 1 ? 'the block' : `its ${v.length} blocks`} (x y z): ${v.map(b => b.join(' ')).join(' · ')}. In all, ${all.toLocaleString('en-GB')} ${O.label.toLowerCase()} blocks in ${veins.length.toLocaleString('en-GB')} vein${veins.length === 1 ? '' : 's'} within ${r} blocks (the chunks were generated in full)`});
        }
        return out.filter(f => f.d <= r).sort((p, q) => p.d - q.d).slice(0, k);
    }

    /** The loot tool's workers (loot-api.js: the structure templates and loot tables, ~1 MB more), started when first needed. */
    private lootPool(): Promise<any> {
        return this.lootP ??= (async () => {
            if (this.lootPoolOf) return this.lpool = await this.lootPoolOf();
            const api: any = await load('/demo/loot-api.js');
            const pool = new api.LootPool(Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 4) - 1)));
            await api.loadLootData({version: this.version, onProgress: (t: string) => this.onStatus(t), onReady: (pack: any, loot: any) => pool.data(pack, loot)});
            if (this.stopped) { pool.terminate(); throw new Error('stopped'); }
            return this.lpool = pool;
        })();
    }
    /** Chests (barrels, chest minecarts: every loot container but suspicious sand) within r (at most FIND_MAX) of a whose loot
     *  holds the step's item: the loot tool's own scan of the area (structures' containers and every dungeon's, and what each
     *  holds when first opened), nearest first. A container whose loot depends on the order the game generates the chunks
     *  around it (the loot tool decorates each chunk both ways) counts if either way holds the item, and says so. */
    private async chests(step: Step, a: Pt, dim: Dim, k: number): Promise<Found[]> {
        if (!lootWorks(this.version)) throw new Error(`Chest loot works on 1.21 and later (this is ${this.version}): pick a newer version, or take out the chest step.`);
        const item = step.s ?? 'enchanted_golden_apple', ench = item === 'enchanted_book' ? step.v : undefined, r = Math.min(step.r, FIND_MAX);
        const x = Math.round(a.x), z = Math.round(a.z), key = `${dim}|${x}|${z}|${r}`;
        if (!this.lootScans.has(key)) {
            const p = (async () => {
                const pool = await this.lootPool();
                this.onStatus(`Opening every chest within ${r} blocks of ${x}, ${z}${dim === 'nether' ? ' (Nether)' : ''} (slower)…`);
                return (await pool.scan({seed: this.seed, dim, x, z, radius: r, dungeons: true}, (q: any) => this.sub(q.n ? (q.i + 1) / q.n : 0))).chests as any[];
            })();
            p.catch(() => this.lootScans.delete(key));
            this.lootScans.set(key, p);
        }
        const out: Found[] = [];
        for (const c of await this.lootScans.get(key)!) {
            if (c.kind === 'brushable' || !c.slots) continue;
            const p = {x: c.x, z: c.z}, d = dist(a, p);
            if (d > r) continue;
            const mine = lootCount(c.slots, item, ench), other = c.alt?.slots ? lootCount(c.alt.slots, item, ench) : null;
            if (!mine.n && !other?.n) continue;
            const got = mine.n ? mine : other!, what = pretty(`${pretty(c.structure)} ${c.kind === 'minecart' ? 'chest minecart' : /barrel/.test(c.block ?? '') ? 'barrel' : 'chest'}`.trim());
            const name = item === 'enchanted_book' && ench ? `enchanted book (${enchLabel(ench)} ${[...new Set(got.levels)].sort().map(l => ROMAN[l] ?? l).join(', ')})` : (LOOT_ITEMS[item]?.label ?? item).toLowerCase();
            const order = c.order === 'seed' ? (mine.n && other?.n ? '. If the game builds the chunks next to it first, it holds other loot, with the item too'
                    : mine.n ? '. If the game builds the chunks next to it first, it holds other loot, without the item'
                    : '. Only if the game builds the chunks next to it first: built the other way round, its loot is different')
                : c.order === 'alone' ? '. It\'s only there if the game builds its chunk before the ones next to it'
                : c.order === 'shared' ? '. It\'s only there if the game builds the chunks next to it first' : '';
            out.push({...p, y: c.y, dim, d, block: true, label: `${what} with ${got.n === 1 ? (/^[aeiou]/.test(name) ? 'an ' : 'a ') + name : `${got.n} × ${name}`}`,
                detail: `holds ${stacks((mine.n ? c : c.alt).slots)} when first opened (loot table: ${String(c.table).replace('minecraft:chests/', '').replace(/_/g, ' ')})${order}`});
        }
        return out.sort((p, q) => p.d - q.d).slice(0, k);
    }

    /** Decoration finds within r (at most FIND_MAX) of a: every chunk around generated in full on the finds workers (the
     *  Explorer's own pipeline: noise, surface, caves, structures, then decoration, which reports where it places a dungeon,
     *  a well, a fossil or a geode). Chunks are generated once per search engine, whichever step or path asked. */
    private async finds(step: Step, a: Pt, k: number): Promise<Found[]> {
        const F = FINDS[step.s ?? 'dungeon'] ?? FINDS.dungeon, r = Math.min(step.r, FIND_MAX), ids = new Set(F.ids.map(x => 'minecraft:' + x));
        const want = await this.generate(a, r, 'overworld');
        const out: Found[] = [], kind = step.v ? F.kinds?.[step.v] : undefined;
        for (const key of want) for (const f of this.chunkFinds.get(key) ?? []) {
            if (!ids.has(f[0]) || (kind && (kind.id ? f[0] !== 'minecraft:' + kind.id : String(f[4] ?? '').toLowerCase() !== step.v))) continue;
            const p = {x: f[1], z: f[3]}, d = dist(a, p);
            if (d > r) continue;
            const deep = /_deep$|_lower$/.test(f[0]), lake = /lake_lava/.test(f[0]);
            out.push({...p, y: f[2], dim: 'overworld', d,
                label: f[4] ? `Dungeon (${f[4].toLowerCase()} spawner)` : lake ? `Lava lake (${/_surface$/.test(f[0]) ? 'at the surface' : 'underground'})` : F.label,
                detail: (lake ? `the middle of a lake of ${f[6]} lava blocks, its top layer at Y ${f[2]}` : `at Y ${f[2]}${deep && F.ids.length > 1 ? ' (the deep kind)' : ''}`)
                    + `: where the game's decoration places it (the chunks were generated in full)`
                    // f[5] (exact.js takeFinds): it depends on which chunks around it the game decorates first
                    + (f[5] === undefined ? '' : f[5] ? `; it may have a ${f[5].toLowerCase()} spawner instead, depending on the order the game generates the chunks around it` : '; it may not be there: it depends on the order the game generates the chunks around it')});
        }
        return out.sort((p, q) => p.d - q.d).slice(0, k);
    }

    /** The nearest structures within r of a, at the position /locate reports. */
    private async structures(step: Step, a: Pt, dim: Dim, k: number): Promise<Found[]> {
        const {set, filter, label} = this.target(step);
        const res = await this.pool.nearest({seed: this.seed, dim, set, x: a.x, z: a.z, n: k + 4, filter, maxDist: step.r + 200});
        return (res.starts as any[]).map(st => ({x: st.lx ?? st.x, z: st.lz ?? st.z, y: st.y, dim, label: labelOf(label, st), d: dist(a, {x: st.lx ?? st.x, z: st.lz ?? st.z})}))
            .filter(f => f.d <= step.r).sort((p, q) => p.d - q.d).slice(0, k);
    }

    /** The nearest separate patches of a biome within r of a, each at its middle (the Explorer's biome stepping). */
    private async biomes(step: Step, a: Pt, k: number): Promise<Found[]> {
        const id = this.VBIOMES.indexOf('minecraft:' + step.b), out: Found[] = [], skip: number[] = [];
        if (id < 0) return out;
        const total = Math.min(this.spiralLength(Math.ceil(step.r / 32)), this.spiralLength(200));
        while (out.length < k && !this.stopped) {
            const hit = await this.biomeHit([id], a, total, skip);
            if (!hit || dist(a, hit) > step.r) break;
            const p = await this.pool.run({op: 'patch', seed: this.seed, dim: 'overworld', ids: [id], x: hit.x, y: hit.y, z: hit.z});
            for (const c of p.cells) skip.push(c);
            out.push({x: p.mid.x, z: p.mid.z, y: p.mid.y, dim: 'overworld', label: biomeLabel(step.b!), d: dist(a, p.mid), detail: `about ${(p.samples * 1024).toLocaleString('en-GB')} blocks²`});
        }
        return out;
    }
    /** /locate biome over the spiral, in ranges, a batch of one range a worker at a time (a near patch doesn't wait for the
     *  far ranges); the answer is the first hit along the spiral. */
    private async biomeHit(ids: number[], a: Pt, total: number, skip: number[]) {
        const bounds = [0, Math.min(total, 1024)];
        while (bounds.at(-1)! < total) bounds.push(Math.min(total, bounds.at(-1)! + 6144));
        const ask = (i: number) => this.pool.run({op: 'biome', seed: this.seed, dim: 'overworld', ids, x: Math.round(a.x), y: 64, z: Math.round(a.z), i0: bounds[i], i1: bounds[i + 1], skip});
        for (let i = 0; i < bounds.length - 1 && !this.stopped; i += this.workers) {
            const jobs = Array.from({length: Math.min(this.workers, bounds.length - 1 - i)}, (_, k) => ask(i + k));
            for (const j of jobs) { const r = await j; if (r.hit) return r.hit; }
        }
        return null;
    }

    /** Groups of n structures whose outlines all fit within the farm range of one AFK spot, that spot within r of a. */
    private async clusters(step: Step, a: Pt, dim: Dim, k: number): Promise<Found[]> {
        const {set, filter} = this.target(step), range = CLUSTERS[step.s!]?.range ?? 128;
        const res = await this.pool.nearest({seed: this.seed, dim, set, x: a.x, z: a.z, n: 400, filter, maxDist: step.r + 2 * range, timeLimit: 60000});
        return (await this.groups(step, a, dim, res.starts)).filter(f => f.d <= step.r).sort((p, q) => p.d - q.d).slice(0, k);
    }
    /** Every group of n of these structures that one AFK spot reaches: their centres close enough, then every corner of every
     *  outline (the structure's real pieces) within range of the spot (the smallest circle around them). d: the spot from a. */
    private async groups(step: Step, a: Pt, dim: Dim, sts: any[]): Promise<Found[]> {
        const {set, label} = this.target(step), n = Math.max(2, step.n ?? 2), range = CLUSTERS[step.s!]?.range ?? 128;
        const near = (p: any, q: any) => Math.hypot(p.x - q.x, p.z - q.z) <= 2 * range + 64;
        const groups: any[][] = [];
        const grow = (g: any[], from: number) => {
            if (g.length === n) { groups.push(g); return; }
            for (let i = from; i < sts.length; i++) if (g.every(m => near(m, sts[i]))) grow([...g, sts[i]], i + 1);
        };
        for (let i = 0; i < sts.length && groups.length < 2000; i++) grow([sts[i]], i + 1);
        const out: Found[] = [];
        for (const g of groups) {
            if (this.stopped) break;
            const boxes = await Promise.all(g.map(st => this.box(set, st, dim)));
            const corners = boxes.flatMap(b => [{x: b[0], z: b[2]}, {x: b[3] + 1, z: b[2]}, {x: b[0], z: b[5] + 1}, {x: b[3] + 1, z: b[5] + 1}]);
            const c = enclosing(corners);
            if (c.r > range) continue;
            const spot = {x: Math.round(c.x), z: Math.round(c.z)};
            out.push({...spot, dim, label: `${n} ${CLUSTERS[step.s!]?.label ?? label}`, d: dist(a, spot),
                detail: `AFK spot within ${Math.ceil(c.r)} blocks of every part (range ${range})`,
                members: g.map(st => ({x: st.lx ?? st.x, z: st.lz ?? st.z, label: labelOf(label, st)}))});
        }
        return out;
    }
    private async box(set: string, st: any, dim: Dim = 'overworld'): Promise<number[]> {
        const key = set + '|' + st.cx + '|' + st.cz;
        if (!this.details.has(key)) this.details.set(key, this.pool.run({op: 'detail', seed: this.seed, dim, set, cx: st.cx, cz: st.cz}).then((d: any) => d.detail?.bb ?? null));
        return (await this.details.get(key)) ?? [st.x - 4, 0, st.z - 4, st.x + 4, 0, st.z + 4];
    }
}

/** A find's matches per block², from FINDS' rates (a dungeon's mob: its share). */
interface Grid { x0: number; z0: number; n: number; step: number; top: Int16Array; wet: Uint8Array }
/** The areas of a terrain grid that match a height step: 4-connected columns at or above y ('above'), at or below y ('below'),
 *  or dry land above the sea (63) whose every neighbour is water and which doesn't reach the grid's edge ('island'). Each
 *  with its chosen column (i, j), that column's height y, its size in columns, its highest point and whether it is wet. */
export function heightAreas(g: Grid, s: Step) {
    const {n, top, wet} = g, m = s.m ?? 'above', Y = s.y ?? (m === 'below' ? 40 : 150), SEA = 63;
    const land = (p: number) => !wet[p] && top[p] >= SEA;
    const ok = m === 'island' ? land : m === 'above' ? (p: number) => top[p] >= Y : (p: number) => top[p] <= Y;
    const seen = new Uint8Array(n * n), out: {i: number; j: number; y: number; cells: number; top: number; wet: boolean}[] = [];
    for (let p0 = 0; p0 < n * n; p0++) {
        if (seen[p0] || !ok(p0)) continue;
        const cells = [p0]; seen[p0] = 1;
        let edge = false, shore = true;
        for (let q = 0; q < cells.length; q++) {
            const p = cells[q], i = p % n, j = (p - i) / n;
            if (i === 0 || j === 0 || i === n - 1 || j === n - 1) edge = true;
            for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                const ni = i + di, nj = j + dj;
                if (ni < 0 || nj < 0 || ni >= n || nj >= n) continue;
                const np = nj * n + ni;
                if (ok(np)) { if (!seen[np]) { seen[np] = 1; cells.push(np); } }
                else if (m === 'island' && !wet[np]) shore = false;
            }
        }
        if (m === 'island' && (edge || !shore)) continue;
        let pick = cells[0], hi = -Infinity;
        if (m === 'island') {   // the column nearest the mean of them all, so it is on the island even for a crescent
            let mi = 0, mj = 0;
            for (const p of cells) { mi += p % n; mj += Math.floor(p / n); }
            mi /= cells.length; mj /= cells.length;
            let bd = Infinity;
            for (const p of cells) { const d = (p % n - mi) ** 2 + (Math.floor(p / n) - mj) ** 2; if (d < bd) { bd = d; pick = p; } }
        } else for (const p of cells) if (m === 'above' ? top[p] > top[pick] : top[p] < top[pick]) pick = p;
        for (const p of cells) hi = Math.max(hi, top[p]);
        out.push({i: pick % n, j: Math.floor(pick / n), y: top[pick], cells: cells.length, top: hi, wet: !!wet[pick]});
    }
    return out;
}

const biomeLabel = (b: string) => b.split('_').map((w, i) => i ? w : w[0].toUpperCase() + w.slice(1)).join(' ');
const labelOf = (label: string, st: any) => {
    const t = String(st.id ?? '').replace('minecraft:', '').replace(/^village_/, '');
    if (!/^(minecraft:)?village_/.test(String(st.id))) return label;
    const pre = label.replace(/\s*[Vv]illage$/, '');   // a variant: 'Zombie village' → 'Zombie savanna village'
    return pre ? `${pre} ${t} village` : `${t[0].toUpperCase() + t.slice(1)} village`;
};

const fromOf = (f: any, i: number): From | undefined =>
    f === 'start' || f === 's' || f === 'o' ? f : Number.isInteger(f) && f >= 0 && f < i ? f : Array.isArray(f) ? [Math.round(+f[0] || 0), Math.round(+f[1] || 0)] : undefined;
/** A chain in the link (compact JSON, base64url) and back. */
export function encodeChain(c: Omit<Chain, 'seed'>) { return btoa(JSON.stringify(c)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
export function decodeChain(t: string): Omit<Chain, 'seed'> | null {
    try {
        const c = JSON.parse(atob(t.replace(/-/g, '+').replace(/_/g, '/')));
        const start: Start = c.start === 's' || c.start === 'o' ? c.start : Array.isArray(c.start) ? [Math.round(+c.start[0] || 0), Math.round(+c.start[1] || 0)] : 'o';
        const steps: Step[] = (Array.isArray(c.steps) ? c.steps : []).slice(0, 8).filter((s: any, i: number) => ['structure', 'biome', 'cluster', 'slime', 'height', 'find', 'ore', 'loot'].includes(s?.k) && (s.k !== 'find' && s.k !== 'ore' && s.k !== 'loot' || i > 0))
            .map((s: any, i: number) => ({k: s.k, s: s.s && String(s.s).slice(0, 40), b: s.b && String(s.b).slice(0, 40), v: s.v && String(s.v).slice(0, 20), n: s.n ? (s.k === 'slime' ? Math.min(60, Math.max(1, Math.round(s.n))) : s.k === 'ore' ? Math.min(16, Math.max(1, Math.round(s.n))) : Math.min(4, Math.max(2, Math.round(s.n)))) : undefined,
                m: ['above', 'below', 'island'].includes(s.m) ? s.m : undefined, y: typeof s.y === 'number' && Number.isFinite(s.y) ? Math.min(320, Math.max(-64, Math.round(+s.y))) : undefined, r: Math.min(30000, Math.max(16, Math.round(+s.r || 500))), w: s.w === 'nether' || s.w === 'overworld' ? s.w : undefined, f: s.k === 'find' || s.k === 'ore' || s.k === 'loot' ? (Number.isInteger(s.f) && s.f >= 0 && s.f < i ? s.f : undefined) : fromOf(s.f, i)}));
        return steps.length ? {start, steps} : null;
    } catch { return null; }
}
