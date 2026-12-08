// node tools/vtest/spawn-test.mjs [--full] [seed…] — the /spawn/ tool's engine wrapper (demo/spawn.js) against reference worlds:
//   the world spawn in each server-<seed>-* world's level.dat (TOOLS_DIR, and the folders in SPAWN_WORLDS, comma-separated:
//   worlds made just for this, e.g. by starting the server on a new seed and stopping it), and the End gateway order in its
//   ender_dragon_fight.dat. Without --full only the climate search's spawn chunk is checked (fast); --full also decorates the
//   chunks (features and structures, as the server) to find the exact block, one world at a time.
//
// Each world is built as the server built it: its world type from data/minecraft/world_gen_settings.dat (Large Biomes and
// Amplified: other noise settings; Single Biome: a fixed biome source), or from a data pack's dimension/overworld.json. Worlds
// whose data packs change anything else (the `strip` pack of the *-terrain worlds removes features) are only checked for the
// spawn chunk.
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib';
import {TOOLS} from './tools-dir.mjs';
import {fileLoader} from './loader.mjs';
import {parseNBT} from '../../demo/nbt.js';
import {createChunkGenerator} from '../../demo/vanilla/chunkgen.js';
import {findSpawnOrigin, findWorldSpawn, gatewayOrder} from '../../demo/spawn.js';

const full = process.argv.includes('--full'), only = process.argv.slice(2).filter(a => !a.startsWith('--'));
const nbt = f => parseNBT(zlib.gunzipSync(fs.readFileSync(f)));
/** The overworld generator a world was made with: {settings: 'overworld' | 'large_biomes' | 'amplified', biome?} and whether a
 *  data pack does more than set it (then the exact block can't be reproduced here). */
