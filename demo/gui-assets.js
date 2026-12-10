// gui-assets.js — the interface's pixel art.
//
// With game data loaded, the GUI is dressed in the game's own sprites, read at runtime from the visitor's files (the same
// files the block textures come from; jar.js WANTED lists them): widget sprites with their nine-slice .mcmeta, the hotbar,
// XP bar, slots, tooltip, menu backgrounds, the container panel, item icons and the bitmap font. None of it is shipped:
// it becomes blob: URLs in CSS custom properties, and <html class="gui-jar"> switches the stylesheet over to them.
//
// Without game data, ui.css draws a look-alike with plain CSS, and this file draws simple icons of its own.
import {gameGlyphs, buildFont, installFontBytes, fallbackGlyphs} from './pixelfont.js';

const T = 'assets/minecraft/textures/';
const SPRITES = {
    'button': 'gui/sprites/widget/button', 'button-hi': 'gui/sprites/widget/button_highlighted', 'button-off': 'gui/sprites/widget/button_disabled',
    'slider': 'gui/sprites/widget/slider', 'slider-hi': 'gui/sprites/widget/slider_highlighted',
    'handle': 'gui/sprites/widget/slider_handle', 'handle-hi': 'gui/sprites/widget/slider_handle_highlighted',
    'checkbox': 'gui/sprites/widget/checkbox', 'checkbox-hi': 'gui/sprites/widget/checkbox_highlighted',
    'checkbox-on': 'gui/sprites/widget/checkbox_selected', 'checkbox-on-hi': 'gui/sprites/widget/checkbox_selected_highlighted',
    'field': 'gui/sprites/widget/text_field', 'field-hi': 'gui/sprites/widget/text_field_highlighted',
    'tt-bg': 'gui/sprites/tooltip/background', 'tt-frame': 'gui/sprites/tooltip/frame',
    'hotbar': 'gui/sprites/hud/hotbar', 'hotbar-sel': 'gui/sprites/hud/hotbar_selection',
    'xp-bg': 'gui/sprites/hud/experience_bar_background', 'xp': 'gui/sprites/hud/experience_bar_progress',
    'slot': 'gui/sprites/container/slot', 'menu-bg': 'gui/menu_background', 'list-bg': 'gui/menu_list_background',
    'header-sep': 'gui/header_separator', 'footer-sep': 'gui/footer_separator', 'popup': 'gui/sprites/popup/background',
    'stone': 'block/stone',
};
// nine-slice borders the stylesheet uses when a sprite has no .mcmeta (the values the game ships)
const NINE_DEFAULT = {button: 3, 'button-hi': 3, 'button-off': 3, slider: 3, 'slider-hi': 3, field: 1, 'field-hi': 1, 'tt-bg': 9, 'tt-frame': 10, popup: 6};

/** Items used as icons: hotbar tools and structures. */
export const ITEMS = {
    map: 'item/map', spyglass: 'item/spyglass', elytra: 'item/elytra', compass: 'item/compass_16', name_tag: 'item/name_tag', painting: 'item/painting',
    chest_minecart: 'item/chest_minecart', comparator: 'item/comparator', writable_book: 'item/writable_book', book: 'item/book', feather: 'item/feather',
    bell: 'item/bell', crossbow: 'item/crossbow_standby', brush: 'item/brush', flint_and_steel: 'item/flint_and_steel', snowball: 'item/snowball', oak_boat: 'item/oak_boat',
    heart_of_the_sea: 'item/heart_of_the_sea', bone: 'item/bone', cauldron: 'item/cauldron', totem: 'item/totem_of_undying', ender_eye: 'item/ender_eye',
    echo_shard: 'item/echo_shard', emerald: 'item/emerald', clock: 'item/clock_00', bundle: 'item/bundle', trial_key: 'item/trial_key',
    sandstone: 'block/chiseled_sandstone', mossy_cobblestone: 'block/mossy_cobblestone', prismarine: 'block/prismarine_bricks', sand: 'block/sand',
    filled_map: 'item/filled_map', rail: 'block/rail', campfire: 'item/campfire',   // finder.js: buried treasure, mineshafts, abandoned camps
    nether_brick: 'item/nether_brick', gilded_blackstone: 'block/gilded_blackstone', bone_block: 'block/bone_block_side', purpur: 'block/purpur_block',   // Nether, End
    amethyst_shard: 'item/amethyst_shard', spawner: 'block/spawner', water_bucket: 'item/water_bucket',   // decoration finds: geodes, dungeons, wells
};

