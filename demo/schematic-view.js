// schematic-view.js — the Schematic viewer's engine: the game's textures and models (read in the browser from Mojang's jar
// or the visitor's, as the Explorer does: demo/jar.js), compiled for just the block states a file uses (assets.js), meshed in
// a few workers (schematic-worker.js → world.js meshChunk) and drawn by scene.js. The page (src/pages/schematic) is the UI.
//
//   const v = createSchematicView(canvas, {onProgress, onStatus});
//   await v.loadGame({file?});            // the game data: cache, Mojang, or a .jar the visitor picked
//   await v.show(vol);                    // a volume from schematic.js openFiles
//   v.setSlice(mode, y);                  // 'all' | 'below' (layers 0..y) | 'only' (layer y)
//   v.pick(px, py) -> {x, y, z, key} | null;  v.screenshot() -> Promise<Blob>
import {compileAssets, jarSource, canonical, parseKey} from './assets.js';
import {loadGameFiles, cachedVersions, loadCachedFiles} from './jar.js';
import {createScene, pickBlock} from './scene.js';

// the properties that change how a block looks even where its blockstates file doesn't select on them (assets.js uses the same)
const ALWAYS_RENDER_PROPS = ['waterlogged', 'level', 'lit', 'facing', 'rotation', 'type', 'part', 'half', 'attachment'];
// blocks renamed between versions: a file from another version still draws
const RENAMES = {'minecraft:grass': 'minecraft:short_grass', 'minecraft:short_grass': 'minecraft:grass', 'minecraft:chain': 'minecraft:iron_chain', 'minecraft:iron_chain': 'minecraft:chain',
    'minecraft:grass_path': 'minecraft:dirt_path', 'minecraft:sign': 'minecraft:oak_sign', 'minecraft:wall_sign': 'minecraft:oak_wall_sign'};

async function decodePng(bytes) {
    const bmp = await createImageBitmap(new Blob([bytes], {type: 'image/png'}), {premultiplyAlpha: 'none', colorSpaceConversion: 'none'});
    const c = new OffscreenCanvas(bmp.width, bmp.height), x = c.getContext('2d', {willReadFrequently: true});
    x.drawImage(bmp, 0, 0);
    return {w: bmp.width, h: bmp.height, data: new Uint8Array(x.getImageData(0, 0, bmp.width, bmp.height).data.buffer)};
}

