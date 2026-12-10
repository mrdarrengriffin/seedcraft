// flat-string.js — the game's Superflat text ("Presets" screen, the box under "Share your preset with someone!"), both ways.
//
//   parseFlatString(text, {blocks, biomes, overworld}) → {layers, biome, problems, gameDefault, show}
//   flatString(settings)                                → 'minecraft:bedrock,2*minecraft:dirt,minecraft:grass_block;minecraft:plains'
//   flatLinkSettings(parsed, base)                      → settings for exact.js flatParams (the #layers=…&biome=… link)
//
// The format, as the game reads it: the text is split at every ';'. The first part is the layers, bottom up, split at ','
// (Java's String.split: empty parts at the end are dropped, any others are a mistake). A layer is `block` (one block) or
// `N*block`: N a whole number (Java's Integer.parseInt: an optional sign and digits, no spaces), a negative one read as 0; the
// block an identifier (no namespace: minecraft) that must be a block. Layers stop at 4,064 blocks in all: one that goes over
// is cut, any after it are dropped. One mistake anywhere in the layers and the game ignores the whole text, making its default
// Superflat world instead. The second part is the biome: any registered biome, else (or with no second part) plains. Any
// further parts are ignored (the old format's structures, from before 1.16). Structures, features and lakes aren't in the
// text: the game keeps whatever the world being made already has. Writing it back: each layer `N*block` (just `block` when
// N is 1), joined by ',', then ';' and the biome, every id with its namespace.
// The game's box holds 1,230 characters and leaves out control characters and '§' as text is pasted in.

export const FLAT_Y_SIZE = 4064;   // DimensionType.Y_SIZE: the most layers the settings hold
export const FLAT_WORLD_HEIGHT = 384;   // a superflat overworld's height (Y −64 to 319): layers above it aren't built
export const FLAT_BOX_MAX = 1230;   // the game's text box
export const EXAMPLE = 'minecraft:bedrock,2*minecraft:dirt,minecraft:grass_block;minecraft:plains';
/** Biomes the game has that aren't the Overworld's (a superflat world may use them; the Explorer can't make them). */
export const OTHER_BIOMES = ['nether_wastes', 'soul_sand_valley', 'crimson_forest', 'warped_forest', 'basalt_deltas', 'the_end',
    'small_end_islands', 'end_midlands', 'end_highlands', 'end_barrens', 'the_void'].map(b => 'minecraft:' + b);

const NS_CHARS = /^[a-z0-9_.-]*$/, PATH_CHARS = /^[a-z0-9_.\-/]*$/;
/** Identifier.parse / tryParse: 'minecraft:x' for a valid id, else null. */
function identifier(s) {
    const i = s.indexOf(':');
    const ns = i > 0 ? s.slice(0, i) : 'minecraft', path = i >= 0 ? s.slice(i + 1) : s;
    return NS_CHARS.test(ns) && ns !== '..' && PATH_CHARS.test(path) ? ns + ':' + path : null;
}
/** Integer.parseInt: the number, or null when Java would refuse it. */
function javaInt(s) {
    if (!/^[+-]?\d+$/.test(s)) return null;
    const n = Number(s);
    return n >= -2147483648 && n <= 2147483647 ? n : null;
}
const quote = s => `“${s}”`;
const n = v => v.toLocaleString('en-GB');
const short = id => id.replace(/^minecraft:/, '');

/** The game's reading of a Superflat string.
 *  blocks: a Set of block ids ('minecraft:stone') to check names against (null: not checked); biomes: every biome id the game
 *  has (null: not checked); overworld: the biomes the Explorer can make a superflat world of (null: not checked).
 *  → layers: [{block, height}] as the game keeps them (null when it would ignore the text), biome, problems: [{level, text}]
 *  ('error': the game ignores the text; 'warn': read, with a note), gameDefault: the game makes its default world instead,
 *  show: the Explorer can show the result. box: read it as pasted into the game's box (control characters and § left out, cut
 *  at 1,230 characters). */
