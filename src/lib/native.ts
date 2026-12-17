// src/lib/native.ts — the site's "native" layer: the game's own GUI sprites for buttons, slots, panels and tooltips, and the
// game's bitmap font for headings and labels, read at run time in the visitor's browser (demo/game-icons.js: their icon cache,
// the Explorer's game-data cache, or Mojang with range requests at the offsets demo/icon-index.js lists). Never shipped.
//
// It only sets CSS custom properties (the same names the Explorer's demo/gui-assets.js uses: --spr-<name> blob URLs, nine-slice
// borders in the stylesheet) and two classes on <html>: `mc-gui` once the sprites are here, `mc-font` once the font is.
// Until then, and if they never come (offline, ?gi=off), src/styles/site.css draws its own look-alike or the site's usual look.
//
// Each sprite below is written as `item: '<texture path>'` so tools/icon-index.mjs indexes it (npm run icons).
import {loadGameIcons, loadGameFiles} from './engine';
import {savePaint, dataUrl, fontUrl} from './paint-cache';

const SPRITES = [
    {key: 'button', item: 'gui/sprites/widget/button'},
    {key: 'button-hi', item: 'gui/sprites/widget/button_highlighted'},
    {key: 'button-off', item: 'gui/sprites/widget/button_disabled'},
    {key: 'slot', item: 'gui/sprites/container/slot'},
    {key: 'tt-bg', item: 'gui/sprites/tooltip/background'},
    {key: 'tt-frame', item: 'gui/sprites/tooltip/frame'},
    {key: 'ench-slot', item: 'gui/sprites/container/enchanting_table/enchantment_slot'},
    {key: 'ench-slot-hi', item: 'gui/sprites/container/enchanting_table/enchantment_slot_highlighted'},
    {key: 'ench-slot-off', item: 'gui/sprites/container/enchanting_table/enchantment_slot_disabled'},
    {key: 'anvil-error', item: 'gui/sprites/container/anvil/error'},
    {key: 'glint', item: 'misc/enchanted_glint_item'},
    // the boss bar (182 × 5), for the Seed finder's estimate and progress bar: green likely, yellow possible, red unlikely,
    // pink while searching
    {key: 'boss-green-bg', item: 'gui/sprites/boss_bar/green_background'},
    {key: 'boss-green', item: 'gui/sprites/boss_bar/green_progress'},
    {key: 'boss-yellow-bg', item: 'gui/sprites/boss_bar/yellow_background'},
    {key: 'boss-yellow', item: 'gui/sprites/boss_bar/yellow_progress'},
    {key: 'boss-red-bg', item: 'gui/sprites/boss_bar/red_background'},
    {key: 'boss-red', item: 'gui/sprites/boss_bar/red_progress'},
    {key: 'boss-pink-bg', item: 'gui/sprites/boss_bar/pink_background'},
    {key: 'boss-pink', item: 'gui/sprites/boss_bar/pink_progress'},
];
/** Whole screens, cut into pieces here (the panel's nine-slice from the chest screen; the anvil's plus and arrow). */
const SCREENS = [{key: 'generic', item: 'gui/container/generic_54'}, {key: 'anvil', item: 'gui/container/anvil'}];
/** The font: the default font's providers (FILES in tools/icon-index.mjs) and its ASCII page. */
const FONT_FILES = ['assets/minecraft/font/default.json', 'assets/minecraft/font/include/default.json'];
const FONT_PAGE = {item: 'font/ascii'};
const T = 'assets/minecraft/textures/';
const FLAG = 'sc-native';   // localStorage: the art came last time (likely cached), so start before the first paint

export interface NativeArt { sprites: Record<string, string> }
let resolveReady: (v: NativeArt | null) => void;
/** Resolves once the game's GUI sprites are in place (null: they aren't to be had; the fallback look stays). */
export const nativeReady: Promise<NativeArt | null> = new Promise(r => { resolveReady = r; });

const root = document.documentElement;
const off = (() => { try { return new URLSearchParams(location.search).get('gi') === 'off'; } catch { return false; } })();

async function bitmap(url: string) { return createImageBitmap(await (await fetch(url)).blob()); }
/** Cut pieces of a bitmap onto a small canvas: [sx, sy, w, h, dx, dy] each. → object URL of a PNG. */
async function cut(bmp: ImageBitmap, w: number, h: number, parts: number[][]) {
    const c = new OffscreenCanvas(w, h), x = c.getContext('2d', {willReadFrequently: true})!;
    for (const [sx, sy, pw, ph, dx, dy, dw = pw, dh = ph] of parts) x.drawImage(bmp, sx, sy, pw, ph, dx, dy, dw, dh);
    return URL.createObjectURL(await c.convertToBlob({type: 'image/png'}));
}