// blob URLs of the game's images in use; the same file's bytes keep one URL (the map's early icons stay valid when the rest
// of the game data arrives), and URLs no longer used are revoked only once their replacements are out (revoking them first
// left the map and panels loading revoked URLs in between: "ERR_FILE_NOT_FOUND")
let urls = new Set();
const urlOf = new WeakMap(), bytesOf = new Map();
const root = document.documentElement;

async function decode(bytes) {
    const bmp = await createImageBitmap(new Blob([bytes], {type: 'image/png'}), {premultiplyAlpha: 'none', colorSpaceConversion: 'none'});
    const c = new OffscreenCanvas(bmp.width, bmp.height), x = c.getContext('2d', {willReadFrequently: true});
    x.drawImage(bmp, 0, 0);
    return {w: bmp.width, h: bmp.height, data: x.getImageData(0, 0, bmp.width, bmp.height).data, bmp};
}
const blobUrl = (bytes, type = 'image/png') => {
    let u = urlOf.get(bytes);
    if (!u) { u = URL.createObjectURL(new Blob([bytes], {type})); urlOf.set(bytes, u); bytesOf.set(u, bytes); }
    urls.add(u); return u;
};
/** Revoke the URLs of `old` the page no longer uses, a moment after the new ones are handed out. */
const retire = old => setTimeout(() => { for (const u of old) if (!urls.has(u)) { URL.revokeObjectURL(u); const b = bytesOf.get(u); if (b) urlOf.delete(b); bytesOf.delete(u); } }, 5000);
const json = (files, n) => { const b = files.get(n); try { return b ? JSON.parse(new TextDecoder().decode(b)) : null; } catch { return null; } };

/** The container panel as a 12x12 nine-slice source (corners and edges 4 px), cut from the large chest screen (generic_54)
 *  where no slot touches them; the centre is the panel's plain grey. */
async function panelSprite(files) {
    const b = files.get(T + 'gui/container/generic_54.png'); if (!b) return null;
    const {bmp} = await decode(b);
    if (bmp.width < 176 || bmp.height < 222) return null;
    const c = new OffscreenCanvas(12, 12), x = c.getContext('2d', {willReadFrequently: true});   // CPU-backed: a GPU canvas here stalled the page ~0.5 s
    const cp = (sx, sy, dx, dy) => x.drawImage(bmp, sx, sy, 4, 4, dx, dy, 4, 4);
    cp(0, 0, 0, 0); cp(172, 0, 8, 0); cp(0, 218, 0, 8); cp(172, 218, 8, 8);   // corners
    cp(40, 0, 4, 0); cp(40, 218, 4, 8); cp(0, 40, 0, 4); cp(172, 40, 8, 4);   // edges
    x.drawImage(bmp, 8, 4, 1, 1, 4, 4, 4, 4);                                  // centre
    const blob = await c.convertToBlob({type: 'image/png'}), u = URL.createObjectURL(blob); urls.add(u);
    return u;
}

