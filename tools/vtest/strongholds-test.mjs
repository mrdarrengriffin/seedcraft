// node tools/vtest/strongholds-test.mjs — the /spawn/ tool's 128 strongholds (demo/spawn-worker.js 'rings': locate.js rings() plus
// the ring numbers) against the official server's /locate structure minecraft:stronghold answers:
//   * answers with their query point ("<x> <y> <z> structure minecraft:stronghold => … at [x, ~, z]", tools/locate-ref.mjs logs,
//     LOCATE_LOG=<file>[,<file>]): the stronghold nearest to the query point must be the server's answer;
//   * answers in a server's own log (TOOLS_DIR/server-locate-<seed>/logs/latest.log, no query point): each must be one of the 128.
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib';
import {TOOLS} from './tools-dir.mjs';
import {fileLoader} from './loader.mjs';
import {flatSettings} from '../../demo/vanilla/flat.js';
import {parseNBT} from '../../demo/nbt.js';
import {createChunkGenerator} from '../../demo/vanilla/chunkgen.js';
import {createStructureGenerator} from '../../demo/vanilla/structures/index.js';
import {createLocator} from '../../demo/vanilla/structures/locate.js';

const loader = fileLoader(), flatLoader = fileLoader();
flatLoader.flat = flatSettings(flatLoader);   // a server made with level-type=flat (locate-ref.mjs LEVEL_TYPE=flat): Superflat's rings
const templates = id => { const [ns, p] = id.split(':'); return parseNBT(zlib.gunzipSync(fs.readFileSync(path.join(TOOLS, 'vanilla/data', ns, 'structure', p + '.nbt')))); };
function strongholds(seed, flat = false) {
    const L = flat ? flatLoader : loader;
    const cg = createChunkGenerator(seed, L), sg = createStructureGenerator({seed: BigInt(seed), loader: L, generator: cg.gen, biomeSource: cg.biomes, templates});
    return createLocator(sg).rings('minecraft:strongholds').map(r => ({cx: r.cx, cz: r.cz, lx: r.start?.lx, lz: r.start?.lz, ok: !!r.start}));
}
const RE = /The nearest minecraft:stronghold is at \[(-?\d+), ~, (-?\d+)\]/;
let bad = 0, n = 0;
const bySeed = new Map();
const get = (seed, flat = false) => {
    const k = seed + (flat ? '|flat' : '');
    if (!bySeed.has(k)) { const t = performance.now(), s = strongholds(seed, flat); console.log(`seed ${seed}${flat ? ' (Superflat)' : ''}: ${s.length} strongholds (${s.filter(x => x.ok).length} with a start), ${(performance.now() - t).toFixed(0)} ms`); bySeed.set(k, s); }
    return bySeed.get(k);
};
// 1. server logs: every answer is one of ours
for (const d of fs.readdirSync(TOOLS).filter(d => /^server-locate-/.test(d))) {
    const props = fs.readFileSync(path.join(TOOLS, d, 'server.properties'), 'utf8'), seed = /level-seed=(.*)/.exec(props)[1].trim(), log = path.join(TOOLS, d, 'logs/latest.log');
    if (!fs.existsSync(log)) continue;
    const S = get(seed, /level-type=minecraft\\?:flat/.test(props));
    for (const l of fs.readFileSync(log, 'utf8').split('\n')) {
        const m = RE.exec(l); if (!m) continue;
        n++; const x = +m[1], z = +m[2];
        if (!S.some(s => s.lx === x && s.lz === z)) { bad++; console.log(`  ${d}: ${x}, ${z} is not one of ours`); }
    }
}
// 2. answers with their query point: our nearest is the server's
for (const f of (process.env.LOCATE_LOG ?? '').split(',').filter(Boolean)) {
    const seed = process.env.SEED ?? /locref-(-?\d+)\.log$/.exec(path.basename(f))?.[1];
    const S = get(seed);
    for (const l of fs.readFileSync(f, 'utf8').split('\n')) {
        const q = /^(-?\d+) (-?\d+) (-?\d+) structure minecraft:stronghold =>/.exec(l), m = RE.exec(l);
        if (!q || !m) continue;
        n++; const [x, z] = [+q[1], +q[3]];
        let best = null, bd = Infinity; for (const s of S) { const d = (s.lx - x) ** 2 + (s.lz - z) ** 2; if (s.ok && d < bd) { bd = d; best = s; } }
        const ok = best.lx === +m[1] && best.lz === +m[2];
        if (!ok) bad++;
        console.log(`  from ${x}, ${z}: ours ${best.lx}, ${best.lz}, server ${m[1]}, ${m[2]} ${ok ? 'ok' : 'DIFFERS'}`);
    }
}
console.log(`${n} answers, ${bad} wrong`);
process.exitCode = bad ? 1 : 0;
