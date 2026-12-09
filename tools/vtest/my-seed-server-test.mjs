// node tools/vtest/my-seed-server-test.mjs [--refresh]
// The Seed finder's "Search my seed" (src/lib/my-seed.ts ChainSearch, run here in Node by my-seed-engine.mjs) against the
// official server, on two fixed seeds and chains that between them use every kind of step: a structure, a variant (a giant
// ruined portal, a zombie village), a biome patch, a Nether step, a cluster, and "from" the step before, an earlier step, the
// start, 0, 0, the world spawn and a fixed point. For each step of the first places found (SEED=, PLACES=), the server is asked
// what /locate says from that step's starting point:
//   - a structure step: the server's /locate structure must be our nearest match from there ("ORDER" when it isn't because
//     /locate takes the first ring of placement cells with one, not the nearest: then our own port of /locate must give the
//     server's answer and ours must be nearer); and /locate from the place we report must answer that same place (it is
//     there). A variant step: the server can't ask for the variant, so its
//     nearest (any kind) must be no farther than ours, and the place must be there;
//   - a biome step: the server's /locate biome from the step's start must be the first hit of our search along the same spiral,
//     and /locate biome from the patch's middle we report must answer 0 blocks away (the middle is in the biome);
//   - a cluster: /locate from each member must answer that member; the farm range is checked again here with a different
//     smallest-circle algorithm (Welzl's) over the members' outlines, and the AFK spot must be within range of every corner.
// The server's answers are kept in TOOLS_DIR/vtest/ref/my-seed-server-<seed>.json (gitignored), so a rerun needs no server;
// --refresh asks again. The server is the 26.3 server jar under TOOLS_DIR with its JDK (as tools/locate-ref.mjs starts it),
// so TOOLS_DIR's vanilla/data must be 26.3's (the default tools/).
import fs from 'node:fs'; import path from 'node:path'; import {spawn} from 'node:child_process';
import {mySeedSearch} from './my-seed-engine.mjs';
import {TOOLS, toolsPath, serverJar, jdkJava} from './tools-dir.mjs';
import * as Q from '../../demo/seedfinder/query.js';


const PLACES = +(process.env.PLACES ?? 12), refresh = process.argv.includes('--refresh');
/** [seed, chain]: two chains, between them every kind of step and every kind of "from". */
const CASES = [
    ['20261130', {start: 's', steps: [
        {k: 'structure', s: 'village', r: 3000},                                   // 1: from the start (the world spawn)
        {k: 'structure', s: 'ruined_portal', v: 'giant', r: 4000, f: 'o'},         // 2: a variant, from 0, 0
        {k: 'biome', b: 'birch_forest', r: 2000, f: 0},                            // 3: a biome patch, from step 1
        {k: 'structure', s: 'fortress', r: 500, f: 0},                             // 4: the Nether, from step 1 (÷ 8)
        {k: 'cluster', s: 'monument', n: 2, r: 5000, f: 'start'},                  // 5: a cluster, from the start
        {k: 'structure', s: 'village', v: 'zombie', r: 10000, f: [1000, -1000]},   // 6: a variant, from a fixed point
    ]}],
    ['1', {start: [500, -700], steps: [
        {k: 'structure', s: 'stronghold', r: 4000},                                // 1: from a typed-in start
        {k: 'structure', s: 'village', r: 1500},                                   // 2: from the step before
        {k: 'biome', b: 'plains', r: 1500, f: 'start'},                            // 3: a biome patch, from the start
        {k: 'structure', s: 'bastion', r: 500, f: 1},                              // 4: the Nether, from step 2
        {k: 'cluster', s: 'swamp_hut', n: 2, r: 30000, f: 'o'},                    // 5: a cluster, from 0, 0
        {k: 'structure', s: 'ruined_portal', r: 3000, f: 's'},                     // 6: from the world spawn
    ]}],
].filter(([seed]) => !process.env.SEED || process.env.SEED === seed);
// what to ask /locate structure for: the structure, or the tag of the set's structures
const TAGS = {villages: '#minecraft:village', ruined_portals: '#minecraft:ruined_portal'};
const what = st => { const S = Q.STRUCTURE_BY_KEY[st.s]; return S.ids?.length === 1 ? 'minecraft:' + S.ids[0] : TAGS[S.set] ?? 'minecraft:' + st.s; };
const IN = {overworld: 'minecraft:overworld', nether: 'minecraft:the_nether', end: 'minecraft:the_end'};
const q = (dim, x, z, w) => `${dim} ${Math.round(x)} 64 ${Math.round(z)} ${w}`;
function parse(a) {
    const m = a?.match(/at \[(-?\d+), (~|-?\d+), (-?\d+)\] \((\d+) blocks away\)/);
    return m ? {x: +m[1], y: m[2] === '~' ? null : +m[2], z: +m[3], d: +m[4]} : null;
}
const dimOf = st => st.k === 'biome' ? 'overworld' : Q.STRUCTURE_BY_KEY[st.s].dim;
const into = (p, from, to) => from === to ? p : to === 'nether' ? {x: Math.floor(p.x / 8), z: Math.floor(p.z / 8)} : {x: p.x * 8, z: p.z * 8};
const pt = p => p ? `${p.x}, ${p.z}` : 'none';

