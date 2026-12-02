// src/lib/engine.ts — the few Explorer modules the site's own scripts use in the browser, loaded from /demo/ at run time
// rather than bundled (the engine stays outside Vite: see integrations/passthrough.mjs). They are the same module instances
// the Explorer page loads, so nothing is fetched twice there.
const load = (url: string) => import(/* @vite-ignore */ url);
const GUI = '/demo/gui-assets.js', FONT = '/demo/pixelfont.js', SEED = '/demo/seed.js';

let gui: Promise<{drawnIcon: (name: string) => string}> | null = null;
/** Fill every <img data-icon="…"> under `root` with the project's own drawn icon (demo/gui-assets.js). */
export async function paintIcons(root: ParentNode = document) {
    const imgs = [...root.querySelectorAll<HTMLImageElement>('img[data-icon]:not([src])')];
    if (!imgs.length) return;
    const {drawnIcon} = await (gui ??= load(GUI));
    for (const img of imgs) img.src = drawnIcon(img.dataset.icon!);
}

export type ParseSeed = (t: string) => {seed: string; text?: boolean};
export const loadParseSeed = (): Promise<ParseSeed> => load(SEED).then(m => m.parseSeed);

// ---- the wordmark: the project's own pixel font (demo/pixelfont.js's fallback glyphs; never the game's logo or fonts) ----
const FAMILY = 'GuiFallback';   // the family name the Explorer gives the same font
let font: Promise<boolean> | null = null;
const loadFont = () => font ??= load(FONT).then(m => m.installFallbackFont(FAMILY)).catch(() => false);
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
