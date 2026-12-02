// seedfinder/spawn.js — the world spawn of a seed, as the game finds it (26.x NoiseSpawnFinder, MinecraftServer.setInitialSpawn).
//
//   findSpawnChunk(dc, settings) → [chunkX, chunkZ]   NoiseBasedChunkGenerator.getOrigin: the climate search for the spawn
//   spawnBlock(chunk)            → [x, z]             where the game puts the spawn in that chunk on dry land: the first column
//                                                     PlayerSpawnFinder.getSpawnPosInChunk tries is the chunk's north-west corner
//
// The climate search is the game's own, read from the data (noise_settings spawn_target: density functions with intervals),
// sampled with the engine's density functions (vanilla/density.js). The last step (MinecraftServer.setInitialSpawn's spiral of
// PlayerSpawnFinder.getSpawnPosInChunk over the finished chunks) is not run: it takes the chunk's first column (x, then z, from
// the north-west corner) with a dry top block — usually the corner, sometimes a few blocks along (seed 8162774324609025:
// -327, -432, not -336, -432); in water it moves on to a neighbouring chunk, up to 5 chunks away. Pages say so.
import { SamplerContext } from '../vanilla/density.js';

const f32 = Math.fround;
const quant = v => Math.trunc(f32(v * 10000));                      // Climate.quantizeCoord (as vanilla/biomes.js)
const qParam = v => Math.trunc(f32(f32(v) * 10000));                 // Climate.Parameter bounds (float * 10000F)

/** The spawn target of noise settings: [{fns: [sampler...], lo: [...], hi: [...]}] (SpawnTargetPoint list). */
export function spawnTargets(dc, settings) {
    const list = settings.spawn_target ?? [];
    const memo = new Map(), sampler = id => { let s = memo.get(id); if (!s) memo.set(id, s = dc.getSampler(id)); return s; };
    return list.map(p => {
        const e = Object.entries(p);
        return { fns: e.map(([id]) => sampler(id)), lo: e.map(([, v]) => qParam(Array.isArray(v) ? v[0] : v)), hi: e.map(([, v]) => qParam(Array.isArray(v) ? v[1] : v)) };
    });
}

/** NoiseSpawnFinder.findSpawnPosition → its chunk ([0, 0] when the settings have no spawn target, ChunkGenerator.getOrigin). */
export function findSpawnChunk(dc, settings) {
    const targets = spawnTargets(dc, settings);
    if (!targets.length) return [0, 0];
    const ctx = new SamplerContext();
    // The same density function is sampled for every target. Functions are read narrowest interval first, and a position is
    // dropped as soon as it can't beat the best so far: its fitness is at least the targets' smallest partial sum * 2048^2
    // plus its distance bias (only a strictly lower fitness replaces the best, as in the game), so the answer is unchanged.
    const fnList = [...new Set(targets.flatMap(t => t.fns))];
    const width = f => targets.reduce((a, t) => { const k = t.fns.indexOf(f); return a + (k < 0 ? 0 : t.hi[k] - t.lo[k]); }, 0);
    fnList.sort((a, b) => width(a) - width(b));
    // per function: for each target, the [lo, hi] it asks of the function (or none)
    const per = fnList.map(f => targets.map(t => { const k = t.fns.indexOf(f); return k < 0 ? null : [t.lo[k], t.hi[k]]; }));
    const part = new Float64Array(targets.length);
    const fitness = (bx, bz, best) => {
        const bias = (Math.imul(bx, bx) + Math.imul(bz, bz)) | 0;      // Mth.square(int) + Mth.square(int)
        if (bias >= best) return Infinity;
        const qx = (bx >> 2) << 2, qz = (bz >> 2) << 2;                // QuartPos.toBlock(QuartPos.fromBlock(x))
        part.fill(0);
        for (let i = 0; i < fnList.length; i++) {
            const v = quant(fnList[i].sampleValue(ctx, qx, 0, qz));
            let low = Infinity;
            for (let t = 0; t < part.length; t++) {
                const iv = per[i][t];
                if (iv) { const d = v > iv[1] ? v - iv[1] : iv[0] > v ? iv[0] - v : 0; part[t] += d * d; }   // Climate.Parameter.distance
                if (part[t] < low) low = part[t];
            }
            if (low * 4194304 + bias >= best) return Infinity;
        }
        let min = Infinity; for (let t = 0; t < part.length; t++) if (part[t] < min) min = part[t];
        return min * 4194304 + bias;                                    // minFitness * 2048^2 + bias (exact below 2^53)
    };
    let bx = 0, bz = 0, best = fitness(0, 0, Infinity);
    const radial = (maxR, inc) => {
        let angle = 0, radius = inc;
        const ox = bx, oz = bz;
        while (radius <= maxR) {
            const x = ox + Math.trunc(Math.sin(angle) * radius), z = oz + Math.trunc(Math.cos(angle) * radius);
            const f = fitness(x, z, best);
            if (f < best) { best = f; bx = x; bz = z; }
            angle = f32(angle + f32(inc / radius));
            if (angle > Math.PI * 2) { angle = 0; radius = f32(radius + inc); }
        }
    };
    radial(2048, 512);
    radial(512, 32);
    return [bx >> 4, bz >> 4];
}

/** The spawn block's x, z in the spawn chunk on dry land (the chunk's north-west corner). */
export const spawnBlock = ([cx, cz]) => [cx << 4, cz << 4];
