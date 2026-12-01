// fallback.js — a stand-in "jar" for when the real one isn't available: hand-written models in the
// game's JSON format and procedural 16x16 textures, fed through the very same compiler.
import {hash2} from './world.js';

const cube = (all, tint) => ({elements: [{from: [0, 0, 0], to: [16, 16, 16], faces: Object.fromEntries(['down', 'up', 'north', 'south', 'west', 'east'].map(d =>
    [d, {texture: typeof all === 'string' ? all : all[d === 'up' ? 0 : d === 'down' ? 2 : 1], cullface: d, ...(tint ? {tintindex: 0} : {})}]))}]});
const cross = (tex, tint) => ({ambientocclusion: false, elements: [[0.8, 8, 15.2, 8], [8, 0.8, 8, 15.2]].map(([x0, z0, x1, z1]) => ({from: [x0, 0, z0], to: [x1, 16, z1],
    rotation: {origin: [8, 8, 8], axis: 'y', angle: 45, rescale: true}, shade: false,
    faces: Object.fromEntries((x0 === x1 ? ['west', 'east'] : ['north', 'south']).map(d => [d, {texture: tex, ...(tint ? {tintindex: 0} : {})}]))}))});
const tintTop = el => { el.faces.up.tintindex = 0; return el; };   // like the real model: only the top (and side overlay) take the biome colour
const MODELS = {
    stone: cube('stone'), deepslate: cube(['deepslate_top', 'deepslate', 'deepslate_top']), bedrock: cube('bedrock'), dirt: cube('dirt'),
    grass_block: {elements: [tintTop(cube(['grass_block_top', 'grass_block_side', 'dirt']).elements[0]),
        {from: [0, 0, 0], to: [16, 16, 16], faces: Object.fromEntries(['north', 'south', 'west', 'east'].map(d => [d, {texture: 'grass_block_side_overlay', cullface: d, tintindex: 0}]))}]},
    grass_block_snow: cube(['snow', 'grass_block_snow', 'dirt']), sand: cube('sand'), sandstone: cube(['sandstone_top', 'sandstone', 'sandstone_bottom']),
    gravel: cube('gravel'), clay: cube('clay'), snow_block: cube('snow'), oak_log: cube(['oak_log_top', 'oak_log', 'oak_log_top']),
    birch_log: cube(['birch_log_top', 'birch_log', 'birch_log_top']), spruce_log: cube(['spruce_log_top', 'spruce_log', 'spruce_log_top']),
    oak_leaves: cube('oak_leaves', true), birch_leaves: cube('birch_leaves', true), spruce_leaves: cube('spruce_leaves', true),
    short_grass: cross('short_grass', true), fern: cross('fern', true), tall_grass_bottom: cross('tall_grass_bottom', true), tall_grass_top: cross('tall_grass_top', true),
    dandelion: cross('dandelion'), poppy: cross('poppy'), cornflower: cross('cornflower'), oxeye_daisy: cross('oxeye_daisy'), azure_bluet: cross('azure_bluet'),
    dead_bush: cross('dead_bush'), seagrass: cross('seagrass'), kelp: cross('kelp'), kelp_plant: cross('kelp_plant'), sugar_cane: cross('sugar_cane', true),
    cactus: cube(['cactus_top', 'cactus_side', 'cactus_bottom']), coal_ore: cube('coal_ore'), iron_ore: cube('iron_ore'), copper_ore: cube('copper_ore'),
    deepslate_gold_ore: cube('deepslate_gold_ore'), deepslate_diamond_ore: cube('deepslate_diamond_ore'), deepslate_redstone_ore: cube('deepslate_redstone_ore'),
    deepslate_iron_ore: cube('deepslate_iron_ore'), obsidian: cube('obsidian'), cobblestone: cube('cobblestone'),
};
const STATES = {grass_block: {'snowy=false': 'grass_block', 'snowy=true': 'grass_block_snow'}, tall_grass: {'half=lower': 'tall_grass_bottom', 'half=upper': 'tall_grass_top'}};

