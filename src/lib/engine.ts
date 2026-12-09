// src/lib/engine.ts — the few Explorer modules the site's own scripts use in the browser, loaded from /demo/ at run time
// rather than bundled (the engine stays outside Vite: see integrations/passthrough.mjs). They are the same module instances
// the Explorer page loads, so nothing is fetched twice there.
import {savePaint, dataUrl, fontUrl} from './paint-cache';
const load = (url: string) => import(/* @vite-ignore */ url);
const GUI = '/demo/gui-assets.js', FONT = '/demo/pixelfont.js', SEED = '/demo/seed.js', GAME_ICONS = '/demo/game-icons.js';

let gui: Promise<{drawnIcon: (name: string) => string}> | null = null;
/** Fill every <img data-icon="…"> under `root` with the project's own drawn icon (demo/gui-assets.js). */
export async function paintIcons(root: ParentNode = document) {
    const imgs = [...root.querySelectorAll<HTMLImageElement>('img[data-icon]:not([src])')];
    if (!imgs.length) return;
    const {drawnIcon} = await (gui ??= load(GUI));
    const keep: Record<string, string> = {};
    for (const img of imgs) {
        const u = drawnIcon(img.dataset.icon!); keep['i:' + img.dataset.icon] = u;
        if (!img.hasAttribute('data-game')) img.src = u;   // not over a game icon
    }
    savePaint({icons: keep});   // the next page shows them before its first paint (src/lib/paint-cache.ts)
}

// ---- the game's own icons (demo/game-icons.js): read in the visitor's browser from their cache or Mojang, never shipped ----
type GameIcons = {loadGameIcons: (paths: string[]) => Promise<Record<string, string>>; paintGameIcons: (root?: ParentNode) => Promise<Record<string, string>>;
    loadGameFiles: (paths: string[]) => Promise<Map<string, Uint8Array>>};
let gameIcons: Promise<GameIcons> | null = null;
const gameIconsModule = () => gameIcons ??= load(GAME_ICONS);

/** Swap every <img data-icon="…" data-item="…"> under `root` from its drawn icon to the game texture `data-item` names
 *  ('item/spyglass', 'block/…'), once it's here; the drawn icon stays if it can't be had. Give the <img> a fixed size
 *  (width/height, .icon) so nothing moves. A tool page calls this after adding icons of its own; the layout calls it once
 *  for the whole page. Resolves with {path: url}. The window also fires 'game-icons' each time. */
export const paintGameIcons = (root: ParentNode = document) => gameIconsModule().then(m => m.paintGameIcons(root)).then(keepGameIcons).catch(() => ({}));
/** The game's icons a page painted, kept for the next page's first paint (as data URLs: their blob URLs end with the page). */
async function keepGameIcons(got: Record<string, string>) {
    const e = await Promise.all(Object.entries(got ?? {}).map(async ([p, u]) => ['g:' + p, await dataUrl(u)] as const));
    savePaint({icons: Object.fromEntries(e.filter(([, u]) => u)) as Record<string, string>});
    return got;
}
/** The game textures themselves, {path: object URL} (for a canvas, CSS…): those it can't get are left out. */
export const loadGameIcons = (paths: string[]) => gameIconsModule().then(m => m.loadGameIcons(paths)).catch(() => ({} as Record<string, string>));
/** Other game files by their full jar path ('assets/minecraft/font/default.json'), as bytes: those it can't get are left out. */
export const loadGameFiles = (paths: string[]) => gameIconsModule().then(m => m.loadGameFiles(paths)).catch(() => new Map<string, Uint8Array>());
/** The icon index's map of enchantable item ids ('netherite_sword') → icon texture path (demo/icon-index.js `items`). */
export const itemIconPaths = (): Promise<Record<string, string | null>> => load('/demo/icon-index.js').then(m => m.default.items ?? {}).catch(() => ({}));

/** paintGameIcons() for the whole page once it has had its first contentful paint (or, where paint timing isn't available,
 *  a moment after load), so the game's icons never delay the page. The work is small (a few KB from IndexedDB or Mojang). */
export function gameIconsAfterPaint() {
    let started = false;
    const start = () => { if (started) return; started = true; setTimeout(() => paintGameIcons(), 0); };
    try {
        const po = new PerformanceObserver(list => { if (list.getEntries().some(e => e.name === 'first-contentful-paint')) { po.disconnect(); start(); } });
        po.observe({type: 'paint', buffered: true});
    } catch { /* no paint timing */ }
    const late = () => setTimeout(start, 1500);
    if (document.readyState === 'complete') late(); else addEventListener('load', late, {once: true});
}

export type ParseSeed = (t: string) => {seed: string; text?: boolean};
export const loadParseSeed = (): Promise<ParseSeed> => load(SEED).then(m => m.parseSeed);

// ---- the wordmark: the project's own pixel font (demo/pixelfont.js's fallback glyphs; never the game's logo or fonts) ----
const FAMILY = 'GuiFallback';   // the family name the Explorer gives the same font
let font: Promise<boolean> | null = null;
const loadFont = () => font ??= load(FONT).then(async m => {
    const bytes = await m.buildFont(m.fallbackGlyphs(), FAMILY);
    if (!await m.installFontBytes(FAMILY, bytes)) return false;
    fontUrl(bytes).then(u => { if (u) savePaint({fonts: {[FAMILY]: u}}); });   // for the next page's first paint
    return true;
}).catch(() => false);
/** Install the project's pixel font (8 px = one font pixel per CSS px) once; resolves to its family name, or null. */
export const loadPixelFont = () => loadFont().then(ok => ok ? FAMILY : null);

/** Draw `text` into `canvas`, `scale` CSS px per font pixel, rounded to whole device pixels so it stays crisp. */
export async function drawWordmark(canvas: HTMLCanvasElement, text: string, scale: number, color = '#ffffff') {
    if (!await loadFont()) return false;
    const dpr = devicePixelRatio || 1, f = Math.max(1, Math.round(scale * dpr)), x = canvas.getContext('2d')!, css = `${8 * f}px ${FAMILY}`;
    x.font = css;
    const w = Math.ceil(x.measureText(text).width), h = 8 * f;
    canvas.width = w; canvas.height = h; canvas.style.width = (w / dpr) + 'px'; canvas.style.height = (h / dpr) + 'px';
    x.font = css; x.textBaseline = 'alphabetic'; x.fillStyle = color;
    x.fillText(text, 0, 7 * f);
    savePaint({marks: {[`${text}|${scale}|${dpr}`]: {u: canvas.toDataURL(), w: w / dpr, h: h / dpr}}});   // the next page's, before its first paint
    return true;
}

/** Draw every [data-wordmark] (data-scale CSS px per font pixel, data-scale-wide at ≥720 px); again when the pixel ratio changes. */
export function drawWordmarks() {
    const wide = matchMedia('(min-width: 720px)');
    const all = () => {
        for (const el of document.querySelectorAll<HTMLElement>('[data-wordmark]')) {
            const scale = Number((wide.matches && el.dataset.scaleWide) || el.dataset.scale || 2);
            drawWordmark(el.querySelector('canvas')!, el.dataset.wordmark || 'Seedcraft', scale).then(ok => { if (ok) el.classList.add('drawn'); });
        }
    };
    let q: MediaQueryList | null = null;
    const onChange = () => { all(); watch(); };
    const watch = () => { q?.removeEventListener('change', onChange); q = matchMedia(`(resolution: ${devicePixelRatio}dppx)`); q.addEventListener('change', onChange); };
    wide.addEventListener('change', all);
    watch(); all();
}
