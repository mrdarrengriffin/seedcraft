// src/lib/reserve.ts — hold the space a part of a page took last time, so it doesn't push the page down when its content
// arrives after the first paint (a list built from the game data, a form built by a module loaded at run time). One small
// localStorage entry of heights, keyed by page, element, window width and the link's hash (the state the part is built
// from). src/components/ReserveSpace.astro gives each part a min-height before the first paint; the page calls
// settleHeight() once the part is filled, which frees it and remembers the real height. A first visit fills in as before.
export const RESERVE_KEY = 'sc-reserve';
const MAX = 40;   // entries kept (the newest)

/** The key for `id` with the window and the hash as they are now (src/components/ReserveSpace.astro builds the same). */
export const reserveKey = (id: string, hash = location.hash) => `${location.pathname}|${id}|${innerWidth}|${hash}`;

/** `el` has its content: drop the height held for it and remember the real one, for this link (and the one the page
 *  loaded with, if the page has rewritten it since). */
export function settleHeight(el: HTMLElement) {
    const held = (window as {scReserve?: Record<string, string>}).scReserve ?? {}, first = held[el.id];
    delete held[el.id];
    el.dataset.settled = '';   // ReserveSpace's rule no longer applies
    const h = Math.round(el.getBoundingClientRect().height * 100) / 100;
    try {
        const m: Record<string, number> = JSON.parse(localStorage.getItem(RESERVE_KEY) ?? '{}') ?? {};
        for (const k of new Set([first, reserveKey(el.id)])) if (k) { delete m[k]; m[k] = h; }
        const keys = Object.keys(m);
        for (const k of keys.slice(0, Math.max(0, keys.length - MAX))) delete m[k];
        localStorage.setItem(RESERVE_KEY, JSON.stringify(m));
    } catch { /* storage blocked or full: the next load fills in as before */ }
}
