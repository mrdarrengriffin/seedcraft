// legacy-assets.js — any version's client jar as the asset compiler expects it (assets.js jarSource reads 1.13+ names).
// Older jars keep their textures elsewhere, under other names, and hold no block models for the approximate world's blocks:
//
//   1.13+       assets/minecraft/textures/block/<name>.png, blockstates and models     → the jar's own files; a block the
//               version doesn't have yet (deepslate before 1.17, short_grass before 1.20.3…) borrows an older one's
//   1.6–1.12    assets/minecraft/textures/blocks/<old name>.png                         ┐ the stand-in models (fallback.js),
//   1.5         textures/blocks/<old name>.png                                         │ dressed in the version's own
//   …–1.4.7     terrain.png, one 16×16 atlas (back to rd-132211)                       ┘ textures
//
// Biome colours: from the jar's colour maps (assets/…/colormap/ or misc/<grass|foliage>color.png). A jar without them (before
// Alpha 1.2) draws its grass and leaves already green, so those models lose their tint.
import {fallbackSource} from './fallback.js';

/** Blocks the approximate world places that older versions don't have: the block each borrows (blockstates, 1.13+). */
const SUBSTITUTE = {short_grass: ['grass'], deepslate: ['stone'], deepslate_gold_ore: ['gold_ore'], deepslate_diamond_ore: ['diamond_ore'],
    deepslate_redstone_ore: ['redstone_ore'], deepslate_iron_ore: ['iron_ore'], copper_ore: ['stone'], cornflower: ['blue_orchid', 'poppy']};

/** A 1.13+ texture name → [its old names (1.5–1.12, both folders), its tiles in terrain.png (first one present wins)].
 *  Names with no old texture at all (kelp, seagrass) draw nothing. */
const OLD = {
    stone: [['stone'], [1]], deepslate: [['stone'], [1]], deepslate_top: [['stone'], [1]], bedrock: [['bedrock'], [17]], dirt: [['dirt'], [2]],
    grass_block_top: [['grass_top'], [0]], grass_block_side: [['grass_side'], [3]], grass_block_side_overlay: [['grass_side_overlay'], [38]],
    grass_block_snow: [['grass_side_snowed', 'snow_side'], [68, 3]], snow: [['snow'], [66]], sand: [['sand'], [18]], gravel: [['gravel'], [19]],
    sandstone: [['sandstone_normal', 'sandstone_side'], [192, 18]], sandstone_top: [['sandstone_top'], [176, 18]], sandstone_bottom: [['sandstone_bottom'], [208, 18]],
    clay: [['clay'], [72]], cobblestone: [['cobblestone', 'stonebrick'], [16]], obsidian: [['obsidian'], [37]],
    oak_log: [['log_oak', 'tree_side'], [20]], oak_log_top: [['log_oak_top', 'tree_top'], [21]],
    birch_log: [['log_birch', 'tree_birch'], [117, 20]], birch_log_top: [['log_birch_top', 'tree_top'], [21]],
    spruce_log: [['log_spruce', 'tree_spruce'], [116, 20]], spruce_log_top: [['log_spruce_top', 'tree_top'], [21]],
    oak_leaves: [['leaves_oak', 'leaves'], [52, 22]], birch_leaves: [['leaves_birch', 'leaves'], [52, 22]], spruce_leaves: [['leaves_spruce', 'leaves'], [132, 52, 22]],
    short_grass: [['tallgrass'], [39]], fern: [['fern', 'tallgrass'], [56, 39]],
    tall_grass_bottom: [['double_plant_grass_bottom', 'tallgrass'], [39]], tall_grass_top: [['double_plant_grass_top', 'tallgrass'], [39]],
    dandelion: [['flower_dandelion', 'flower'], [13]], poppy: [['flower_rose', 'rose'], [12]], cornflower: [['flower_blue_orchid', 'flower_rose', 'rose'], [12]],
    oxeye_daisy: [['flower_oxeye_daisy', 'flower_dandelion', 'flower'], [13]], azure_bluet: [['flower_houstonia', 'flower_dandelion', 'flower'], [13]],
    dead_bush: [['deadbush'], [55]], sugar_cane: [['reeds'], [73]],
    cactus_side: [['cactus_side'], [70]], cactus_top: [['cactus_top'], [69]], cactus_bottom: [['cactus_bottom'], [71]],
    coal_ore: [['coal_ore', 'oreCoal'], [34]], iron_ore: [['iron_ore', 'oreIron'], [33]], copper_ore: [['stone'], [1]],
    deepslate_gold_ore: [['gold_ore', 'oreGold'], [32]], deepslate_iron_ore: [['iron_ore', 'oreIron'], [33]],
    deepslate_diamond_ore: [['diamond_ore', 'oreDiamond'], [50]], deepslate_redstone_ore: [['redstone_ore', 'oreRedstone'], [51]],
    water_still: [['water_still', 'water'], [205, 14]], water_flow: [['water_flow', 'water_still', 'water'], [205, 14]],
    lava_still: [['lava_still', 'lava'], [237, 30]], lava_flow: [['lava_flow', 'lava_still', 'lava'], [237, 30]],
    seagrass: [[], []], kelp: [[], []], kelp_plant: [[], []],
};
/** terrain.png slots that held other textures before a given era (eraOf): until Alpha the row from 64 was wool, and until
 *  Beta 1.6 the iron and gold blocks' sides and bottoms took 38–40 and 54–56. */
