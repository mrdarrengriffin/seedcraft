// node tools/seedfinder/bench.mjs <preset|query-json> [seconds] [fromSeed] — one thread of the seed finder's search for a while:
// seeds per second (every seed of a rejected structure layout counts: all 65,536 are ruled out at once), layouts per second
// and the matches found. One thread; the page runs one such loop per worker.
import { nodeSearcher } from './node-searcher.mjs';
import { preset, describe, nodes } from '../../demo/seedfinder/query.js';
import { lowerOf, upperOf } from '../../demo/seedfinder/rng.js';
const [what = 'village-spawn', secs = '20', from = '0'] = process.argv.slice(2);
const S = nodeSearcher();
const q = S.setQuery(preset(what) ?? JSON.parse(what));
const byId = new Map(nodes(q).map(n => [n.id, n]));
console.log(describe(q, byId));
const t0 = performance.now(), end = t0 + +secs * 1000;
let L = lowerOf(BigInt(from)), U = upperOf(BigInt(from)), covered = 0, layouts = 0, survivors = 0, full = 0, found = [];
outer: while (performance.now() < end) {
  const lay = S.layout(L); layouts++;
  if (!lay) { covered += 65536 - U; L++; U = 0; continue; }
  survivors++;
  for (; U < 65536; U++) {
    if ((U & 63) === 0 && performance.now() > end) break outer;
    const r = S.evalSeed(lay, U); covered++; full++;
    if (r) { found.push(r); console.log('MATCH', r.seed, r.score ? `score ${r.score.got}/${r.score.of}` : '', 'spawn', r.spawn.join(' '), r.stage, r.items.map(i => `${i.label} ${i.x},${i.z} d${i.d ?? ''}${i.area ? ' area ' + i.area : ''}`).join(' | ')); }
  }
  L++; U = 0;
}
const s = (performance.now() - t0) / 1000;
console.log(`${what}: ${s.toFixed(1)} s, ${Math.round(covered / s).toLocaleString('en-GB')} seeds/s (${Math.round(layouts / s).toLocaleString('en-GB')} layouts/s, ${survivors} layouts kept, ${Math.round(full / s)} seeds/s checked one by one), ${found.length} matches; resume from L ${L} U ${U}; ${(process.memoryUsage().rss / 1e6) | 0} MB`);
