// track.js — custom events for Plausible (src/components/Analytics.astro loads it on every page of the site; on the engine's
// development page /demo/ there is none, and these do nothing). Props say how the page was used, never what was typed:
// no seeds, player names, server addresses or file names.
//
//   track('Explorer seed', {how: 'random'})        every time
//   trackOnce('Explorer view', {view: '3d'})       once per page load for each distinct name + props

export function track(name, props) {
    try { globalThis.plausible?.(name, props ? {props} : undefined); } catch { /* blocked or not loaded: fine */ }
}
const sent = new Set();
export function trackOnce(name, props) {
    const k = name + JSON.stringify(props ?? {});
    if (!sent.has(k)) { sent.add(k); track(name, props); }
}
/** Seconds as a coarse bucket ("<5", "5–10", "10–20", "20–40", "40+"): enough to see slow loads, nothing finer. */
export const secondsBucket = s => s < 5 ? '<5' : s < 10 ? '5–10' : s < 20 ? '10–20' : s < 40 ? '20–40' : '40+';