function generatorOf(dir) {
    const wgf = path.join(dir, 'world/data/minecraft/world_gen_settings.dat');
    let gen = fs.existsSync(wgf) ? nbt(wgf).data?.dimensions?.['minecraft:overworld']?.generator : null, other = false;
    const packs = path.join(dir, 'world/datapacks');
    for (const p of fs.existsSync(packs) ? fs.readdirSync(packs) : []) {
        const dim = path.join(packs, p, 'data/minecraft/dimension/overworld.json');
        const files = fs.readdirSync(path.join(packs, p), {recursive: true}).filter(f => fs.statSync(path.join(packs, p, f)).isFile()).map(f => f.replace(/\\/g, '/'));
        if (fs.existsSync(dim)) gen = JSON.parse(fs.readFileSync(dim, 'utf8')).generator;
        if (files.some(f => f !== 'pack.mcmeta' && f !== 'data/minecraft/dimension/overworld.json')) other = true;
    }
    const settings = String(gen?.settings ?? 'minecraft:overworld').replace(/^minecraft:/, '');
    const biome = gen?.biome_source?.type === 'minecraft:fixed' ? String(gen.biome_source.biome) : undefined;
    return {settings, biome, other, type: biome ? 'single_biome ' + biome.replace(/^minecraft:/, '') : settings === 'overworld' ? 'normal' : settings};
}
// reference worlds by seed and world type: the level.dat spawn of a world that generated structures and features (else of any world)
const refs = new Map();
const dirs = [TOOLS, ...(process.env.SPAWN_WORLDS ?? '').split(',').filter(Boolean)].flatMap(root => fs.readdirSync(root).map(d => path.join(root, d)));
for (const d of dirs) {
    const lf = path.join(d, 'world', 'level.dat'), pf = path.join(d, 'server.properties');
    if (!fs.existsSync(lf) || !fs.existsSync(pf)) continue;
    const props = fs.readFileSync(pf, 'utf8'), seed = /level-seed=(.*)/.exec(props)?.[1]?.trim();
    if (!seed || (only.length && !only.includes(seed))) continue;
    const gen = generatorOf(d), structures = /generate-structures=true/.test(props);
    const D = nbt(lf).Data, sp = D.spawn ? [...D.spawn.pos] : [D.SpawnX, D.SpawnY, D.SpawnZ];
    const gwf = path.join(d, 'world/dimensions/minecraft/the_end/data/minecraft/ender_dragon_fight.dat');
    const gw = fs.existsSync(gwf) ? [...(nbt(gwf).data.gateways ?? [])] : null;
    const key = seed + '|' + gen.type, r = refs.get(key) ?? {seed, gen, worlds: []};
    r.worlds.push({d: path.basename(d), dir: d, sp, structures, other: gen.other, gw});
    refs.set(key, r);
}
const base = fileLoader();
/** The data as a world type sees it: its noise settings where the overworld's are asked for; a fixed biome. */
function loaderFor(gen) {
    const swap = gen.settings !== 'overworld' ? `minecraft/worldgen/noise_settings/${gen.settings}.json` : null;
    return {...base, fixedBiome: gen.biome,
        json: p => base.json(swap && p === 'minecraft/worldgen/noise_settings/overworld.json' ? swap : p),
        has: p => fs.existsSync(path.join(TOOLS, 'vanilla/data', p)), bytes: p => new Uint8Array(fs.readFileSync(path.join(TOOLS, 'vanilla/data', p)))};
}
let bad = 0, checked = 0;
for (const {seed, gen, worlds} of refs.values()) {
    const loader = loaderFor(gen);
    const cg = createChunkGenerator(seed, loader), t0 = performance.now(), o = findSpawnOrigin(cg.gen), ms = performance.now() - t0;
    console.log(`seed ${seed}, ${gen.type}: search ${o.x},${o.z} (chunk ${o.cx},${o.cz}; ${o.samples} samples, ${ms.toFixed(0)} ms)`);
    for (const w of worlds) {
        // the spawn block is in the 11×11 chunks around the origin's; usually the origin's own chunk
        const [sx, , sz] = w.sp, inChunk = (sx >> 4) === o.cx && (sz >> 4) === o.cz;
        console.log(`  ${w.d}: level.dat spawn ${w.sp.join(',')} ${inChunk ? 'in that chunk' : 'NOT in that chunk (a neighbour: run --full)'}`);
    }
    for (const w of worlds) if (w.gw) {
        const g = gatewayOrder(seed).stored, ok = g.join() === w.gw.join();
        if (!ok) bad++;
        console.log(`  gateways ${ok ? 'match' : 'DIFFER'} (${w.d}): ${g.join(',')}`);
        break;
    }
    if (!full) continue;
    const {createDecorator} = await import('../../demo/vanilla/decorate.js');
    const {createStructureGenerator} = await import('../../demo/vanilla/structures/index.js');
    const {createPlacer} = await import('../../demo/vanilla/structures/place.js');
    for (const w of [worlds.find(w => w.structures && !w.other), worlds.find(w => !w.structures && !w.other)].filter(Boolean)) {
        const cg2 = createChunkGenerator(seed, loader);
        const templates = id => { const [ns, p] = id.includes(':') ? id.split(':') : ['minecraft', id], f = `${ns}/structure/${p}.nbt`; return loader.has(f) ? parseNBT(zlib.gunzipSync(loader.bytes(f))) : null; };
        const deco = createDecorator(cg2, loader, {mode: 'shared', cacheChunks: 200, hot: 12, finalsCache: 4});
        const sg = createStructureGenerator({seed: BigInt(seed), loader, generator: cg2.gen, biomeSource: cg2.biomes, templates});
        const placer = createPlacer(sg, deco.B);
        if (w.structures) deco.setStructures({sg, placer}); else deco.setTemplatePlacer(placer);
        const t1 = performance.now();
        const r = await findWorldSpawn({gen: cg2.gen, chunkAt: (cx, cz) => deco.decorateChunk(cx, cz), B: deco.B, origin: o});
        const ok = r.pos.join() === w.sp.join();
        checked++; if (!ok) bad++;
        console.log(`  ${w.structures ? 'with' : 'without'} structures: ${r.pos.join(',')} after ${r.tried} chunk(s), ${(performance.now() - t1).toFixed(0)} ms — ${ok ? 'matches' : 'DIFFERS from'} ${w.d} ${w.sp.join(',')}`);
    }
}
console.log(bad ? `${bad} mismatch(es)` : `all match${full ? ` (${checked} exact spawn blocks)` : ''}`);
process.exitCode = bad ? 1 : 0;
