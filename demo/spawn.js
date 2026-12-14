// spawn.js — world spawn, End gateways and stronghold positions for the /spawn/ tool, on the exact generator (demo/vanilla).
// A wrapper only: it reads the engine's density functions, decorated chunks and structure placement, and changes none of them.
//
//   import {findSpawnOrigin, spawnChunkOrder, spawnPosInChunk, findWorldSpawn, gatewayOrder} from '/demo/spawn.js';
//   findSpawnOrigin(gen)                → {x, z, cx, cz, fitness, samples}: the climate search's block (the spawn chunk)
//   spawnChunkOrder()                   → [[dx, dz]…] the 121 chunks around it, in the order the server tries them
//   spawnPosInChunk(chunk, B)           → [x, y, z] | null: the first column of a decorated chunk a player can stand on
//   findWorldSpawn({gen, chunkAt, B})   → {origin, pos, chunk, tried, fallback}: the world spawn the server stores
//   gatewayOrder(seed)                  → [{n, index, x, y, z}…] the 20 End gateways in the order they open
//
// How the game does it (26.3 / 26.4; before 26.3 the same, with climate parameters as the targets; behaviour read from
// the server, written here from scratch):
//  1. The overworld's noise settings list `spawn_target` points: ranges of some density functions (continentalness well
//     inland, and "weirdness" away from 0, which keeps rivers and valleys away). At a block the fitness is the summed squared
//     distance of each function's value (×10000, truncated) outside its range, for the best target point, times 2048², plus
//     the squared distance from 0,0. Lower is better.
//  2. The search starts at 0,0, then walks two spirals of points around the best point so far: radius 512 to 2048 in 512
//     steps, then 32 to 512 in 32 steps (an angle step of step/radius per point). Each point is sampled at its quart corner.
//  3. The chunk holding the best point is the spawn chunk. The server then tries the 11×11 chunks around it in a square
//     spiral; in each it looks at the columns x-major, and takes the first whose top motion-blocking block is not under
//     water, walking down to the first block with a full top face. The spawn is the block above it.
//  4. If no chunk has one, the spawn is the spawn chunk's middle at y 64.
import {SamplerContext} from './vanilla/density.js';
import {Legacy} from './vanilla/random.js';
import {HM} from './vanilla/features/world.js';
import {UP} from './vanilla/features/blocks.js';
import {legacySpawnSource, spawnFitness} from './seedfinder/spawn.js';

const f32 = Math.fround;
/** Climate.quantizeCoord: (long) (value * 10000F), the value a float first. */
const quantize = v => Math.trunc(f32(f32(v) * 10000));
/** A Climate.Parameter from its JSON: a number, [min, max] or {min, max}. */
function parameter(j) {
    const [a, b] = typeof j === 'number' ? [j, j] : Array.isArray(j) ? j : [j.min, j.max];
    return [quantize(a), quantize(b)];
}
const distance = (p, v) => v > p[1] ? v - p[1] : Math.max(p[0] - v, 0);

/** The spawn target points of a generator's noise settings, compiled: [[[sampler, [min, max]]…]…]. */
export function spawnTargets(gen) {
    const list = gen.settings.spawn_target ?? [];
    // before 26.3 (legacy/): the points are climate parameters, read from the router's climate functions
    const src = gen.legacy ? legacySpawnSource(k => gen.router[k].sampler) : gen.density;
    return list.map(point => Object.entries(point).map(([fn, range]) => [src.getSampler(fn), parameter(range)]));
}

/** NoiseSpawnFinder: the block the overworld's spawn search picks (its chunk is the spawn chunk). Without spawn targets
 *  (other noise settings) the origin is 0,0. */
export function findSpawnOrigin(gen) {
    const targets = spawnTargets(gen);
    if (!targets.length) return {x: 0, z: 0, cx: 0, cz: 0, fitness: 0, samples: 0};
    const ctx = new SamplerContext({caches: true});
    let samples = 0;
    const fit = spawnFitness(gen.legacy ? gen.version : null);
    const fitnessAt = (x, z) => {
        samples++;
        const qx = x >> 2 << 2, qz = z >> 2 << 2;   // QuartPos.toBlock(QuartPos.fromBlock(x))
        let best = Infinity;
        for (const point of targets) {
            let f = 0;
            for (const [s, range] of point) { const d = distance(range, quantize(s.sampleValue(ctx, qx, 0, qz))); f += d * d; }
            if (f < best) best = f;
        }
        const bias = fit.bias(x, z);                      // Mth.square(int) + Mth.square(int); before 1.21.2 see spawnFitness
        return best * fit.scale + bias;                   // × 2048², long arithmetic (exact in a double at these sizes)
    };
    let bx = 0, bz = 0, bf = fitnessAt(0, 0);
    const spiral = (maxRadius, step) => {
        let angle = 0, radius = step;
        const ox = bx, oz = bz;
        while (radius <= maxRadius) {
            const x = ox + Math.trunc(Math.sin(angle) * radius), z = oz + Math.trunc(Math.cos(angle) * radius);
            const f = fitnessAt(x, z);
            if (f < bf) { bf = f; bx = x; bz = z; }
            angle = f32(angle + f32(step / radius));
            if (angle > Math.PI * 2) { angle = 0; radius = f32(radius + step); }
        }
    };
    spiral(2048, 512);
    spiral(512, 32);
    ctx.close?.();
    return {x: bx, z: bz, cx: bx >> 4, cz: bz >> 4, fitness: bf, samples};
}

