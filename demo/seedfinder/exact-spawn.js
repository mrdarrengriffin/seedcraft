// seedfinder/exact-spawn.js — the world spawn block of a seed, for the seed finder's last check (search.js setExactSpawn).
// The same as the /spawn/ tool's (spawn-worker.js, demo/spawn.js findWorldSpawn): the spawn chunk from the climate search,
// then the server's 11 × 11 spiral of decorated chunks (features and structures), the first column a player can stand on.
// Building one seed's decorator costs a second or so, so search.js asks only for seeds that match everything else.
//
//   const exact = createExactSpawn(loader, templates);
//   exact(seed) → {pos: [x, y, z], chunk: [cx, cz], fallback}
import {createChunkGenerator} from '../vanilla/chunkgen.js';
import {createStructureGenerator} from '../vanilla/structures/index.js';
import {createPlacer} from '../vanilla/structures/place.js';
import {createDecorator} from '../vanilla/decorate.js';
import {findSpawnOrigin, spawnChunkOrder, spawnPosInChunk} from '../spawn.js';

export function createExactSpawn(loader, templates) {
    return seed => {
        seed = BigInt(seed);
        const cg = createChunkGenerator(String(seed), loader);
        const sg = createStructureGenerator({seed, loader, generator: cg.gen, biomeSource: cg.biomes, templates});
        // small caches: one decorated chunk (5 × 5 terrain chunks) is usually all it takes
        const deco = createDecorator(cg, loader, {mode: 'shared', cacheChunks: 64, hot: 12, finalsCache: 2});
        deco.setStructures({sg, placer: createPlacer(sg, deco.B)});
        const origin = findSpawnOrigin(cg.gen);
        for (const [dx, dz] of spawnChunkOrder()) {
            const cx = origin.cx + dx, cz = origin.cz + dz;
            const pos = spawnPosInChunk(deco.decorateChunk(cx, cz), deco.B);
            if (pos) return {pos, chunk: [cx, cz], fallback: false};
        }
        // ChunkGenerator.getSpawnHeight (64) at the spawn chunk's middle (findWorldSpawn's fallback)
        return {pos: [(origin.cx << 4) + 8, 64, (origin.cz << 4) + 8], chunk: [origin.cx, origin.cz], fallback: true};
    };
}
