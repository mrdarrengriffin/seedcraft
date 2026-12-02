// node tools/vtest/spawn-test.mjs [--full] [seed…] — the /spawn/ tool's engine wrapper (demo/spawn.js) against reference worlds:
//   the world spawn in each server-<seed>-* world's level.dat (TOOLS_DIR, and the folders in SPAWN_WORLDS, comma-separated:
//   worlds made just for this, e.g. by starting the server on a new seed and stopping it), and the End gateway order in its
//   ender_dragon_fight.dat. Without --full only the climate search's spawn chunk is checked (fast); --full also decorates the
//   chunks (features and structures, as the server) to find the exact block, one seed at a time.
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib';
import {TOOLS} from './tools-dir.mjs';
import {fileLoader} from './loader.mjs';
import {parseNBT} from '../../demo/nbt.js';
import {createChunkGenerator} from '../../demo/vanilla/chunkgen.js';
import {findSpawnOrigin, findWorldSpawn, gatewayOrder} from '../../demo/spawn.js';

const full = process.argv.includes('--full'), only = process.argv.slice(2).filter(a => !a.startsWith('--'));
const nbt = f => parseNBT(zlib.gunzipSync(fs.readFileSync(f)));
// reference worlds by seed: the level.dat spawn of a world that generated structures and features (else of any world)
const refs = new Map();
const dirs = [TOOLS, ...(process.env.SPAWN_WORLDS ?? '').split(',').filter(Boolean)].flatMap(root => fs.readdirSync(root).map(d => path.join(root, d)));
for (const d of dirs) {
    const lf = path.join(d, 'world', 'level.dat'), pf = path.join(d, 'server.properties');
    if (!fs.existsSync(lf) || !fs.existsSync(pf)) continue;
    const props = fs.readFileSync(pf, 'utf8'), seed = /level-seed=(.*)/.exec(props)?.[1]?.trim();
    if (!seed || (only.length && !only.includes(seed))) continue;
    const packs = fs.existsSync(path.join(d, 'world', 'datapacks')) && fs.readdirSync(path.join(d, 'world', 'datapacks')).length;
    const structures = /generate-structures=true/.test(props) && !packs;
    const D = nbt(lf).Data, sp = D.spawn ? [...D.spawn.pos] : [D.SpawnX, D.SpawnY, D.SpawnZ];
    const gwf = path.join(d, 'world/dimensions/minecraft/the_end/data/minecraft/ender_dragon_fight.dat');
    const gw = fs.existsSync(gwf) ? [...(nbt(gwf).data.gateways ?? [])] : null;
    const r = refs.get(seed) ?? {seed, worlds: []};
    r.worlds.push({d: path.basename(d), dir: d, sp, structures, gw});
    refs.set(seed, r);
}
const L = fileLoader();
const loader = {...L, has: p => fs.existsSync(path.join(TOOLS, 'vanilla/data', p)), bytes: p => new Uint8Array(fs.readFileSync(path.join(TOOLS, 'vanilla/data', p)))};
let bad = 0;
for (const {seed, worlds} of refs.values()) {
    const cg = createChunkGenerator(seed, loader), t0 = performance.now(), o = findSpawnOrigin(cg.gen), ms = performance.now() - t0;
    const ref = worlds.find(w => w.structures) ?? worlds[0];
    // the spawn block is in the 11×11 chunks around the origin's; usually the origin's own chunk
    const [sx, , sz] = ref.sp, inChunk = (sx >> 4) === o.cx && (sz >> 4) === o.cz;
    console.log(`seed ${seed}: search ${o.x},${o.z} (chunk ${o.cx},${o.cz}; ${o.samples} samples, ${ms.toFixed(0)} ms); level.dat spawn ${ref.sp.join(',')} (${ref.d}) ${inChunk ? 'in that chunk' : 'NOT in that chunk'}`);
    for (const w of worlds) if (w.gw) {
        const g = gatewayOrder(seed).stored, ok = g.join() === w.gw.join();
        if (!ok) bad++;
        console.log(`  gateways ${ok ? 'match' : 'DIFFER'} (${w.d}): ${g.join(',')}`);
        break;
    }
    if (full) {
        const {createDecorator} = await import('../../demo/vanilla/decorate.js');
        const {createStructureGenerator} = await import('../../demo/vanilla/structures/index.js');
        const {createPlacer} = await import('../../demo/vanilla/structures/place.js');
        for (const w of [worlds.find(w => w.structures), worlds.find(w => !w.structures && !fs.existsSync(path.join(w.dir, 'world', 'datapacks')))].filter(Boolean)) {
            const cg2 = createChunkGenerator(seed, loader);
            const templates = id => { const [ns, p] = id.includes(':') ? id.split(':') : ['minecraft', id], f = `${ns}/structure/${p}.nbt`; return loader.has(f) ? parseNBT(zlib.gunzipSync(loader.bytes(f))) : null; };
            const deco = createDecorator(cg2, loader, {mode: 'shared', cacheChunks: 200, hot: 12, finalsCache: 4});
            const sg = createStructureGenerator({seed: BigInt(seed), loader, generator: cg2.gen, biomeSource: cg2.biomes, templates});
            const placer = createPlacer(sg, deco.B);
            if (w.structures) deco.setStructures({sg, placer}); else deco.setTemplatePlacer(placer);
            const t1 = performance.now();
            const r = await findWorldSpawn({gen: cg2.gen, chunkAt: (cx, cz) => deco.decorateChunk(cx, cz), B: deco.B, origin: o});
            const ok = r.pos.join() === w.sp.join();
            if (!ok) bad++;
            console.log(`  ${w.structures ? 'with' : 'without'} structures: ${r.pos.join(',')} after ${r.tried} chunk(s), ${(performance.now() - t1).toFixed(0)} ms — ${ok ? 'matches' : 'DIFFERS from'} ${w.d} ${w.sp.join(',')}`);
        }
    } else if (!inChunk) console.log('  (the spawn is in a neighbouring chunk: run --full)');
}
console.log(bad ? `${bad} mismatch(es)` : 'all match');
process.exitCode = bad ? 1 : 0;
