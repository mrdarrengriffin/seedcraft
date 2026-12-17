// src/lib/paint-cache.ts — what a page dressed itself in last time, kept so the next page can show it before its first paint:
// the game's GUI sprites, the built pixel fonts, the icons (drawn and the game's) and the wordmark, as data URLs in
// localStorage (one key, a few hundred KB). Site.astro's inline <head> script reads it back: no plain-look flash, no font swap.
// The pages still load everything as before and write it here again, so a new game version or icon replaces the old within a
// page. Nothing here is sent anywhere; it's this browser's copy of what it already made. The Explorer reads and adds to the
// same copy (demo/gui-assets.js, through src/components/PaintEarly.astro and its shell's 'paint-keep' listener).
export const PAINT_KEY = 'sc-paint';
const VERSION = 1;
const MAX = 3_000_000;   // characters: stay well inside localStorage's ~5 MB

export interface PaintCache {
    v: number;
    /** --spr-<key>: data URL of each GUI sprite (src/lib/native.ts). */
    gui?: Record<string, string>;
    /** family → data URL of its font file (GuiGame: the game's font; GuiFallback: the project's, for the wordmark). */
    fonts?: Record<string, string>;
    /** 'i:<name>' (drawn icon) or 'g:<texture path>' (game icon) → data URL. */
    icons?: Record<string, string>;
    /** '<text>|<scale>|<dpr>' → the wordmark drawn: data URL and its CSS size. (Older copies may hold
     *  the Explorer's own, 'explorer|<text>|<device px per font px>|<dpr>', with the family drawn in: no longer drawn.) */
    marks?: Record<string, {u: string; w: number; h: number; fam?: string}>;
}

export function readPaint(): PaintCache {
    try { const c = JSON.parse(localStorage.getItem(PAINT_KEY) ?? 'null'); if (c?.v === VERSION) return c; } catch { /* blocked or broken */ }
    return {v: VERSION};
}
let pending: PaintCache | null = null, timer = 0;
/** Merge `patch` into the cache (written once things settle, not on every icon). */
export function savePaint(patch: Partial<PaintCache>) {
    const c = pending ??= readPaint();
    for (const k of ['gui', 'fonts', 'icons', 'marks'] as const) if (patch[k]) c[k] = {...(c[k] ?? {}), ...patch[k]} as never;
    clearTimeout(timer);
    timer = window.setTimeout(() => {
        const text = JSON.stringify(pending); pending = null;
        try { if (text.length < MAX) localStorage.setItem(PAINT_KEY, text); } catch { /* full or blocked: the page just paints as before */ }
    }, 400);
}

/** A blob:, data: or same-origin URL as a data URL. */
export async function dataUrl(url: string): Promise<string | null> {
    if (url.startsWith('data:')) return url;
    try {
        const blob = await (await fetch(url)).blob();
        return await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(blob); });
    } catch { return null; }
}
/** Font bytes as a data URL. */
export async function fontUrl(bytes: ArrayBuffer | Uint8Array) {
    const u = URL.createObjectURL(new Blob([bytes as BlobPart], {type: 'font/ttf'}));
    try { return await dataUrl(u); } finally { URL.revokeObjectURL(u); }
}