let ok = 0, bad = 0, order = 0, few = false;
for (const [SEED, CHAIN] of CASES) {
    const cacheFile = toolsPath(`vtest/ref/my-seed-server-${SEED}.json`);
    const cache = !refresh && fs.existsSync(cacheFile) ? JSON.parse(fs.readFileSync(cacheFile, 'utf8')) : {};
    const s = await mySeedSearch(SEED), pool = s['pool'];
    const places = [];
    await s.run({seed: SEED, ...CHAIN}, p => places.push(p), {max: PLACES});
    if (places.length < 2) few = true;
    const spawnPt = await s.spawn();
    const fixed = f => f === 'o' ? {x: 0, z: 0} : f === 's' ? spawnPt : {x: f[0], z: f[1]};
    const start = fixed(CHAIN.start);
    const anchorOf = (i, path) => {
        const f = CHAIN.steps[i].f;
        if (f === undefined) return i ? path[i - 1] : start;
        if (typeof f === 'number') return path[f];
        return f === 'start' ? start : fixed(f);
    };
    // {tag, what, q (a server question) or local, test(answer) → 'ok' | 'order' | 'diff', text}
    const checks = [];
    for (const [pi, path] of places.entries()) {
        for (let i = 0; i < CHAIN.steps.length; i++) {
            const st = CHAIN.steps[i], dim = dimOf(st), at = anchorOf(i, path), a = into(at, at.dim ?? 'overworld', dim), f = path[i];
            const tag = `place ${pi + 1} step ${i + 1}`, S = Q.STRUCTURE_BY_KEY[st.s], set = S && 'minecraft:' + S.set;
            if (st.k === 'structure') {
                const ours = (await s['find'](st, a, dim, 1))[0];
                if (!st.v) {
                    // /locate isn't always the nearest: it takes the first ring of placement cells (around the one the point is
                    // in) that has one. When it differs, our port of /locate must give the server's answer, and ours be nearer
                    const ids = S.ids ? S.ids.map(x => 'minecraft:' + x) : null;
                    const loc = (await pool.run({op: 'locate', seed: SEED, dim, set, ids, x: a.x, y: 64, z: a.z})).hit;
                    const lp = loc && {x: loc.pos[0], z: loc.pos[1]};
                    checks.push({tag, what: `nearest ${what(st)} from ${a.x}, ${a.z} (${dim})`, q: q(dim, a.x, a.z, 'structure ' + what(st)),
                        test: r => {
                            const same = !!r && !!ours && r.x === ours.x && r.z === ours.z;
                            const explained = !same && !!r && !!ours && !!lp && lp.x === r.x && lp.z === r.z && Math.hypot(ours.x - a.x, ours.z - a.z) < Math.hypot(r.x - a.x, r.z - a.z);
                            return [same ? 'ok' : explained ? 'order' : 'diff', `server ${pt(r)}, ours ${pt(ours)}${same ? '' : `, our /locate port ${pt(lp)}`}`];
                        }});
                } else checks.push({tag, what: `nearest ${what(st)} (any kind) from ${a.x}, ${a.z} no farther than our ${st.v} one`, q: q(dim, a.x, a.z, 'structure ' + what(st)),
                    test: r => [!!r && Math.hypot(r.x - a.x, r.z - a.z) <= f.d + 0.5 ? 'ok' : 'diff', `server ${pt(r)}${r ? ` (${Math.round(Math.hypot(r.x - a.x, r.z - a.z))})` : ''}, ours ${pt(f)} (${Math.round(f.d)})`]});
                checks.push({tag, what: `${f.label} is at ${pt(f)}`, q: q(dim, f.x, f.z, 'structure ' + what(st)),
                    test: r => [!!r && r.x === f.x && r.z === f.z ? 'ok' : 'diff', `server ${pt(r)}`]});
            } else if (st.k === 'biome') {
                const id = s['VBIOMES'].indexOf('minecraft:' + st.b), total = s['spiralLength'](Math.ceil(st.r / 32));
                const hit = (await pool.run({op: 'biome', seed: SEED, dim: 'overworld', ids: [id], x: Math.round(a.x), y: 64, z: Math.round(a.z), i0: 0, i1: total})).hit;
                checks.push({tag, what: `first ${st.b} from ${a.x}, ${a.z}`, q: q(dim, a.x, a.z, 'biome minecraft:' + st.b),
                    test: r => [!!r && !!hit && r.x === hit.x && r.z === hit.z && r.y === hit.y ? 'ok' : 'diff', `server ${r ? `${r.x}, ${r.y}, ${r.z}` : 'none'}, ours ${hit ? `${hit.x}, ${hit.y}, ${hit.z}` : 'none'}`]});
                checks.push({tag, what: `the patch's middle ${pt(f)} is ${st.b}`, q: q(dim, f.x, f.z, 'biome minecraft:' + st.b),
                    test: r => [!!r && r.x === f.x && r.z === f.z ? 'ok' : 'diff', `server ${r ? `${pt(r)} (${r.d} blocks away)` : 'none'}`]});
            } else {
                for (const m of f.members) checks.push({tag, what: `member ${m.label} is at ${pt(m)}`, q: q(dim, m.x, m.z, 'structure ' + what(st)),
                    test: r => [!!r && r.x === m.x && r.z === m.z ? 'ok' : 'diff', `server ${pt(r)}`]});
                // the range maths, again: the members' outlines (the engine's pieces), Welzl's smallest circle, the AFK spot
                const range = 128, boxes = [];
                for (const m of f.members) {
                    const near = (await pool.nearest({seed: SEED, dim, set, x: m.x, z: m.z, n: 1})).starts[0];
                    boxes.push((await pool.run({op: 'detail', seed: SEED, dim, set, cx: near.cx, cz: near.cz})).detail.bb);
                }
                const corners = boxes.flatMap(b => [[b[0], b[2]], [b[3] + 1, b[2]], [b[0], b[5] + 1], [b[3] + 1, b[5] + 1]]);
                const c = welzl(corners), far = Math.max(...corners.map(([x, z]) => Math.hypot(x - f.x, z - f.z)));
                checks.push({tag, what: `range: every corner of ${boxes.length} outlines within ${range} of the AFK spot ${pt(f)}`, local: true,
                    test: () => [c.r <= range && far <= range + 0.75 && f.d <= st.r ? 'ok' : 'diff',
                        `smallest circle ${c.r.toFixed(2)} at ${c.x.toFixed(1)}, ${c.z.toFixed(1)}; farthest corner from the spot ${far.toFixed(2)}; spot ${Math.round(f.d)} from its start (≤ ${st.r})`]});
            }
        }
    }

    // ask the server what isn't cached
    const need = [...new Set(checks.filter(c => !c.local && !(c.q in cache)).map(c => c.q))];
    if (need.length) {
        if (process.env.NO_SERVER) { console.log(`seed ${SEED}: ${need.length} answers not cached and NO_SERVER is set`); process.exit(2); }
        Object.assign(cache, await askServer(SEED, need));
        fs.mkdirSync(path.dirname(cacheFile), {recursive: true});
        fs.writeFileSync(cacheFile, JSON.stringify(cache, null, 1));
    }
    console.log(`seed ${SEED}: ${places.length} places for ${JSON.stringify(CHAIN)}`);
    for (const [pi, p] of places.entries()) console.log(`  place ${pi + 1}: ${p.map(f => `${f.label} ${pt(f)}${f.dim !== 'overworld' ? ' (' + f.dim + ')' : ''}`).join(' → ')}`);
    const shown = new Set();
    for (const c of checks) {
        const [res, text] = c.test(c.local ? null : parse(cache[c.q]));
        res === 'ok' ? ok++ : res === 'order' ? order++ : bad++;
        const line = `${res === 'ok' ? 'ok   ' : res === 'order' ? 'ORDER' : 'DIFF '} ${c.what}: ${text}${c.local ? '' : `  [${cache[c.q]}]`}`;
        if ((res !== 'ok' || process.env.VERBOSE) && !shown.has(line)) { shown.add(line); console.log(`${line}  (${c.tag}…)`); }
    }
}
console.log(`my-seed vs server: ${ok} of ${ok + order + bad} checks agree, ${order} differ only by /locate's search order (our port of /locate agrees with the server), ${bad} differ`);
process.exitCode = bad || few ? 1 : 0;


