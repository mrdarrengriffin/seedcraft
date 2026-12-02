// schematic-worker.js — meshes a block volume (the Schematic viewer's) a 16 x 16 column at a time, with the Explorer's own
// mesher and light (world.js meshChunk). One of a few module workers; demo/schematic-view.js hands out the jobs.
//   {type: 'setup', payload}                         compileAssets' worker payload (block states, quads)
//   {type: 'volume', blocks, size, map}               the volume (palette indices; a SharedArrayBuffer when the page is
//                                                     cross-origin isolated, else a copy) and palette index -> state id
//   {type: 'mesh', id, cx, cz, lo, hi}                one column, only layers lo..hi → {id, opaque, opaqueCount, water}
import {setAssets, meshChunk, P, PH, LAYER, MINY, SECTIONS, EDGE_GROUP, PLAINS} from './world.js';

let blocks = null, W = 0, H = 0, L = 0, map = null, vol = null, gen = 0;
const biomes = new Uint8Array(400).fill(PLAINS);   // every column plains: its grass and leaf colours

self.onmessage = ({data: m}) => {
    if (m.type === 'setup') { setAssets(m.payload); return; }
    if (m.type === 'volume') { blocks = m.blocks; [W, H, L] = m.size; map = m.map; gen = m.gen; return; }
    if (m.type !== 'mesh') return;
    if (m.gen !== gen || !blocks) { self.postMessage({id: m.id, stale: true}); return; }
    try {
        vol ??= new Uint16Array(LAYER * PH);
        vol.fill(0);
        const {cx, cz} = m, lo = Math.max(0, m.lo), hi = Math.min(H - 1, m.hi), WL = W * L;
        let top = -1;
        // the column and a 1-block border of its neighbours (for culling, light and the joins), y + 1 (layer 0 is below)
        for (let pz = 0; pz < P; pz++) {
            const z = cz * 16 + pz - 1; if (z < 0 || z >= L) continue;
            for (let px = 0; px < P; px++) {
                const x = cx * 16 + px - 1; if (x < 0 || x >= W) continue;
                const src = x + W * z, dst = px + P * pz;
                for (let y = lo; y <= hi; y++) { const s = map[blocks[src + WL * y]]; if (s) { vol[dst + LAYER * (y + 1)] = s; if (y > top) top = y; } }
            }
        }
        if (top < 0) { self.postMessage({id: m.id, empty: true}); return; }
        const r = meshChunk(vol, MINY + top, biomes, cx, cz);
        // groups 0-6 only: the edge faces (7-10) stand in for a neighbour chunk not drawn yet; here every chunk is drawn
        const opaqueCount = r.groups[EDGE_GROUP * SECTIONS];
        self.postMessage({id: m.id, opaque: r.opaque, opaqueCount, water: r.water, quads: r.quads}, [r.opaque.buffer, r.water.buffer]);
    } catch (e) { self.postMessage({id: m.id, error: String(e?.stack ?? e)}); }
};
