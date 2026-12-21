// sample-pack.js — Seedcraft's own small world-generation data pack (#29), written for the project (no one else's files), so
// anyone can try data packs in the Explorer without finding one first, and so the tests have a pack that's free to share.
//
//   import {samplePackFiles, SAMPLE_PACK_NAME} from '/demo/sample-pack.js';
//   const pack = await readPack(samplePackFiles(), SAMPLE_PACK_NAME);   // datapack.js: a Map path → bytes, as a folder gives
//   node tools/vtest/sample-pack.mjs <dir>                             // writes it as a folder (for a server's datapacks/)
//
// What it changes, so each part of pack support shows on the map:
// - its own biome, Blossom Meadow (cherry trees and meadow flowers; a pack biome gets a page id, a colour and a name);
// - the overworld's biome source: a short list of biomes of its own choosing (a pack's dimension file);
// - its own structure, Meadow Outpost, in its own structure set (a pack's namespace, its own tag, registry order);
// - the game's villages: closer together (a vanilla file replaced) and in Blossom Meadows too (a vanilla tag added to).
export const SAMPLE_PACK_NAME = 'Seedcraft sample pack';
const NS = 'seedcraft_sample';

const ALL = [-1, 1];
const entry = (biome, p) => ({biome, parameters: {temperature: ALL, humidity: ALL, continentalness: ALL, erosion: ALL, weirdness: ALL, depth: 0, offset: 0, ...p}});
const LAND = {continentalness: [-0.11, 1], erosion: [-0.78, 1]};   // (26.4 refuses entries that overlap: the peaks take the low erosion)

const FILES = {
    'pack.mcmeta': {pack: {description: 'Seedcraft sample pack: a biome, a structure and closer villages', min_format: 121, max_format: 129}},
    'data/minecraft/dimension/overworld.json': {
        type: 'minecraft:overworld',
        generator: {
            type: 'minecraft:noise', settings: 'minecraft:overworld',
            biome_source: {type: 'minecraft:multi_noise', biomes: [
                entry('minecraft:deep_ocean', {continentalness: [-1.2, -0.455]}),
                entry('minecraft:ocean', {continentalness: [-0.455, -0.19]}),
                entry('minecraft:beach', {continentalness: [-0.19, -0.11]}),
                entry('minecraft:stony_peaks', {continentalness: [0.3, 1], erosion: [-1, -0.78]}),
                entry('minecraft:snowy_plains', {...LAND, temperature: [-1, -0.45]}),
                entry(`${NS}:blossom_meadow`, {...LAND, temperature: [-0.45, 0.2], humidity: [0.1, 1]}),
                entry('minecraft:plains', {...LAND, temperature: [-0.45, 0.2], humidity: [-1, 0.1]}),
                entry('minecraft:forest', {...LAND, temperature: [0.2, 0.55]}),
                entry('minecraft:desert', {...LAND, temperature: [0.55, 1]}),
            ]},
        },
    },
    [`data/${NS}/worldgen/biome/blossom_meadow.json`]: {
        has_precipitation: true, temperature: 0.5, downfall: 0.8,
        attributes: {'minecraft:visual/sky_color': '#7ba4ff'},
        effects: {water_color: '#5db7ef', grass_color: '#b6db61', foliage_color: '#b6db61'},
        carvers: ['minecraft:cave', 'minecraft:cave_extra_underground', 'minecraft:canyon'],
        features: [
            [],
            ['minecraft:lake_lava_underground', 'minecraft:lake_lava_surface'],
            ['minecraft:amethyst_geode'],
            ['minecraft:monster_room', 'minecraft:monster_room_deep'],
            [],
            [],
            ['minecraft:ore_dirt', 'minecraft:ore_gravel', 'minecraft:ore_granite_upper', 'minecraft:ore_granite_lower', 'minecraft:ore_diorite_upper',
                'minecraft:ore_diorite_lower', 'minecraft:ore_andesite_upper', 'minecraft:ore_andesite_lower', 'minecraft:ore_tuff', 'minecraft:ore_coal_upper',
                'minecraft:ore_coal_lower', 'minecraft:ore_iron_upper', 'minecraft:ore_iron_middle', 'minecraft:ore_iron_small', 'minecraft:ore_gold',
                'minecraft:ore_gold_lower', 'minecraft:ore_redstone', 'minecraft:ore_redstone_lower', 'minecraft:ore_diamond', 'minecraft:ore_diamond_medium',
                'minecraft:ore_diamond_large', 'minecraft:ore_diamond_buried', 'minecraft:ore_lapis', 'minecraft:ore_lapis_buried', 'minecraft:ore_copper',
                'minecraft:underwater_magma', 'minecraft:disk_sand', 'minecraft:disk_clay', 'minecraft:disk_gravel'],
            [],
            ['minecraft:spring_water', 'minecraft:spring_lava'],
            ['minecraft:glow_lichen', 'minecraft:patch_tall_grass_2', 'minecraft:patch_grass_meadow', 'minecraft:flower_meadow', 'minecraft:flower_cherry',
                'minecraft:wildflowers_meadow', 'minecraft:trees_cherry'],
            ['minecraft:freeze_top_layer'],
        ],
    },
    [`data/${NS}/worldgen/structure/meadow_outpost.json`]: {
        type: 'minecraft:jigsaw', biomes: `#${NS}:has_meadow_outpost`, step: 'surface_structures', terrain_adaptation: 'beard_thin',
        start_pool: 'minecraft:pillager_outpost/base_plates', size: 7, start_height: {absolute: 0},
        project_start_to_heightmap: 'WORLD_SURFACE_WG', max_distance_from_center: 80, use_expansion_hack: true, spawn_overrides: {},
    },
    [`data/${NS}/worldgen/structure_set/meadow_outposts.json`]: {
        structures: [{structure: `${NS}:meadow_outpost`, weight: 1}],
        placement: {type: 'minecraft:random_spread', spacing: 12, separation: 4, salt: 20261217},
    },
    [`data/${NS}/tags/worldgen/biome/has_meadow_outpost.json`]: {values: [`${NS}:blossom_meadow`]},
    'data/minecraft/tags/worldgen/biome/has_structure/village_plains.json': {values: [`${NS}:blossom_meadow`]},
    'data/minecraft/worldgen/structure_set/villages.json': {
        structures: ['plains', 'desert', 'savanna', 'snowy', 'taiga'].map(k => ({structure: `minecraft:village_${k}`, weight: 1})),
        placement: {type: 'minecraft:random_spread', spacing: 16, separation: 6, salt: 10387312},
    },
};

/** The pack's files, as a folder gives them: Map path (from the pack's root) → bytes. */
export function samplePackFiles() {
    const enc = new TextEncoder();
    return new Map(Object.entries(FILES).map(([n, j]) => [n, enc.encode(JSON.stringify(j, null, 2) + '\n')]));
}