/** MinecraftServer.setInitialSpawn's chunk order: a square spiral over the 11×11 chunks around the spawn chunk. */
export function spawnChunkOrder(r = 5) {
    const out = [];
    let x = 0, z = 0, dx = 0, dz = -1;
    for (let i = 0; i < (2 * r + 1) ** 2; i++) {
        if (x >= -r && x <= r && z >= -r && z <= r) out.push([x, z]);
        if (x === z || (x < 0 && x === -z) || (x > 0 && x === 1 - z)) { const t = dx; dx = -dz; dz = t; }
        x += dx; z += dz;
    }
    return out;
}

/** PlayerSpawnFinder.getSpawnPosInChunk on a decorated chunk (decorate.js finish(): blocks, heightmaps, minY):
 *  columns x-major; a column whose surface is liquid is skipped; else down from above the top motion-blocking block to the
 *  first block with a full top face (a liquid on the way: none). B: the engine's block table (features/blocks.js). */
export function spawnPosInChunk(c, B) {
    const bx = c.cx << 4, bz = c.cz << 4;
    for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) {
        const p = spawnPosInColumn(c, B, x, z);
        if (p) return [bx + x, p, bz + z];
    }
    return null;
}
/** The y a player can stand at in column x, z (0..15) of a decorated chunk, or null (PlayerSpawnFinder.getLevelRespawnPos). */
export function spawnPosInColumn(c, B, x, z) {
    const minY = c.minY, hm = c.heightmaps, i = z * 16 + x;
    const top = hm.MOTION_BLOCKING[i] - 1, surface = hm.WORLD_SURFACE[i] - 1, floor = hm.OCEAN_FLOOR[i] - 1;   // ChunkAccess.getHeight
    if (top < minY) return null;
    if (surface <= top && surface > floor) return null;   // water (or other liquid) on top
    for (let y = top + 1; y >= minY; y--) {
        const id = c.blocks[((y - minY) * 16 + z) * 16 + x];
        if (B.fluid(id)) return null;
        if (B.collisionFull(id, UP)) return y + 1;
    }
    return null;
}

/** The world spawn the server stores in level.dat. chunkAt(cx, cz) → a decorated chunk (with structures, as the server);
 *  onChunk(i, cx, cz) is called before each chunk is tried (progress). Async-friendly: chunkAt may return a promise. */
export async function findWorldSpawn({gen, chunkAt, B, origin = null, onChunk = () => {}}) {
    origin ??= findSpawnOrigin(gen);
    const order = spawnChunkOrder();
    for (let i = 0; i < order.length; i++) {
        const cx = origin.cx + order[i][0], cz = origin.cz + order[i][1];
        onChunk(i, cx, cz);
        const pos = spawnPosInChunk(await chunkAt(cx, cz), B);
        if (pos) return {origin, pos, chunk: [cx, cz], tried: i + 1, fallback: false};
    }
    // ChunkGenerator.getSpawnHeight (64) at the spawn chunk's middle
    return {origin, pos: [(origin.cx << 4) + 8, 64, (origin.cz << 4) + 8], chunk: [origin.cx, origin.cz], tried: order.length, fallback: true};
}

// ---- the End ----------------------------------------------------------------------------------------------
/** End gateway n (0..19) of the ring at radius 96: EnderDragonFight.spawnNewGateway's block (y 75). */
export function gatewayPos(n) {
    const a = 2 * (-Math.PI + (Math.PI / 20) * n);
    return {x: Math.floor(96 * Math.cos(a)), y: 75, z: Math.floor(96 * Math.sin(a))};
}
/** The order the 20 gateways open in (one per dragon kill): the world seed shuffles 0..19 (Util.shuffle with a
 *  java.util.Random-style generator) and each kill takes the last one left. */
export function gatewayOrder(seed) {
    const list = Array.from({length: 20}, (_, i) => i), r = Legacy.fromSeed(BigInt.asIntN(64, BigInt(seed)));
    for (let i = list.length; i > 1; i--) { const j = r.nextIntBound(i), t = list[i - 1]; list[i - 1] = list[j]; list[j] = t; }
    return {stored: list.slice(), order: list.slice().reverse().map((index, k) => ({n: k + 1, index, ...gatewayPos(index)}))};
}
export const EXIT_PORTAL = {x: 0, z: 0};
export {HM};