// [base colour, pattern]; patterns: n = noise, s = speckle (ore), c = cross plant, l = leaves, g = grayscale (tinted in-game)
const C = {
    stone: [[125, 125, 125], 'n'], deepslate: [[80, 80, 86], 'n'], deepslate_top: [[84, 84, 90], 'n'], bedrock: [[70, 70, 70], 'n2'], dirt: [[134, 96, 67], 'n'],
    grass_block_top: [[190, 190, 190], 'g'], grass_block_side: [[134, 96, 67], 'n'], grass_block_side_overlay: [[190, 190, 190], 'top'],
    grass_block_snow: [[134, 96, 67], 'snowtop'], snow: [[240, 248, 250], 'n'], sand: [[219, 206, 160], 'n'], sandstone: [[214, 200, 152], 'bands'],
    sandstone_top: [[218, 205, 158], 'n'], sandstone_bottom: [[210, 196, 148], 'n'], gravel: [[134, 126, 124], 'n2'], clay: [[160, 166, 179], 'n'],
    oak_log: [[104, 83, 50], 'bark'], oak_log_top: [[168, 136, 84], 'rings'], birch_log: [[216, 215, 210], 'birch'], birch_log_top: [[193, 179, 135], 'rings'],
    spruce_log: [[58, 42, 26], 'bark'], spruce_log_top: [[110, 84, 52], 'rings'], oak_leaves: [[190, 190, 190], 'l'], birch_leaves: [[190, 190, 190], 'l'],
    spruce_leaves: [[190, 190, 190], 'l'], short_grass: [[190, 190, 190], 'c'], fern: [[190, 190, 190], 'c'], tall_grass_bottom: [[190, 190, 190], 'c'],
    tall_grass_top: [[190, 190, 190], 'c'], dandelion: [[245, 220, 40], 'flower'], poppy: [[220, 30, 30], 'flower'], cornflower: [[70, 100, 230], 'flower'],
    oxeye_daisy: [[240, 240, 230], 'flower'], azure_bluet: [[200, 215, 240], 'flower'], dead_bush: [[140, 100, 50], 'c'], seagrass: [[60, 140, 60], 'c'],
    kelp: [[70, 130, 40], 'c'], kelp_plant: [[70, 130, 40], 'c'], sugar_cane: [[170, 200, 120], 'c'], cactus_side: [[80, 130, 40], 'n'], cactus_top: [[90, 140, 50], 'n'],
    cactus_bottom: [[90, 140, 50], 'n'], coal_ore: [[40, 40, 40], 's'], iron_ore: [[216, 175, 147], 's'], copper_ore: [[224, 128, 80], 's'],
    deepslate_gold_ore: [[250, 220, 60], 'sd'], deepslate_diamond_ore: [[90, 220, 220], 'sd'], deepslate_redstone_ore: [[200, 20, 20], 'sd'],
    deepslate_iron_ore: [[216, 175, 147], 'sd'], obsidian: [[30, 20, 45], 'n'], cobblestone: [[120, 120, 120], 'n2'],
    water_still: [[52, 94, 200], 'water'], lava_still: [[230, 110, 20], 'lava'],
};
function paint(name) {
    const [base, pat] = C[name] ?? [[255, 0, 255], 'n'], frames = pat === 'water' || pat === 'lava' ? 8 : 1, d = new Uint8Array(16 * 16 * frames * 4);
    const set = (x, y, c, a = 255) => { const o = (y * 16 + x) * 4; d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = a; };
    const mul = (c, k) => c.map(v => Math.max(0, Math.min(255, v * k)));
    for (let y = 0; y < 16 * frames; y++) for (let x = 0; x < 16; x++) {
        const fy = y & 15, f = y >> 4, r = hash2(name.length * 977 + name.charCodeAt(0), x, fy), r2 = hash2(name.charCodeAt(1) * 131, x >> 1, fy >> 1);
        switch (pat) {
            case 'g': set(x, y, mul(base, 0.85 + 0.3 * r)); break;
            case 'top': set(x, y, mul(base, 0.85 + 0.3 * r), fy < 3 + (r2 < 0.5 ? 1 : 0) ? 255 : 0); break;
            case 'snowtop': set(x, y, fy < 3 + (r2 < 0.5 ? 1 : 0) ? mul([240, 248, 250], 0.95 + 0.05 * r) : mul(base, 0.78 + 0.4 * r)); break;
            case 'l': set(x, y, mul(base, 0.7 + 0.5 * r), r2 < 0.2 && r < 0.6 ? 0 : 255); break;
            case 'c': { const blade = (x * 7 + 3) % 5 === 0 || (x * 3 + 1) % 7 === 0; set(x, y, mul(base, 0.75 + 0.4 * r), blade && fy > 2 + (x % 4) * 2 ? 255 : 0); break; }
            case 'flower': { const stem = x === 7 || x === 8, head = Math.hypot(x - 7.5, fy - 5) < 3.2; set(x, y, head ? mul(base, 0.85 + 0.2 * r) : [60, 130, 40], head || (stem && fy > 6) ? 255 : 0); break; }
            case 's': case 'sd': set(x, y, r2 < 0.25 && r < 0.7 ? base : mul(pat === 's' ? [125, 125, 125] : [80, 80, 86], 0.82 + 0.22 * r)); break;
            case 'bark': set(x, y, mul(base, (x % 4 === 0 ? 0.7 : 1) * (0.85 + 0.25 * r))); break;
            case 'birch': set(x, y, r2 < 0.12 ? [40, 40, 40] : mul(base, 0.9 + 0.12 * r)); break;
            case 'rings': { const dd = Math.hypot(x - 7.5, fy - 7.5); set(x, y, dd > 6.5 ? mul(base, 0.6) : mul(base, 0.85 + 0.15 * Math.sin(dd * 2.2))); break; }
            case 'bands': set(x, y, mul(base, (fy % 5 === 0 ? 0.86 : 1) * (0.95 + 0.08 * r))); break;
            case 'n2': set(x, y, mul(base, 0.6 + 0.7 * r)); break;
            case 'water': set(x, y, mul(base, 0.85 + 0.25 * Math.sin((x + fy * 0.6 + f * 2) * 0.8 + r)), 170); break;
            case 'lava': set(x, y, mul(base, 0.8 + 0.35 * Math.sin((x * 0.7 - fy * 0.5 + f * 1.6) + r * 2))); break;
            default: set(x, y, mul(base, 0.82 + 0.3 * r));
        }
    }
    return {w: 16, h: 16 * frames, data: d};
}
export function fallbackSource() {
    return {
        fallback: true, structures: null,
        json: path => {
            let m = /blockstates\/(.+)\.json$/.exec(path);
            if (m) { const n = m[1]; if (STATES[n]) return {variants: Object.fromEntries(Object.entries(STATES[n]).map(([k, v]) => [k, {model: 'block/' + v}]))};
                return MODELS[n] ? {variants: {'': {model: 'block/' + n}}} : null; }
            m = /models\/block\/(.+)\.json$/.exec(path);
            return m ? MODELS[m[1]] ?? null : null;
        },
        image: async n => n.startsWith('../') ? null : paint(n),
        mcmeta: n => n === 'water_still' || n === 'lava_still' ? {animation: {frametime: 3}} : null,
    };
}
