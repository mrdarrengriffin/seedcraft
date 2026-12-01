// browser worker: decorated chunks (features + structures) as exact.js sets them up, in 4x4-region order
import { createChunkGenerator } from '../../../demo/vanilla/chunkgen.js';
import { packLoader } from '../../../demo/exact.js';
import { gunzipSync } from '../../../demo/inflate.js';
import { parseNBT } from '../../../demo/nbt.js';
import { createDecorator } from '../../../demo/vanilla/decorate.js';
import { createStructureGenerator } from '../../../demo/vanilla/structures/index.js';
import { createPlacer } from '../../../demo/vanilla/structures/place.js';
self.onmessage = ({ data: { pack, w, M, seed } }) => {
  try {
    const t0 = performance.now();
    const L = packLoader(pack);
    const cg = createChunkGenerator(seed, L);
    const templates = id => { const [ns, p] = id.split(':'), f = `${ns}/structure/${p}.nbt`; return L.has(f) ? parseNBT(gunzipSync(L.bytes(f))) : null; };
    const sg = createStructureGenerator({ seed: BigInt(seed), loader: L, generator: cg.gen, biomeSource: cg.biomes, templates });
    const deco = createDecorator(cg, L, { cacheChunks: 200, hot: 12, finalsCache: 2 });
    deco.setStructures({ sg, placer: createPlacer(sg, deco.B) });
    const initMs = performance.now() - t0;
    const times = [];
    for (let i = 0; i < M; i++) { const t = performance.now(); deco.decorateChunk(250 + w * 4 + (i & 3), 250 + (i >> 2)); times.push(performance.now() - t); }
    self.postMessage({ initMs, firstMs: times[0], steadyMs: times.slice(4).reduce((a, b) => a + b, 0) / (M - 4), stages: { deco: deco.stats.decorations, decoMs: Math.round(deco.stats.decoMs / deco.stats.decorations) } });
  } catch (e) { self.postMessage({ error: String(e.stack ?? e) }); }
};