export function createSchematicView(canvas, {onProgress = () => {}, onStatus = () => {}, onHover = null} = {}) {
    const scene = createScene(canvas, {onHover});
    if (!scene) return null;
    const maxLayers = scene.gl.getParameter(scene.gl.MAX_ARRAY_TEXTURE_LAYERS);
    let files = null, gameLabel = '', src = null, compiled = null, extraKeys = new Set(), index = null;
    let vol = null, map = null, gen = 0, sliceGen = 0, slice = {lo: 0, hi: 0}, want = {mode: 'all', y: 0}, jobs = [], inflight = new Map(), done = 0, total = 0, nextId = 1;
    const workerCount = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1));
    const workers = Array.from({length: workerCount}, () => {
        const w = new Worker(new URL('./schematic-worker.js', import.meta.url), {type: 'module'});
        w.busy = 0;
        w.onmessage = e => answer(w, e.data);
        w.onerror = e => { console.error('schematic worker', e.message); onStatus({error: 'The 3D view\'s helper stopped working. Reload the page to try again.'}); };
        return w;
    });

    // ---- game data ----
    async function loadGame({file = null, version = 'release'} = {}) {
        let r;
        try { r = await loadGameFiles({file, wantVersion: version, onProgress: m => onStatus({game: m})}); }
        catch (e) {
            if (file) throw e;
            // no Mojang (offline?): any version this browser has kept
            const keys = (await cachedVersions()).filter(k => /^(mojang|file):/.test(String(k)));
            const c = keys.length ? await loadCachedFiles(keys[0]) : null;
            if (!c) throw e;
            r = {files: c.files, version: String(keys[0]).split(':')[1].slice(0, 8), source: 'cache'};
        }
        files = r.files; src = null; compiled = null; index = null;
        gameLabel = `${file ? file.name.replace(/\.jar$/i, '') : r.version}${r.source === 'cache' ? ' (from this browser\'s cache)' : r.source === 'file' ? ' (your jar)' : ' (read from Mojang)'}`;
        onStatus({game: `Textures and models: Minecraft ${gameLabel}`, gameReady: true, version: r.version});
        if (vol) await show(vol, {keepCamera: true});
        return r.version;
    }
    const hasGame = () => !!files;
    const json = path => src.json(path);
    /** A palette key reduced to the properties that change how the block looks; null when the game data has no such block. */
    function renderable(key) {
        let {name, props} = parseKey(key);
        let bs = json(`assets/minecraft/blockstates/${name.slice(10)}.json`);
        if (!bs && RENAMES[name]) { name = RENAMES[name]; bs = json(`assets/minecraft/blockstates/${name.slice(10)}.json`); }
        if (!bs) return /^minecraft:(water|lava)$/.test(name) ? canonical(key) : null;
        const used = new Set(ALWAYS_RENDER_PROPS);
        if (bs.variants) for (const k of Object.keys(bs.variants)) for (const kv of k.split(',')) if (kv) used.add(kv.split('=')[0]);
        const walk = w => { if (!w || typeof w !== 'object') return; if (w.OR) w.OR.forEach(walk); else if (w.AND) w.AND.forEach(walk); else Object.keys(w).forEach(k => used.add(k)); };
        for (const part of bs.multipart ?? []) walk(part.when);
        const out = {};
        for (const k of Object.keys(props).sort()) if (used.has(k)) out[k] = props[k];
        const ks = Object.keys(out);
        return canonical(ks.length ? `${name}[${ks.map(k => k + '=' + out[k]).join(',')}]` : name);
    }

    // ---- showing a volume ----
    async function show(v, {keepCamera = false} = {}) {
        vol = v; gen++;
        const [W, H, L] = v.size;
        scene.clearChunks();
        if (!keepCamera) scene.frame([0, 0, 0], [W, H, L]);
        sliceOf(want.mode, want.y);
        if (!files) return {missing: []};
        src ??= {...jarSource(files, decodePng), structures: null};   // the game's own structure templates aren't needed here
        const reduced = v.palette.map((k, i) => i ? renderable(k) : null), missing = new Set();
        v.palette.forEach((k, i) => { if (i && !reduced[i]) missing.add(parseKey(k).name); });
        const need = reduced.filter(k => k && !index?.has(k));
        if (!compiled || need.length) {
            for (const k of need) extraKeys.add(k);
            onStatus({compiling: true});
            const t0 = performance.now();
            compiled = await compileAssets(src, {maxLayers, extraKeys: [...extraKeys]});
            index = new Map(compiled.payload.keys.map((k, i) => [k, i]));
            await scene.setAssets(compiled.gpu);
            for (const w of workers) w.postMessage({type: 'setup', payload: compiled.payload});
            onStatus({compiling: false, compileMs: Math.round(performance.now() - t0), stats: compiled.stats});
        }
        if (vol !== v) return {missing: [...missing]};   // another file was opened meanwhile
        map = Uint16Array.from(reduced, k => k ? index.get(k) ?? 0 : 0);
        // one copy of the blocks the workers share (cross-origin isolated pages), else a copy each
        let blocks = v.blocks;
        if (globalThis.crossOriginIsolated && typeof SharedArrayBuffer === 'function') {
            const sab = new SharedArrayBuffer(v.blocks.byteLength); blocks = new Uint16Array(sab); blocks.set(v.blocks);
        }
        for (const w of workers) w.postMessage({type: 'volume', blocks, size: v.size, map, gen});
        remesh();
        onStatus({missing: [...missing]});
        return {missing: [...missing]};
    }
    /** The layers shown: 'all', 'below' (0..y) or 'only' (y). Returns whether that changed. */
    function sliceOf(mode, y) {
        want = {mode, y};
        const [W, H, L] = vol.size, c = Math.max(0, Math.min(H - 1, y));
        const s = mode === 'only' ? {lo: c, hi: c} : mode === 'below' ? {lo: 0, hi: c} : {lo: 0, hi: H - 1};
        scene.setBox([0, s.lo, 0], [W, s.hi + 1, L]);
        if (s.lo === slice.lo && s.hi === slice.hi) return false;
        slice = s; return true;
    }
    function remesh() {
        if (!vol || !compiled) return;
        sliceGen++;
        const [W, , L] = vol.size, nx = Math.ceil(W / 16), nz = Math.ceil(L / 16), t = scene.camera.target;
        jobs = [];
        for (let cz = 0; cz < nz; cz++) for (let cx = 0; cx < nx; cx++) jobs.push({cx, cz, d: (cx * 16 + 8 - t[0]) ** 2 + (cz * 16 + 8 - t[2]) ** 2});
        jobs.sort((a, b) => b.d - a.d);   // popped from the end: nearest the middle first
        done = 0; total = jobs.length;
        onProgress(0, total);
        pump();
    }
    function pump() {
        for (const w of workers) while (w.busy < 2 && jobs.length) {
            const j = jobs.pop(), id = nextId++;
            inflight.set(id, {...j, sliceGen, w});
            w.busy++;
            w.postMessage({type: 'mesh', id, cx: j.cx, cz: j.cz, lo: slice.lo, hi: slice.hi, gen});
        }
    }
    function answer(w, m) {
        const j = inflight.get(m.id); inflight.delete(m.id); w.busy--;
        if (j && j.sliceGen === sliceGen && !m.stale) {
            const key = j.cx + ',' + j.cz;
            if (m.error) { console.error('mesh', m.error); onStatus({error: 'Part of this file couldn\'t be drawn.'}); }
            else if (m.empty) scene.dropChunk(key);
            else scene.setChunk(key, j.cx, j.cz, m);
            done++; onProgress(done, total);
        }
        pump();
    }

    return {
        scene, loadGame, show, hasGame,
        get gameLabel() { return gameLabel; },
        /** 'all', 'below' (layers 0..y) or 'only' (layer y). */
        setSlice(mode, y) { want = {mode, y}; if (vol && sliceOf(mode, y)) remesh(); },
        /** The game files read (for the page's examples: the game's own structure templates). */
        get files() { return files; },
        /** The block under a point of the canvas (CSS px), in the visible layers. */
        pick(px, py) {
            if (!vol || px < 0) { scene.setHighlight(null); return null; }
            const {o, d} = scene.ray(px, py), [W, , L] = vol.size, b = vol.blocks;
            const c = pickBlock(o, d, vol.size, (x, y, z) => y >= slice.lo && y <= slice.hi && b[x + W * (z + L * y)] !== 0);
            scene.setHighlight(c);
            if (!c) return null;
            return {x: c[0], y: c[1], z: c[2], key: vol.palette[b[c[0] + W * (c[2] + L * c[1])]]};
        },
        screenshot: () => scene.screenshot(),
        get progress() { return {done, total}; },
    };
}
