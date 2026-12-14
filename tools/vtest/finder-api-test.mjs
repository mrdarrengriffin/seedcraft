// node tools/vtest/finder-api-test.mjs <answers.txt> [dim]
// demo/finder-worker.js (what the site's /finder/ pages ask, through demo/finder-api.js) against the official server's /locate
// answers (tools/locate-ref.mjs; DIM=nether|end as locate-test.mjs): the worker runs here in Node, fed the game data from
// TOOLS_DIR/vanilla/data the way the page feeds it the jar's (exact.js packWorldgen). Structure queries only. Also checks that
// the worker's nearest search finds the /locate answer among its results (as the page lists them).
import fs from 'node:fs'; import path from 'node:path';
import {packWorldgen} from '../../demo/exact.js';
import {toolsPath} from './tools-dir.mjs';

const [file] = process.argv.slice(2), dim = process.env.DIM ?? 'overworld', seed = process.env.SEED ?? '20261130';
const root = toolsPath('vanilla/data'), files = new Map();
const walk = d => { for (const e of fs.readdirSync(d, {withFileTypes: true})) { const p = path.join(d, e.name); if (fs.statSync(p).isDirectory()) walk(p); else if (/minecraft[\\/](worldgen|tags|structure)[\\/]/.test(p)) files.set('data/' + path.relative(root, p).split(path.sep).join('/'), new Uint8Array(fs.readFileSync(p))); } };
walk(root);
const waiting = new Map();
globalThis.self = {postMessage: m => { waiting.get(m.id)?.(m); waiting.delete(m.id); }};
await import('../../demo/finder-worker.js');
let seq = 0;
const ask = msg => new Promise(res => { const id = ++seq; waiting.set(id, res); self.onmessage({data: {...msg, id}}); });
// VERSION=<version> with an older version's TOOLS_DIR: the page names it (exact.js worldgenVersionOf), as the data alone can't
self.onmessage({data: {type: 'data', pack: {...packWorldgen(files), ...(process.env.VERSION ? {version: process.env.VERSION} : {})}}});

const sets = new Map();   // structure id → set id
for (const [n, b] of files) { const m = /^data\/minecraft\/worldgen\/structure_set\/(.+)\.json$/.exec(n); if (m) for (const s of JSON.parse(new TextDecoder().decode(b)).structures) sets.set(s.structure, 'minecraft:' + m[1]); }
const tag = t => { const k = `data/minecraft/tags/worldgen/structure/${t.replace("minecraft:", "")}.json`; if (!files.has(k)) throw new Error("no " + k); const j = JSON.parse(new TextDecoder().decode(files.get(k))); return j.values.flatMap(v => v.startsWith('#') ? tag(v.slice(1)) : [v]); };
let ok = 0, bad = 0, near = 0;
for (const line of fs.readFileSync(file, 'utf8').split('\n').filter(l => / structure /.test(l))) {
    const [q, answer] = line.split(' => '), [x, y, z] = q.split(' ').slice(0, 3).map(Number), what = q.split(' ')[4];
    const ids = what.startsWith('#') ? tag(what.slice(1)) : [what], set = sets.get(ids[0]);
    const m = answer.match(/at \[(-?\d+), (~|-?\d+), (-?\d+)\] \((\d+) blocks away\)/);
    const theirs = m ? `[${m[1]}, ~, ${m[3]}] (${m[4]} blocks away)` : 'none';
    const r = await ask({op: 'locate', seed, dim, set, ids, x, y, z});
    if (r.failed) { console.log('FAIL', q, r.error); bad++; continue; }
    const mine = r.hit ? `[${r.hit.pos[0]}, ~, ${r.hit.pos[1]}] (${r.hit.dist} blocks away)` : 'none';
    const good = mine === theirs; good ? ok++ : bad++;
    // the nearest search (the page's list) contains the same start
    const nr = await ask({op: 'nearest', seed, dim, set, x, z, n: 5, filter: {ids}});
    const inList = !r.hit || nr.starts.some(s => s.cx === r.hit.start.cx && s.cz === r.hit.start.cz);
    if (inList) near++;
    console.log(good ? 'OK  ' : 'DIFF', q.padEnd(52), theirs.padEnd(34), good ? '' : 'mine ' + mine, inList ? '' : '(not in the nearest 5)', `${(r.ms ?? 0).toFixed(0)} ms`);
}
console.log(`finder worker, seed ${seed} ${dim}: ${ok} of ${ok + bad} /locate answers match the official server; ${near} of ${ok + bad} are in the nearest-5 list`);
process.exitCode = bad ? 1 : 0;