/** Smallest enclosing circle (Welzl's algorithm, randomised; a different method from my-seed.ts's brute force). */
function welzl(pts) {
    const P = pts.map(([x, z]) => ({x, z})).sort(() => Math.random() - 0.5);
    const inC = (c, p) => Math.hypot(p.x - c.x, p.z - c.z) <= c.r + 1e-7;
    const two = (a, b) => ({x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, r: Math.hypot(a.x - b.x, a.z - b.z) / 2});
    const three = (a, b, c) => {
        const bx = b.x - a.x, bz = b.z - a.z, cx = c.x - a.x, cz = c.z - a.z, d = 2 * (bx * cz - bz * cx);
        if (Math.abs(d) < 1e-12) { const o = [two(a, b), two(a, c), two(b, c)].sort((p, q) => q.r - p.r); return o[0]; }
        const ux = (cz * (bx * bx + bz * bz) - bz * (cx * cx + cz * cz)) / d, uz = (bx * (cx * cx + cz * cz) - cx * (bx * bx + bz * bz)) / d;
        return {x: a.x + ux, z: a.z + uz, r: Math.hypot(ux, uz)};
    };
    let c = {x: 0, z: 0, r: -1};
    for (let i = 0; i < P.length; i++) if (c.r < 0 || !inC(c, P[i])) {
        c = {x: P[i].x, z: P[i].z, r: 0};
        for (let j = 0; j < i; j++) if (!inC(c, P[j])) {
            c = two(P[i], P[j]);
            for (let k = 0; k < j; k++) if (!inC(c, P[k])) c = three(P[i], P[j], P[k]);
        }
    }
    return c;
}