const SLOT_ERA = {38: 4, 39: 5, 55: 5, 56: 5, 66: 3, 68: 3, 69: 3, 70: 3, 71: 3, 72: 3, 73: 3};
/** A version id's era: 1 pre-Classic (rd-), 2 Classic, Indev, Infdev, 3 Alpha, 4 Beta to 1.5, 5 Beta 1.6 and later releases. */
export function eraOf(version = '') {
    if (/^rd-/.test(version)) return 1;
    if (/^(c0\.|in-|inf-)/.test(version)) return 2;
    if (/^a1\./.test(version)) return 3;
    const b = /^b1\.(\d+)/.exec(version); if (b) return +b[1] >= 6 ? 5 : 4;
    return 5;
}
/** Plants (cross models): where a version has no texture for one, it didn't have the plant, so it draws nothing. */
const PLANTS = new Set(['short_grass', 'fern', 'tall_grass_bottom', 'tall_grass_top', 'dead_bush', 'sugar_cane']);
const FOLDERS = ['assets/minecraft/textures/blocks/', 'textures/blocks/'];
const COLORMAPS = {'../colormap/grass': ['assets/minecraft/textures/colormap/grass.png', 'misc/grasscolor.png'],
    '../colormap/foliage': ['assets/minecraft/textures/colormap/foliage.png', 'misc/foliagecolor.png']};

/** Whether a jar predates 1.13's texture names (no assets/minecraft/textures/block/). */
export const isLegacyJar = files => ![...files.keys()].some(n => n.startsWith('assets/minecraft/textures/block/'));

/** jarSource(files) of any version (its id, as Mojang names it: the era of its terrain.png) → a source the compiler reads the same way. */
export function versionedSource(src, files, decodePng, version = '') {
    if (!isLegacyJar(files)) {
        // 1.13+: the jar's own models; a block this version lacks takes the blockstates of one it has
        const json = path => {
            const v = src.json(path), m = !v && /^assets\/minecraft\/blockstates\/(.+)\.json$/.exec(path);
            if (!m) return v;
            for (const alt of SUBSTITUTE[m[1]] ?? []) { const a = src.json(`assets/minecraft/blockstates/${alt}.json`); if (a) return a; }
            return null;
        };
        return {...src, json};
    }
    const fb = fallbackSource();
    const coloured = !Object.values(COLORMAPS).flat().some(n => files.has(n));   // no colour maps: textures are green already
    const json = path => {
        if (!/^assets\/minecraft\/(blockstates|models)\//.test(path)) return src.json(path);
        const v = fb.json(path);
        if (!coloured || !v?.elements) return v;
        return {...v, elements: v.elements.map(e => ({...e, faces: Object.fromEntries(Object.entries(e.faces).map(([d, f]) => { const {tintindex, ...rest} = f; return [d, rest]; }))}))};
    };
    const decodeCache = new Map(), decode = n => { if (!decodeCache.has(n)) decodeCache.set(n, decodePng(files.get(n)).catch(() => null)); return decodeCache.get(n); };
    const era = eraOf(version);
    const tile = async i => {   // one tile of terrain.png, or null where the atlas has none (blank, or the "missing" magenta)
        if ((SLOT_ERA[i] ?? 0) > era) return null;
        const atlas = files.has('terrain.png') ? await decode('terrain.png') : null;
        if (!atlas) return null;
        const s = atlas.w >> 4, out = new Uint8Array(s * s * 4), x0 = (i & 15) * s, y0 = (i >> 4) * s;
        let clear = 0, magenta = 0;   // plants are mostly see-through: only a wholly clear tile is missing
        for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
            const a = ((y0 + y) * atlas.w + x0 + x) * 4, b = (y * s + x) * 4;
            out.set(atlas.data.subarray(a, a + 4), b);
            const [r, g, bl, al] = atlas.data.subarray(a, a + 4);
            if (al === 0) clear++; else if (Math.abs(r - 214) < 24 && Math.abs(g - 127) < 24 && bl > 225) magenta++;
        }
        return clear === s * s || magenta > s * s * 0.6 ? null : {w: s, h: s, data: out};
    };
    const none = {w: 16, h: 16, data: new Uint8Array(16 * 16 * 4)};
    const image = async n => {
        if (COLORMAPS[n]) { for (const p of COLORMAPS[n]) if (files.has(p)) return decode(p); return null; }
        const old = OLD[n];
        if (!old) return src.image(n);   // clouds, entities…: where 1.6+ keeps them, if at all
        for (const name of old[0]) for (const f of FOLDERS) if (files.has(f + name + '.png')) return decode(f + name + '.png');
        for (const i of old[1]) { const t = await tile(i); if (t) return t; }
        if (!old[0].length || PLANTS.has(n)) return none;   // a plant the version doesn't have: none at all
        const p = await fb.image(n);   // the stand-in texture: grey where the game tints it, so green it here if nothing will
        if (coloured && /^(grass_block_top|grass_block_side_overlay|.+_leaves)$/.test(n)) for (let i = 0; i < p.data.length; i += 4) { p.data[i] *= 0.55; p.data[i + 1] *= 0.85; p.data[i + 2] *= 0.45; }
        return p;
    };
    const mcmeta = n => { for (const name of OLD[n]?.[0] ?? []) { const m = src.json(FOLDERS[0] + name + '.png.mcmeta'); if (m) return m; } return null; };
    // water textures before 1.13 are blue already (the game tinted them only in swamps)
    return {...src, json, image, mcmeta, structures: null, legacy: true, waterColoured: true};
}