export function parseFlatString(input, {blocks = null, biomes = null, overworld = null, box = true} = {}) {
    const problems = [], err = text => problems.push({level: 'error', text}), warn = text => problems.push({level: 'warn', text});
    // what the game's box lets in (box false: the text as the game's parser gets it, for tools/vtest/flat-string-test.mjs)
    let text = box ? String(input ?? '').replace(/[\u0000-\u001f\u007f§]/g, '') : String(input ?? '');
    if (box && !text.trim()) return {layers: null, biome: 'minecraft:plains', problems: [{level: 'error', text: `Paste a Superflat string, such as ${EXAMPLE}`}], gameDefault: true, show: false};
    if (box && text.length > FLAT_BOX_MAX) {
        warn(`The game’s box holds ${n(FLAT_BOX_MAX)} characters and this string has ${n(text.length)}: the game would cut it off there, so the end (${quote(text.slice(FLAT_BOX_MAX))}) is left out here too.`);
        text = text.slice(0, FLAT_BOX_MAX);
    }
    const parts = text.split(';');
    // the layers: Java's split(',') drops empty parts at the end
    const items = parts[0].split(','); while (items.length > 1 && items[items.length - 1] === '') items.pop();
    const layers = []; let used = 0, bad = false, oldFormat = false;
    items.forEach((item, i) => {
        const where = items.length > 1 ? `Layer ${i + 1} (${quote(item)})` : quote(item);
        if (item === '') { err(items.length > 1 ? `Layer ${i + 1} is empty: two commas in a row, or a comma at the start.` : 'There are no layers before the ;.'); bad = true; return; }
        const star = item.indexOf('*');
        let height = 1, name = item;
        if (star >= 0) {
            const count = item.slice(0, star); name = item.slice(star + 1);
            const v = javaInt(count);
            if (v === null) {
                err(`${where}: ${count === '' ? 'there’s no number before the *' : `${quote(count)} isn’t a whole number`}${/\s/.test(count) ? ' (it has a space in it)' : ''}. Write a layer as 3*minecraft:stone.`);
                bad = true; return;
            }
            if (v < 0) warn(`${where}: a negative count is read as 0 blocks.`);
            height = Math.max(v, 0);
        }
        const id = identifier(name);
        if (id === null) {
            err(`${where}: ${quote(name)} isn’t a block name the game can read: ${/\s/.test(name) ? 'it has a space in it' : /[A-Z]/.test(name) ? 'names are all lower case' : 'names use only a–z, 0–9 and _ - . /'}.`);
            bad = true; return;
        }
        if (/^\d+(:\d+)?$/.test(name)) oldFormat = true;
        if (blocks && !blocks.has(id)) { err(`${where}: there’s no block called ${quote(id)}.`); bad = true; return; }
        if (used >= FLAT_Y_SIZE) return;   // full: the game drops the layer
        const h = Math.min(height, FLAT_Y_SIZE - used);
        layers.push({block: id, height: h}); used += h;
    });
    if (oldFormat) err('This looks like a string from before Minecraft 1.13, with numbered blocks: today’s game doesn’t read those. Use block names, such as ' + EXAMPLE + '.');
    if (bad) {
        err('With a mistake in its layers, the game ignores the whole string and makes its default Superflat world (bedrock, two dirt, grass block; plains) instead.');
        return {layers: null, biome: 'minecraft:plains', problems, gameDefault: true, show: false};
    }
    // the biome: any the game has, else plains
    let biome = 'minecraft:plains', show = true;
    if (parts.length > 1) {
        const id = identifier(parts[1]);
        if (id === null || (biomes && !biomes.has(id))) warn(`${parts[1] === '' ? 'There’s no biome after the ;' : `There’s no biome called ${quote(parts[1])}`}: the game uses Plains.`);
        else biome = id;
    }
    if (overworld && !overworld.has(biome)) { err(`The game can make a Superflat world of ${short(biome)}, but the Explorer can’t: it makes Overworld biomes only.`); show = false; }
    if (parts.length > 2) warn(`The game reads only the layers and the biome: ${quote(parts.slice(2).join(';'))} after the second ; is ignored.`);
    if (used > FLAT_WORLD_HEIGHT) warn(`The layers add up to ${n(used)} blocks, but the world is ${FLAT_WORLD_HEIGHT} blocks tall (from Y −64 to 319): the top ${n(used - FLAT_WORLD_HEIGHT)} aren’t built.`);
    if (!layers.some(l => l.height > 0)) warn('Every layer is 0 blocks high: the world is empty.');
    return {layers, biome, problems, gameDefault: false, show};
}

/** The game's string for superflat settings ({layers: [{block, height}], biome}), as its Presets screen writes it. */
export function flatString(settings) {
    const id = b => String(b).includes(':') ? String(b) : 'minecraft:' + b;
    return (settings?.layers ?? []).map(l => (l.height !== 1 ? l.height + '*' : '') + id(l.block)).join(',') + ';' + id(settings?.biome ?? 'minecraft:plains');
}

/** Settings for the Explorer's link (exact.js flatParams) from a parsed string, keeping the structures, features and lakes
 *  of `base` (vanilla/flat.js flatSettings's form: the world shown now), as the game keeps the world's own. The link holds
 *  only layers that are built: 0-block layers are left out and the layers stop at the world's height (the same world;
 *  with none left, one layer of air). */
export function flatLinkSettings(parsed, base) {
    const layers = []; let used = 0;
    for (const l of parsed.layers ?? []) {
        if (used >= FLAT_WORLD_HEIGHT) break;
        const h = Math.min(l.height, FLAT_WORLD_HEIGHT - used);
        if (h <= 0) continue;
        layers.push({block: l.block, height: h}); used += h;
    }
    if (!layers.length) layers.push({block: 'minecraft:air', height: 1});   // every layer 0 blocks: the same empty world
    const s = {layers, biome: parsed.biome, features: !!base?.features, lakes: !!base?.lakes};
    if (base?.structures) s.structure_overrides = [...base.structures];
    return s;
}
