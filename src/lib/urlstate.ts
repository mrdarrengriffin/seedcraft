// src/lib/urlstate.ts — a tool's state in the URL hash (#a=1&b=2), so a result can be shared and bookmarked.
/** The hash's parameters. */
export const readHash = () => new URLSearchParams(location.hash.slice(1));
/** Write the state (empty or undefined values dropped) with replaceState: no history entry per change. */
export function writeHash(state: Record<string, string | number | boolean | undefined | null>) {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(state)) if (v !== undefined && v !== null && v !== '' && v !== false) p.set(k, String(v));
    const s = p.toString().replace(/%2C/g, ',').replace(/%3A/g, ':').replace(/%7E/g, '~');
    history.replaceState(history.state, '', s ? '#' + s : location.pathname + location.search);
}
export const esc = (s: string) => s.replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]!));