async function sprites(): Promise<NativeArt | null> {
    const want = [...SPRITES, ...SCREENS].map(s => s.item);
    const got = await loadGameIcons(want);
    if (!got['gui/sprites/widget/button']) return null;
    const out: Record<string, string> = {};
    for (const s of SPRITES) if (got[s.item]) out[s.key] = got[s.item];
    // the container panel as a 12x12 nine-slice (corners and edges 4 px), as demo/gui-assets.js cuts it from the chest screen
    if (got['gui/container/generic_54']) {
        const b = await bitmap(got['gui/container/generic_54']).catch(() => null);
        if (b && b.width >= 176 && b.height >= 222) out.panel = await cut(b, 12, 12, [[0, 0, 4, 4, 0, 0], [172, 0, 4, 4, 8, 0], [0, 218, 4, 4, 0, 8], [172, 218, 4, 4, 8, 8],
            [40, 0, 4, 4, 4, 0], [40, 218, 4, 4, 4, 8], [0, 40, 4, 4, 0, 4], [172, 40, 4, 4, 8, 4], [8, 4, 1, 1, 4, 4, 4, 4]]);
    }
    // the anvil screen's plus (13x13) and arrow (22x15)
    if (got['gui/container/anvil']) {
        const b = await bitmap(got['gui/container/anvil']).catch(() => null);
        if (b && b.width >= 176) { out.plus = await cut(b, 13, 13, [[53, 49, 13, 13, 0, 0]]); out.arrow = await cut(b, 22, 15, [[102, 48, 22, 15, 0, 0]]); }
    }
    // As data URLs: kept for the next page, which puts them on before its first paint (src/lib/paint-cache.ts, PaintEarly),
    // and compared with what that put on this page.
    const data = Object.fromEntries(await Promise.all(Object.entries(out).map(async ([k, u]) => [k, await dataUrl(u)] as const)));
    // Only the sprites that differ from the ones already on are swapped (none, usually), and only once their new images are
    // decoded: a CSS image whose URL changes is painted without it until it has loaded and decoded, so swapping the cached
    // copies for identical blob URLs made panels and buttons go plain for a frame or more on every page.
    const change = Object.entries(out).filter(([k]) => !data[k] || root.style.getPropertyValue('--spr-' + k) !== `url("${data[k]}")`);
    const ready = await Promise.all(change.map(async ([, u]) => { const img = new Image(); img.src = u; await img.decode().catch(() => {}); return img; }));
    for (const [k, u] of change) root.style.setProperty('--spr-' + k, `url("${u}")`);
    root.classList.add('mc-gui');
    // the decoded images stay referenced until the swap has painted, so they're still in the image cache for it
    if (ready.length) requestAnimationFrame(() => requestAnimationFrame(() => ready.length = 0));
    savePaint({gui: Object.fromEntries(Object.entries(data).filter(([, u]) => u)) as Record<string, string>});
    return {sprites: out};
}

async function font() {
    const [files, page] = await Promise.all([loadGameFiles(FONT_FILES), loadGameIcons([FONT_PAGE.item])]);
    const url = page[FONT_PAGE.item];
    if (!url || files.size < FONT_FILES.length) return false;
    files.set(T + FONT_PAGE.item + '.png', new Uint8Array(await (await fetch(url)).arrayBuffer()));
    const pf = await import(/* @vite-ignore */ '/demo/pixelfont.js');
    const decode = async (bytes: Uint8Array) => {
        const bmp = await createImageBitmap(new Blob([bytes as BlobPart], {type: 'image/png'}), {premultiplyAlpha: 'none', colorSpaceConversion: 'none'});
        const c = new OffscreenCanvas(bmp.width, bmp.height), x = c.getContext('2d', {willReadFrequently: true})!;
        x.drawImage(bmp, 0, 0);
        return {w: bmp.width, h: bmp.height, data: x.getImageData(0, 0, bmp.width, bmp.height).data, bmp};
    };
    const glyphs = await pf.gameGlyphs(files, decode);
    if (!glyphs) return false;
    const bytes = await pf.buildFont(glyphs, 'GuiGame');
    if (!await pf.installFontBytes('GuiGame', bytes)) return false;
    root.classList.add('mc-font');
    fontUrl(bytes).then(u => { if (u) savePaint({fonts: {GuiGame: u}}); });   // for the next page's first paint
    return true;
}

let started = false;
/** Dress the page in the game's GUI art (Site.astro calls it once). Pages wait on `nativeReady`. */
export function startNative() {
    if (started) return;
    started = true;
    if (off) { resolveReady(null); return; }
    const go = () => {
        sprites().then(a => {
            try { if (a) localStorage.setItem(FLAG, '1'); else localStorage.removeItem(FLAG); } catch { /* storage blocked */ }
            resolveReady(a);
            if (a) dispatchEvent(new CustomEvent('native-gui', {detail: a}));
        }, () => resolveReady(null));
        font().catch(() => false);
    };
    let warm = false;
    try { warm = localStorage.getItem(FLAG) === '1'; } catch { /* storage blocked */ }
    if (warm) { go(); return; }   // in this browser's icon cache: a few ms of IndexedDB, before the first paint where possible
    // first visit: after the first paint, so the page never waits for Mojang
    let done = false;
    const once = () => { if (!done) { done = true; setTimeout(go, 0); } };
    try {
        const po = new PerformanceObserver(l => { if (l.getEntries().some(e => e.name === 'first-contentful-paint')) { po.disconnect(); once(); } });
        po.observe({type: 'paint', buffered: true});
    } catch { /* no paint timing */ }
    if (document.readyState === 'complete') setTimeout(once, 1200); else addEventListener('load', () => setTimeout(once, 1200), {once: true});
}
