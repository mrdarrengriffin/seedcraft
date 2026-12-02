// code-fp.js — the exact generator's code fingerprint (exact.js and every module it imports), part of every IndexedDB cache key
// of generated chunks and map tiles. Its own small module, so the page can start it first thing (index.html), while the rest
// of the code is still loading: a repeat visit draws its saved map as soon as this and the saved data's key are known.
import {fingerprint} from './chunk-cache.js';

/** Fingerprint of the exact generator's source code (exact.js and everything it imports, statically or with import()),
 *  for the chunk-cache keys: a changed generator never reads chunks an older one stored, whether or not GENERATOR_VERSION
 *  was bumped. Fetches the module texts (normally from the HTTP cache); null if that isn't possible (then only the
 *  version tag guards the cache). */
let codeFp = null;
export function generatorFingerprint() {
    return codeFp ??= (async () => {
        try {
            // each module is fetched as soon as the one importing it has arrived (a whole level at once, not one at a time): the
            // same texts, so the same fingerprint, in a few round trips instead of ~60
            const seen = new Map(), IMPORT = /\b(?:import|export)\s*(?:[\w*{}\s,$]+\s*from\s*)?\(?\s*['"](\.{1,2}\/[^'"]+\.js)['"]/g;
            const visit = url => {
                if (!seen.has(url)) seen.set(url, (async () => {
                    const r = await fetch(url);
                    const text = r.ok ? await r.text() : '#' + r.status;   // a path only named in a comment: no file
                    if (!r.ok) return text;
                    // real imports only: comment lines (e.g. usage examples in a module's header) are not followed (no 404s)
                    const code = text.split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
                    await Promise.all([...code.matchAll(IMPORT)].map(m => visit(new URL(m[1], url).href)));
                    return text;
                })());
                return seen.get(url);
            };
            await visit(new URL('./exact.js', import.meta.url).href);
            const enc = new TextEncoder();
            let h = 0x811c9dc5;
            for (const url of [...seen.keys()].sort()) { h = fingerprint(enc.encode(url.replace(/^.*\/demo\//, '')), 1, h); h = fingerprint(enc.encode(await seen.get(url)), 1, h); }
            return `c${seen.size}.${h.toString(36)}`;
        } catch (e) { console.warn('exact: generator fingerprint unavailable', e?.message ?? e); return null; }
    })();
}
