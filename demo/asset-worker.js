// asset-worker.js — the block assets compiled off the page's thread (main.js install): a modern client jar's files in, the
// compiler's output (assets.js compileAssets: GPU tables, the workers' payload, stats) back, with progress on the way.
// The same code as on the page; there it competed with the frames and the conductor's job scanning (3.7-4.6 s of a first
// visit's wait for ~1.3 s of work). main.js falls back to the page's thread if this fails.
//   {files: Map, opts: {maxLayers, extraKeys, biomes}, wg: the exact generator's states too} → {progress: [step, fraction]}…, then {compiled} | {error}
import {compileAssets, jarSource} from './assets.js';
import {versionedSource} from './legacy-assets.js';
import {worldgenStateKeys} from './exact.js';

async function decodePng(bytes) {   // as main.js's: straight RGBA, no premultiplication or colour conversion
    const bmp = await createImageBitmap(new Blob([bytes], {type: 'image/png'}), {premultiplyAlpha: 'none', colorSpaceConversion: 'none'});
    const c = new OffscreenCanvas(bmp.width, bmp.height), x = c.getContext('2d', {willReadFrequently: true});
    x.drawImage(bmp, 0, 0);
    return {w: bmp.width, h: bmp.height, data: new Uint8Array(x.getImageData(0, 0, bmp.width, bmp.height).data.buffer)};
}
self.onmessage = async ({data: m}) => {
    try {
        const src = versionedSource(jarSource(m.files, decodePng), m.files, decodePng);
        self.postMessage({progress: ['block states', 0]});
        const compiled = await compileAssets(src, {...m.opts, worldgenKeys: m.wg ? worldgenStateKeys(m.files, src.json) : [], onProgress: (step, f) => self.postMessage({progress: [step, f]})});
        // its buffers moved, not copied (tens of MB: a copy held the page's thread for ~2 s on a phone-class run)
        // (the typed arrays of its tables, a few levels down; long plain arrays — keys, quads — aren't searched)
        const bufs = new Set(), walk = (v, d) => { if (!v || typeof v !== 'object' || d > 3) return; if (ArrayBuffer.isView(v)) { if (v.buffer instanceof ArrayBuffer) bufs.add(v.buffer); return; }
            if (v instanceof ArrayBuffer) { bufs.add(v); return; } if (Array.isArray(v) && v.length > 64) return; for (const k in v) walk(v[k], d + 1); };
        walk(compiled, 0);
        self.postMessage({progress: ['handing the blocks over', 0.99]});   // (the rest is copied: its plain arrays and objects)
        try { self.postMessage({compiled}, [...bufs]); }
        catch (e) { console.warn('asset worker: copying the result', e?.message ?? e); self.postMessage({compiled}); }
    } catch (e) { self.postMessage({error: String(e?.stack ?? e)}); }
};
