import { createChunkGenerator } from '../../../demo/vanilla/chunkgen.js';
import { packLoader } from '../../../demo/exact.js';
self.onmessage = ({ data: { pack, w, M, seed } }) => {
  try {
    const t0 = performance.now();
    const cg = createChunkGenerator(seed, packLoader(pack));
    const initMs = performance.now() - t0;
    const st = { biomes: 0, fill: 0, rules: 0, carvers: 0 };
    const one = (cx, cz, acc) => {
      let a = performance.now();
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) cg.biomes.chunkBiomes(cx + i, cz + j);
      let b = performance.now(); if (acc) st.biomes += b - a;
      const ch = cg.surface.newChunk(cx, cz); a = performance.now(); if (acc) st.fill += a - b;
      cg.surface.buildSurface(ch); b = performance.now(); if (acc) st.rules += b - a;
      cg.carvers.carve(ch); a = performance.now(); if (acc) st.carvers += a - b;
      ch.ctx.close();
    };
    let t = performance.now(); one(w * 100, 0, false); const firstMs = performance.now() - t;
    const warm = Math.min(10, M >> 2);
    for (let i = 1; i < warm; i++) one(w * 100 + i, 0, false);
    t = performance.now(); const n = M - warm;
    for (let i = 0; i < n; i++) one(w * 100 + (i % 8), 5 + (i >> 3), true);
    const steadyMs = (performance.now() - t) / n;
    for (const k in st) st[k] = +(st[k] / n).toFixed(1);
    self.postMessage({ initMs, firstMs, steadyMs, stages: st });
  } catch (e) { self.postMessage({ error: String(e.stack ?? e) }); }
};