/** Just the icons (items and the explorer-map markers): the map shows them before the rest of the game data is in. */
export function gameIcons(files) {
    const icons = {};
    if (!files) return icons;
    for (const [name, p] of Object.entries(ITEMS)) { const b = files.get(T + p + '.png'); if (b) icons[name] = blobUrl(b); }
    for (const [p, b] of files) { const m = /^assets\/minecraft\/textures\/map\/decorations\/([a-z_]+)\.png$/.exec(p); if (m) icons['deco/' + m[1]] = blobUrl(b); }
    return icons;
}
/** Dress the GUI from game files (or undress it: files = null). Returns {icons: {name: url}} for the icons it found. */
export async function applyGameGui(files) {
    dressed = true;
    const old = urls;
    urls = new Set();
    retire(old);
    const style = root.style;
    for (const k of Object.keys(SPRITES)) style.removeProperty('--spr-' + k);
    style.removeProperty('--spr-panel');
    const icons = {};
    if (!files?.get(T + 'gui/sprites/widget/button.png')) {
        root.classList.remove('gui-jar');
        for (const f of [...document.fonts]) if (f.family.replace(/"/g, '') === 'GuiGame') document.fonts.delete(f);
        root.classList.remove('font-game');
        // block textures still make good structure icons in the procedural world: none there, so the drawn ones are used
        return {icons};
    }
    for (const [k, p] of Object.entries(SPRITES)) {
        const b = files.get(T + p + '.png'); if (!b) continue;
        style.setProperty('--spr-' + k, `url("${blobUrl(b)}")`);
        const meta = json(files, T + p + '.png.mcmeta')?.gui?.scaling;
        const border = meta?.type === 'nine_slice' ? meta.border : NINE_DEFAULT[k];
        if (border != null) {
            const [t, r, bt, l] = typeof border === 'number' ? [border, border, border, border] : [border.top ?? 0, border.right ?? 0, border.bottom ?? 0, border.left ?? 0];
            style.setProperty('--nine-' + k, `${t} ${r} ${bt} ${l}`);
            style.setProperty('--nine-w-' + k, [t, r, bt, l].map(v => `calc(${v} * var(--px))`).join(' '));
        }
    }
    const panel = await panelSprite(files).catch(() => null);
    if (panel) style.setProperty('--spr-panel', `url("${panel}")`);
    Object.assign(icons, gameIcons(files));
    root.classList.add('gui-jar');
    // the bitmap font: the default font's bitmap providers, built into a web font
    const glyphs = await gameGlyphs(files, decode).catch(() => null);
    if (glyphs && await installFont('GuiGame', glyphs)) root.classList.add('font-game');
    return {icons};
}
/** Build and register a pixel font. The project's is kept for the next load's first paint; the game's isn't: built from
 *  every bitmap page here (~0.5 MB as a data URL), it would replace the site's ASCII-only copy (src/lib/native.ts), which
 *  this page uses too, and every page would decode it before its first paint. The wordmark is kept as a picture anyway. */
async function installFont(family, glyphs) {
    const bytes = await buildFont(glyphs, family).catch(e => { console.warn('pixel font rejected', e); return null; });
    if (!bytes || !await installFontBytes(family, bytes)) return false;
    if (family !== 'GuiGame') keepPaint({fonts: {[family]: bytes}});
    return true;
}

/** This project's own pixel font, until (or instead of) the game's. */
export const loadFallbackFont = () => installFont('GuiFallback', fallbackGlyphs()).then(ok => { if (ok) root.classList.add('font-fallback'); return ok; });

// ---- the look a returning visitor had last time, before this load's game data is in -------------------------------------
// The site's paint cache (src/lib/paint-cache.ts, one localStorage key for every page): src/components/PaintEarly.astro puts
// its fonts on as @font-face before the first paint and leaves the copy as window.scPaint. Until applyGameGui has run, the
// Explorer shows the game's icons and its wordmark from it, so it no longer paints plain and swaps; what this load makes is
// handed back with keepPaint (the shell, src/pages/explorer/index.astro, saves it). Nothing here leaves the browser.
const early = globalThis.scPaint ?? null;
let dressed = false;   // applyGameGui has run: from then on only this load's own art (none, in a stand-in world)
/** Last time's game icon for `name` (ITEMS), until this load's game data is in. */
export const cachedIcon = name => dressed ? null : early?.icons?.['g:' + ITEMS[name]] ?? null;
/** Last time's wordmark under `key`, {u: data URL, w, h: CSS px, fam: font family}, until this load's game data is in. */
export const cachedMark = key => dressed ? null : early?.marks?.[key] ?? null;
/** Last time's game font, loaded from the paint cache: resolves true once it's ready to draw with (and `font-game` is on). */
export function earlyGameFont() {
    if (!early?.fonts?.GuiGame) return Promise.resolve(false);
    return document.fonts.load('8px GuiGame').then(f => { if (!f.length || dressed) return false; root.classList.add('font-game'); return true; }, () => false);
}
/** Hand something this load made to the paint cache, for the next load's first paint ({icons: {'g:<path>': url}},
 *  {marks: {key: mark}}, {fonts: {family: bytes}}). */
export const keepPaint = patch => dispatchEvent(new CustomEvent('paint-keep', {detail: patch}));
/** Keep the game icons in `got` ({name: blob URL}) that the page shows, under the site's keys ('g:item/spyglass'). */
export function keepIcons(got, names) {
    const out = {};
    for (const n of names) if (got[n] && ITEMS[n]) out['g:' + ITEMS[n]] = got[n];
    if (Object.keys(out).length) keepPaint({icons: out});
}

// ---- fallback icons, drawn here (16x16) ---------------------------------------------------------------------------------
let drawCanvas = null;   // one canvas (CPU-backed) for every icon: a GPU canvas per icon cost several ms each in read-backs
function draw(fn) {
    const c = drawCanvas ??= Object.assign(document.createElement('canvas'), {width: 16, height: 16});
    const x = c.getContext('2d', {willReadFrequently: true}); x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, 16, 16); x.globalAlpha = 1; const r = (col, ...a) => { x.fillStyle = col; for (let i = 0; i < a.length; i += 4) x.fillRect(a[i], a[i + 1], a[i + 2], a[i + 3]); };
    fn(r, x); return c.toDataURL();
}
const DRAWN = {
    map: r => { r('#5b3d1e', 3, 1, 1, 1, 4, 1, 1, 1, 5, 1, 1, 1, 6, 1, 1, 1, 7, 1, 1, 1, 8, 1, 1, 1, 9, 1, 1, 1, 10, 1, 1, 1, 11, 1, 1, 1, 12, 1, 1, 1, 1, 2, 1, 1, 2, 2, 1, 1, 13, 2, 1, 1, 14, 2, 1, 1, 2, 3, 1, 1, 13, 3, 1, 1, 2, 4, 1, 1, 13, 4, 1, 1, 2, 5, 1, 1, 13, 5, 1, 1, 2, 6, 1, 1, 13, 6, 1, 1, 2, 7, 1, 1, 13, 7, 1, 1, 2, 8, 1, 1, 13, 8, 1, 1, 2, 9, 1, 1, 13, 9, 1, 1, 2, 10, 1, 1, 13, 10, 1, 1, 2, 11, 1, 1, 13, 11, 1, 1, 2, 12, 1, 1, 13, 12, 1, 1, 1, 13, 1, 1, 2, 13, 1, 1, 13, 13, 1, 1, 14, 13, 1, 1, 3, 14, 1, 1, 4, 14, 1, 1, 5, 14, 1, 1, 6, 14, 1, 1, 7, 14, 1, 1, 8, 14, 1, 1, 9, 14, 1, 1, 10, 14, 1, 1, 11, 14, 1, 1, 12, 14, 1, 1); r('#e2cc8c', 3, 2, 1, 1, 4, 2, 1, 1, 5, 2, 1, 1, 6, 2, 1, 1, 7, 2, 1, 1, 8, 2, 1, 1, 9, 2, 1, 1, 10, 2, 1, 1, 11, 2, 1, 1, 12, 2, 1, 1, 3, 13, 1, 1, 4, 13, 1, 1, 5, 13, 1, 1, 6, 13, 1, 1, 7, 13, 1, 1, 8, 13, 1, 1, 9, 13, 1, 1, 10, 13, 1, 1, 11, 13, 1, 1, 12, 13, 1, 1); r('#f1e2b0', 3, 3, 1, 1, 4, 3, 1, 1, 5, 3, 1, 1, 6, 3, 1, 1, 7, 3, 1, 1, 8, 3, 1, 1, 9, 3, 1, 1, 10, 3, 1, 1, 11, 3, 1, 1, 3, 4, 1, 1, 4, 4, 1, 1, 5, 4, 1, 1, 6, 4, 1, 1, 7, 4, 1, 1, 8, 4, 1, 1, 9, 4, 1, 1, 10, 4, 1, 1, 11, 4, 1, 1, 3, 5, 1, 1, 4, 5, 1, 1, 8, 5, 1, 1, 9, 5, 1, 1, 10, 5, 1, 1, 11, 5, 1, 1, 3, 6, 1, 1, 4, 6, 1, 1, 5, 6, 1, 1, 6, 6, 1, 1, 7, 6, 1, 1, 8, 6, 1, 1, 11, 6, 1, 1, 3, 7, 1, 1, 4, 7, 1, 1, 5, 7, 1, 1, 6, 7, 1, 1, 7, 7, 1, 1, 8, 7, 1, 1, 9, 7, 1, 1, 10, 7, 1, 1, 11, 7, 1, 1, 3, 8, 1, 1, 4, 8, 1, 1, 7, 8, 1, 1, 8, 8, 1, 1, 9, 8, 1, 1, 10, 8, 1, 1, 11, 8, 1, 1, 3, 9, 1, 1, 4, 9, 1, 1, 5, 9, 1, 1, 6, 9, 1, 1, 7, 9, 1, 1, 11, 9, 1, 1, 3, 10, 1, 1, 4, 10, 1, 1, 5, 10, 1, 1, 6, 10, 1, 1, 7, 10, 1, 1, 8, 10, 1, 1, 10, 10, 1, 1, 11, 10, 1, 1, 3, 11, 1, 1, 4, 11, 1, 1, 5, 11, 1, 1, 10, 11, 1, 1, 11, 11, 1, 1, 3, 12, 1, 1, 4, 12, 1, 1, 5, 12, 1, 1, 6, 12, 1, 1, 7, 12, 1, 1, 8, 12, 1, 1, 9, 12, 1, 1, 10, 12, 1, 1, 11, 12, 1, 1); r('#c9ad6a', 12, 3, 1, 1, 12, 4, 1, 1, 12, 5, 1, 1, 12, 6, 1, 1, 12, 7, 1, 1, 12, 8, 1, 1, 12, 9, 1, 1, 12, 10, 1, 1, 12, 11, 1, 1, 12, 12, 1, 1); r('#8a6a3a', 5, 5, 1, 1, 6, 5, 1, 1, 7, 5, 1, 1, 9, 6, 1, 1, 10, 6, 1, 1, 5, 8, 1, 1, 6, 8, 1, 1, 8, 9, 1, 1, 9, 9, 1, 1, 10, 9, 1, 1, 6, 11, 1, 1, 7, 11, 1, 1, 8, 11, 1, 1, 9, 11, 1, 1); r('#b03a2e', 9, 10, 1, 1); },   // a parchment map sheet (also the favicon)
    spyglass: r => { r('#3b2a14', 3, 11, 3, 3, 5, 9, 3, 3, 7, 7, 3, 3); r('#c9a03c', 9, 4, 4, 4, 4, 10, 3, 3, 6, 8, 3, 3); r('#9ad0ff', 11, 3, 2, 2); r('#7a5a1e', 2, 12, 2, 2); },
    elytra: r => { for (let y = 2; y < 14; y++) { const w = Math.min(6, Math.max(2, 7 - Math.abs(y - 6))); r('#4b4b5e', 7 - w, y, w, 1, 9, y, w, 1); if (w > 2) r('#9a9ab8', 8 - w, y, w - 2, 1, 10, y, w - 2, 1); } r('#c9c9e0', 6, 3, 1, 6, 9, 3, 1, 6); },
    compass: r => { r('#3a3a3a', 4, 2, 8, 12, 2, 4, 12, 8); r('#9a9a9a', 5, 3, 6, 10, 3, 5, 10, 6); r('#d8d8d8', 5, 5, 6, 6); r('#c22', 7, 5, 2, 3); r('#333', 7, 8, 2, 3); },
    name_tag: r => { r('#5a3d1c', 2, 6, 12, 7); r('#d3b37a', 3, 7, 10, 5); r('#fff', 5, 9, 6, 1); r('#7a7a7a', 12, 3, 2, 4, 13, 2, 2, 2); },
    painting: r => { r('#6b4a1f', 1, 2, 14, 12); r('#7fc4ff', 2, 3, 12, 6); r('#5ea33a', 2, 9, 12, 4); r('#ffe066', 10, 4, 2, 2); r('#3c7d2a', 4, 7, 3, 3); },
    chest_minecart: r => { r('#3b2a14', 2, 2, 12, 9); r('#a0712e', 3, 3, 10, 7); r('#7a5220', 3, 6, 10, 1); r('#d8d8d8', 7, 5, 2, 3); r('#555', 1, 11, 14, 2); r('#222', 3, 13, 3, 2, 10, 13, 3, 2); },
    comparator: r => { r('#5a5a5a', 1, 9, 14, 5); r('#a8a8a8', 2, 10, 12, 3); r('#e33', 3, 5, 2, 4, 11, 5, 2, 4, 7, 3, 2, 6); r('#ff8a8a', 3, 5, 1, 1, 11, 5, 1, 1, 7, 3, 1, 1); },
    writable_book: r => { r('#4a2a12', 2, 1, 10, 14); r('#8a4f22', 3, 2, 8, 12); r('#eee', 11, 2, 2, 12); r('#ddd', 9, 10, 5, 1); r('#222', 12, 3, 2, 8); r('#f5f5f5', 13, 1, 1, 2); },
    book: r => { r('#4a2a12', 2, 1, 11, 14); r('#8a4f22', 3, 2, 9, 12); r('#eee', 11, 2, 2, 12); },
};
const dot = color => draw((r, x) => { x.fillStyle = '#11161b'; x.beginPath(); x.arc(8, 8, 6.5, 0, Math.PI * 2); x.fill(); x.fillStyle = color; x.beginPath(); x.arc(8, 8, 5, 0, Math.PI * 2); x.fill();
    x.fillStyle = 'rgba(255,255,255,.45)'; x.fillRect(5, 5, 2, 2); });
const drawnCache = {};
/** A fallback icon: one drawn above, or a map-marker dot in the given colour. */
export function drawnIcon(name, color = '#ccc') {
    const key = name + color;
    return drawnCache[key] ??= DRAWN[name] ? draw(DRAWN[name]) : dot(color);
}
/** A stone-like 16x16 texture for the title logo when the game's stone isn't loaded (drawn here, seeded noise). */
export function drawnStone() {
    return drawnCache.stone ??= draw((r) => { let s = 7; for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) { s = (s * 1103515245 + 12345) & 0x7fffffff; const v = 112 + (s >> 16) % 34; r(`rgb(${v},${v},${v})`, x, y, 1, 1); } });
}
