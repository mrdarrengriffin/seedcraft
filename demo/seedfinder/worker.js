// seedfinder/worker.js — one search worker of the seed finder page (src/pages/seed-finder). Module worker; the page sends:
//   {op: 'init', pack}                          the game data (exact.js packWorldgen: one SharedArrayBuffer for every worker)
//   {op: 'query', q}                            the condition tree (query.js)
//   {op: 'lower', id, L, n, budget}             structure layouts L .. L+n-1: which can match → {survivors, scanned}
//   {op: 'upper', id, L, u0, u1, budget}        the seeds of layout L with upper bits u0 .. u1-1 → {results, next}
// Each job stops early after `budget` ms and says how far it got (scanned / next), so the page can hand out the rest.
import { packLoader } from '../exact.js';
import { gunzipSync } from '../inflate.js';
import { parseNBT } from '../nbt.js';
import { Searcher } from './search.js';

let S = null;
const layouts = new Map();   // L → layout (or null), a few: upper jobs for one layout come in a row
const layoutOf = L => {
    if (layouts.has(L)) return layouts.get(L);
    const lay = S.layout(L);
    if (layouts.size > 16) layouts.delete(layouts.keys().next().value);
    layouts.set(L, lay);
    return lay;
};

let loader = null, templates = null;
onmessage = async e => {
    const m = e.data;
    try {
        if (m.op === 'init') {
            const L = loader = packLoader(m.pack);
            templates = id => { const [ns, p] = id.includes(':') ? id.split(':') : ['minecraft', id], f = `${ns}/structure/${p}.nbt`; return L.has(f) ? parseNBT(gunzipSync(L.bytes(f))) : null; };
            S = new Searcher(L, templates);
            postMessage({op: 'ready', info: S.info()});
        } else if (m.op === 'query') {
            S.setQuery(m.q); layouts.clear();
            // conditions measured from the spawn: decided from the exact spawn block, which takes the decorator (loaded once)
            if (S.spawnBased && !S.exactSpawn) S.setExactSpawn((await import('./exact-spawn.js')).createExactSpawn(loader, templates));
            postMessage({op: 'query'});
        } else if (m.op === 'lower') {
            const t0 = performance.now(), survivors = [];
            let i = 0;
            for (; i < m.n; i++) {
                if ((i & 63) === 0 && i && performance.now() - t0 > m.budget) break;
                const L = (m.L + i) % 281474976710656;
                const lay = layoutOf(L);
                if (lay) survivors.push(L);
            }
            postMessage({op: 'lower', id: m.id, survivors, scanned: i, ms: performance.now() - t0});
        } else if (m.op === 'upper') {
            const t0 = performance.now(), results = [], lay = layoutOf(m.L);
            let u = m.u0;
            if (lay) for (; u < m.u1; u++) {
                if (u > m.u0 && performance.now() - t0 > m.budget) break;
                const r = S.evalSeed(lay, u);
                if (r) results.push(r);
            } else u = m.u1;
            postMessage({op: 'upper', id: m.id, results, next: u, ms: performance.now() - t0});
        }
    } catch (err) {
        postMessage({op: 'error', id: m.id, error: String(err?.stack ?? err)});
    }
};