/** Start the official server for a seed (its world under TOOLS_DIR/server-locate-<seed>, as tools/locate-ref.mjs makes it) and
 *  ask each query ("<dim> x y z structure|biome <id>") with execute in <dim> positioned … run locate …. */
function askServer(seed, queries) {
    return new Promise((resolve, reject) => {
        const dir = path.join(TOOLS, `server-locate-${seed}`);
        fs.mkdirSync(dir, {recursive: true});
        fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');   // accepted by the user for local reference generation
        fs.writeFileSync(path.join(dir, 'server.properties'), [`level-seed=${seed}`, 'online-mode=false', `server-port=${process.env.SERVER_PORT ?? 25598}`, 'enable-rcon=false', 'view-distance=2',
            'simulation-distance=2', 'spawn-protection=0', 'max-players=1', 'generate-structures=true', 'enable-query=false', 'pause-when-empty-seconds=-1', 'difficulty=peaceful', 'max-tick-time=-1'].join('\n') + '\n');
        console.log(`asking the server ${queries.length} questions (${path.basename(serverJar())}, ${dir})`);
        const p = spawn(jdkJava(), ['-Xmx2G', '-jar', serverJar(), '--nogui'], {cwd: dir});
        const out = {}, t0 = Date.now();
        let buf = '', qi = -1, waiting = false, timer = null;
        const send = c => p.stdin.write(c + '\n');
        const next = () => {
            clearTimeout(timer);
            if (++qi >= queries.length) { console.log(`${queries.length} answers in ${((Date.now() - t0) / 1000).toFixed(0)} s`); send('stop'); return; }
            const [dim, x, y, z, ...w] = queries[qi].split(' ');
            waiting = true; send(`execute in ${IN[dim]} positioned ${x} ${y} ${z} run locate ${w.join(' ')}`);
            timer = setTimeout(() => { out[queries[qi]] = 'TIMEOUT'; next(); }, 300000);
        };
        p.stdout.on('data', d => {
            buf += d;
            let nl;
            while ((nl = buf.indexOf('\n')) >= 0) {
                const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
                if (qi < 0 && /Done \(/.test(line)) { next(); continue; }
                if (!waiting) continue;
                const m = line.match(/\]: (?:System chat: )?(The nearest .*|Could not find .*|Unknown .*|Incorrect .*)$/);
                if (m) { waiting = false; out[queries[qi]] = m[1]; next(); }
            }
        });
        p.on('exit', code => { clearTimeout(timer); qi >= queries.length ? resolve(out) : reject(new Error('the server exited ' + code)); });
    });
}
