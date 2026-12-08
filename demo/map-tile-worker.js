// map-tile-worker.js — the 2D map's saved tiles, off the page's thread (main.js readSavedTiles / packMapTiles):
//   {type: 'palette', palette}                                   the map's colours (exact.js MAP_PALETTE)
//   {id, type: 'decode', S, dim, water, list: [[key, bytes]]}    deflated saved tiles → [{key, bitmap, ids, heights, hg}] (bytes: null if unreadable)
//   {id, type: 'pack', list: [[key, ids, heights]]}               tiles to keep compressed in memory → [[key, bytes]]
// One message per batch: each tile is inflated, decoded and made into an ImageBitmap here, and handed back transferred.
import {decodeMapTileWith, encodeMapTile} from './map-pixels.js';

let palette = null;
const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
self.onmessage = async ({data: m}) => {
    if (m.type === 'palette') { palette = m.palette; return; }
    if (m.type === 'decode') {
        const out = [], transfer = [];
        await Promise.all(m.list.map(async ([key, bytes]) => {
            try {
                const t = decodeMapTileWith(palette, await pipe(bytes, new DecompressionStream('deflate-raw')), m.S, m.dim, m.water);
                if (!t) { out.push({key, bitmap: null}); return; }
                const bitmap = await createImageBitmap(new ImageData(t.px, m.S, m.S));
                out.push({key, bitmap, ids: t.ids, heights: t.heights, hg: t.hg});
                transfer.push(bitmap, t.ids.buffer, t.heights.buffer);
            } catch { out.push({key, bitmap: null}); }
        }));
        self.postMessage({id: m.id, out}, transfer);
        return;
    }
    if (m.type === 'pack') {
        const out = await Promise.all(m.list.map(async ([key, ids, heights]) => [key, await pipe(encodeMapTile(ids, heights), new CompressionStream('deflate-raw'))]));
        self.postMessage({id: m.id, out}, out.map(([, b]) => b.buffer));
    }
};
