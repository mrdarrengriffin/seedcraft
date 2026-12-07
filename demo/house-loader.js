// house-loader.js — the picture on the "Loading 3D…" banner: a small house that turns from a flat drawing into a 3D model as
// the view loads. At 0 it is a front elevation (straight on, front faces only, drawn in the accent colour's lines like a plan);
// the camera then swings round 45° and tips down 30° (the swing leads, the tip follows), so the side and then the roof come
// into view, the ground line opens out into the plot under the house and the plan's lines give way to plain shading.
// The house is a plains village house read at run time from the visitor's own game files: its structure template and, for
// each block, the average colour of its texture. Nothing of it is stored here; without game files (the stand-in world) it is
// the project's own cottage. Driven by the loading fraction (0..1), eased over ~0.17 s so the picture keeps up with the
// number; with reduced motion: no easing, a redraw only when the fraction changes.
import {gunzip, parseNBT, compactTemplate} from './nbt.js';

const TEMPLATE = 'data/minecraft/structure/village/plains/houses/plains_small_house_4.nbt';
const TEX = 'assets/minecraft/textures/block/';
const YAW = Math.PI / 4, PITCH = Math.PI / 6;   // the end view: 45° round, 30° down (2:1 pixel-art isometric)
const TAU = 0.17;                               // easing time constant (s)
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const smooth = (a, b, t) => { t = Math.max(0, Math.min(1, (t - a) / (b - a))); return t * t * (3 - 2 * t); };

// ---- the model: cells {x, y, z, top, side (rgb), alpha, small} ---------------------------------------------------------------

/** The project's own cottage (the stand-in world's house): [x, y, z, material], front (door) towards +z. */
function cottage() {
    const C = {grass: ['#6aa84f', '#7b5a3c'], stone: '#9a9fa6', plank: '#c49a5c', log: '#7a5a36', glass: '#bfe6f2', roof: '#b2523f', door: '#8a5a2b'};
    const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
    const at = new Map(), put = (x, y, z, m) => at.set(x + ',' + y + ',' + z, [x, y, z, m]);
    for (let z = 0; z < 9; z++) for (let x = 0; x < 9; x++) put(x, 0, z, 'grass');
    for (let y = 1; y <= 4; y++) for (let z = 1; z <= 7; z++) for (let x = 1; x <= 7; x++) {
        if (x > 1 && x < 7 && z > 1 && z < 7) continue;   // hollow
        const corner = (x === 1 || x === 7) && (z === 1 || z === 7);
        let m = y === 1 ? 'stone' : y === 4 || corner ? 'log' : 'plank';
        if (z === 7 && x === 4 && y <= 2) m = 'door';
        if (y === 2 && ((z === 7 && (x === 2 || x === 6)) || (x === 7 && (z === 3 || z === 5)))) m = 'glass';
        put(x, y, z, m);
    }
    for (let s = 0; s <= 3; s++) for (let z = s; z <= 8 - s; z++) for (let x = s; x <= 8 - s; x++) put(x, 5 + s, z, 'roof');
    for (let y = 5; y <= 9; y++) put(6, y, 2, 'stone');   // chimney
    return [...at.values()].map(([x, y, z, m]) => {
        const c = C[m], side = rgb(Array.isArray(c) ? c[1] : c), top = rgb(Array.isArray(c) ? c[0] : c);
        return {x, y, z, top, side, alpha: m === 'glass' ? 0.55 : 1, small: false};
    });
}

/** Average colour of a texture's pixels, weighted by alpha (so mostly-clear glass reads as its frame); null if missing. */
async function texColour(files, name, cache) {
    if (cache.has(name)) return cache.get(name);
    const p = (async () => {
        const bytes = files.get(TEX + name + '.png'); if (!bytes) return null;
        const bmp = await createImageBitmap(new Blob([bytes], {type: 'image/png'}), {premultiplyAlpha: 'none', colorSpaceConversion: 'none'});
        const w = bmp.width, h = Math.min(bmp.height, w);   // animated strips: the first frame
        const c = new OffscreenCanvas(w, h), x = c.getContext('2d', {willReadFrequently: true});
        x.drawImage(bmp, 0, 0); bmp.close?.();
        const d = x.getImageData(0, 0, w, h).data; let r = 0, g = 0, b = 0, a = 0;
        for (let i = 0; i < d.length; i += 4) { const k = d[i + 3]; r += d[i] * k; g += d[i + 1] * k; b += d[i + 2] * k; a += k; }
        return a ? [r / a, g / a, b / a] : null;
    })().catch(() => null);
    cache.set(name, p);
    return p;
}

// a block name → texture names to try, side then top (generic rules, no per-structure data)
const GREY = [128, 131, 135];
const TINTED = /^(grass_block|short_grass|tall_grass|fern|large_fern|vine)$|leaves$/;
const SMALL = /torch$|lantern$|_button$|^lever$|sapling$|^(poppy|dandelion|cornflower|allium|azure_bluet|oxeye_daisy|lily_of_the_valley)$|_tulip$|orchid$|^(wheat|carrots|potatoes|beetroots|short_grass|fern)$/;
const CLEAR = /glass$|^ice$|^water$/;
function texNames(name, props) {
    let b = name.replace(/_wall_torch$/, '_torch').replace(/^wall_torch$/, 'torch').replace(/_pane$/, '');
    if (/_bed$/.test(b)) b = b.replace(/_bed$/, '_wool');
    else if (/_carpet$/.test(b)) b = b.replace(/_carpet$/, '_wool');
    if (/_door$/.test(b)) { const half = props.half === 'upper' ? 'top' : 'bottom'; return {side: [`${b}_${half}`, `${b}_bottom`], top: [`${b}_${half}`, `${b}_bottom`]}; }
    let bases = [b];
    const m = /^(.+?)_(stairs|slab|fence|fence_gate|pressure_plate|button|sign|wall_sign|hanging_sign)$/.exec(b);
    if (m) bases = [m[1] + '_planks', m[1], m[1] + 's'];   // oak_stairs → oak_planks, cobblestone_slab → cobblestone, stone_brick_stairs → stone_bricks
    return {side: bases.flatMap(x => [x + '_side', x]), top: bases.flatMap(x => [x + '_top', x])};
}
const first = async (files, names, cache) => { for (const n of names) { const c = await texColour(files, n, cache); if (c) return c; } return null; };

/** A plains house from the visitor's game files: its template turned so the door faces the viewer (+z). */
async function houseFrom(files, name) {
    const bytes = files?.get(name); if (!bytes) return null;
    const t = compactTemplate(parseNBT(await gunzip(bytes)));
    const cache = new Map(), blocks = [];
    let door = null, entry = null;
    for (let i = 0; i < t.state.length; i++) {
        const key = t.palette[t.state[i]], name = key.replace(/^minecraft:/, '').replace(/\[.*$/, '');
        const x = t.pos[i * 3], y = t.pos[i * 3 + 1], z = t.pos[i * 3 + 2];
        if (name === 'jigsaw' && /orientation=(north|south|east|west)_up/.test(key)) entry ??= [x, z];   // the side the street joins
        if (/^(air|cave_air|void_air|jigsaw|structure_void)$/.test(name)) continue;
        const props = Object.fromEntries((/\[(.*)\]/.exec(key)?.[1] ?? '').split(',').filter(Boolean).map(s => s.split('=')));
        if (/_door$/.test(name)) door ??= [x, z];
        blocks.push({x, y, z, name, props});
    }
    // the front: the side of the box the door (or the street's jigsaw) is nearest; rotate so it faces +z
    const [W, , L] = t.size, [fx, fz] = door ?? entry ?? [W >> 1, L - 1];
    const side = [[fx, 'west'], [W - 1 - fx, 'east'], [fz, 'north'], [L - 1 - fz, 'south']].sort((a, b) => a[0] - b[0])[0][1];
    const turn = {south: (x, z) => [x, z], west: (x, z) => [z, W - 1 - x], north: (x, z) => [W - 1 - x, L - 1 - z], east: (x, z) => [L - 1 - z, x]}[side];
    return Promise.all(blocks.map(async ({x, y, z, name, props}) => {
        const n = texNames(name, props), sideC = await first(files, n.side, cache), topC = await first(files, n.top, cache) ?? sideC;
        let s = sideC ?? GREY, tp = topC ?? GREY;
        if (TINTED.test(name)) {   // greyscale in the game files, coloured by the biome: a generic plains green
            const g = [0.56, 0.74, 0.36];
            tp = tp.map((v, i) => v * g[i] * 1.3);
            if (name !== 'grass_block') s = s.map((v, i) => v * g[i] * 1.3);
        }
        const [rx, rz] = turn(x, z);
        return {x: rx, y, z: rz, top: tp, side: s, alpha: CLEAR.test(name.replace(/_pane$/, '')) ? 0.45 : 1, small: SMALL.test(name)};
    }));
}

let files = null, template = TEMPLATE, model = null;
/** Game files for the house (ui.js, 'app-gamedata'); null: the stand-in world's cottage. Read the first time it's drawn.
 *  (name: another template's path, for trying other houses.) */
export function setHouseFiles(f, name = TEMPLATE) { files = f ?? null; template = name; model = null; }
function getModel() {
    if (!model) {
        model = houseFrom(files, template).catch(err => { console.warn('loading house', err); return null; }).then(cells => prepare(cells?.length ? cells : cottage()));
    }
    return model;
}

/** Cells sorted back to front (x + y + z: with the camera at +x +y +z, nothing can hide a cell drawn after it), the solid
 *  cells for face culling, and the bounds. */
function prepare(cells) {
    let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9;
    for (const c of cells) { x0 = Math.min(x0, c.x); y0 = Math.min(y0, c.y); z0 = Math.min(z0, c.z); x1 = Math.max(x1, c.x + 1); y1 = Math.max(y1, c.y + 1); z1 = Math.max(z1, c.z + 1); }
    const solid = new Set(cells.filter(c => c.alpha === 1 && !c.small).map(c => c.x + ',' + c.y + ',' + c.z));
    const sorted = cells.slice().sort((a, b) => (a.x + a.y + a.z) - (b.x + b.y + b.z));
    for (const c of sorted) {
        c.faces = (solid.has(c.x + ',' + (c.y + 1) + ',' + c.z) ? 0 : 1) | (solid.has(c.x + ',' + c.y + ',' + (c.z + 1)) ? 0 : 2) | (solid.has((c.x + 1) + ',' + c.y + ',' + c.z) ? 0 : 4);
        if (c.small) c.box = [0.38, 0.62, 0.38, 0.62, 0, 0.6];   // torches and plants: a thin post in the middle of the cell
    }
    return {cells: sorted, box: [x0 - 0.5, y0, z0 - 0.5, x1 + 0.5, y1, z1 + 0.5]};
}

// ---- drawing -----------------------------------------------------------------------------------------------------------------

/** The camera at loading fraction p: the swing leads, the tip follows. */
function view(p) {
    const yaw = YAW * smooth(0, 0.8, p), pitch = PITCH * smooth(0.2, 1, p);
    return {yaw, pitch, depth: smooth(0, 0.6, p)};   // depth: plan lines → shading
}
/** Orthographic projection: right r = (cos yaw, 0, -sin yaw), up u = (-sin yaw sin pitch, cos pitch, -cos yaw sin pitch). */
function projector(v, s, [cx, cy, cz], ox, oy) {
    const cw = Math.cos(v.yaw), sw = Math.sin(v.yaw), cp = Math.cos(v.pitch), sp = Math.sin(v.pitch);
    return (x, y, z) => { x -= cx; y -= cy; z -= cz; return [ox + s * (x * cw - z * sw), oy - s * (-x * sw * sp + y * cp - z * cw * sp)]; };
}

export function houseLoader(canvas) {
    const ctx = canvas.getContext('2d');
    const CSS = 120, FIT = 108;   // canvas size and the box the house must stay in (CSS px)
    let target = 0, shown = 0, raf = 0, last = 0, dpr = 0, focus = '#a5e07c', running = false, m = null, scale = 0;
    getModel().then(x => { m = x; scale = 0; if (running && !raf) raf = requestAnimationFrame(frame); });

    // one scale for the whole turn, the largest that keeps every step of it inside FIT
    function fitScale() {
        const [x0, y0, z0, x1, y1, z1] = m.box, c = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
        let s = 1e9;
        for (let p = 0; p <= 1.001; p += 0.05) {
            const P = projector(view(p), 1, c, 0, 0), xs = [], ys = [];
            for (const x of [x0, x1]) for (const y of [y0, y1]) for (const z of [z0, z1]) { const q = P(x, y, z); xs.push(q[0]); ys.push(q[1]); }
            s = Math.min(s, FIT / (Math.max(...xs) - Math.min(...xs)), FIT / (Math.max(...ys) - Math.min(...ys)));
        }
        return s;
    }
    const shade = (c, f, a = 1) => `rgba(${Math.min(255, c[0] * f) | 0},${Math.min(255, c[1] * f) | 0},${Math.min(255, c[2] * f) | 0},${a})`;
    const path = pts => { ctx.beginPath(); ctx.moveTo(...pts[0]); for (let i = 1; i < pts.length; i++) ctx.lineTo(...pts[i]); ctx.closePath(); };

    function draw(p) {
        const d = Math.max(1, Math.round(devicePixelRatio || 1));
        if (d !== dpr) { dpr = d; canvas.width = canvas.height = CSS * d; focus = getComputedStyle(canvas).getPropertyValue('--focus').trim() || focus; }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, CSS, CSS);
        if (!m) return;
        if (!scale) scale = fitScale();
        const v = view(p), [x0, y0, z0, x1, y1, z1] = m.box, c = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
        // centred on this step's own bounds, so the house turns in the middle of the canvas
        const P0 = projector(v, scale, c, 0, 0), xs = [], ys = [];
        for (const x of [x0, x1]) for (const y of [y0, y1]) for (const z of [z0, z1]) { const q = P0(x, y, z); xs.push(q[0]); ys.push(q[1]); }
        const P = projector(v, scale, c, CSS / 2 - (Math.max(...xs) + Math.min(...xs)) / 2, CSS / 2 - (Math.max(...ys) + Math.min(...ys)) / 2);
        const sideOn = Math.sin(v.yaw) > 0.01, topOn = Math.sin(v.pitch) > 0.01, k = v.depth;
        // light: flat colour in the drawing; in 3D the top brightest, the front a little darker, the side darker still
        const fTop = 1.06, fFront = 1 - 0.14 * k, fSide = 1 - 0.36 * k;
        const lineA = 0.5 * (1 - k), darkA = 0.22 * k;

        // the ground: a line under the elevation that opens into the plot
        ctx.lineWidth = 1;
        path([P(x0, y0, z0), P(x1, y0, z0), P(x1, y0, z1), P(x0, y0, z1)]);
        ctx.globalAlpha = 0.16 * k; ctx.fillStyle = focus; ctx.fill();
        ctx.globalAlpha = 0.7; ctx.strokeStyle = focus; ctx.stroke();

        ctx.lineWidth = 0.75; ctx.lineJoin = 'round';
        const face = (pts, fill) => {
            path(pts); ctx.globalAlpha = 1; ctx.fillStyle = fill; ctx.fill();
            if (lineA > 0.01) { ctx.globalAlpha = lineA; ctx.strokeStyle = focus; ctx.stroke(); }
            if (darkA > 0.01) { ctx.globalAlpha = darkA; ctx.strokeStyle = '#000'; ctx.stroke(); }
        };
        for (const b of m.cells) {
            const [ax, bx, az, bz, ay, by] = b.box ?? [0, 1, 0, 1, 0, 1];
            const X0 = b.x + ax, X1 = b.x + bx, Y0 = b.y + ay, Y1 = b.y + by, Z0 = b.z + az, Z1 = b.z + bz, a = b.alpha;
            if (topOn && (b.faces & 1 || b.small)) face([P(X0, Y1, Z0), P(X1, Y1, Z0), P(X1, Y1, Z1), P(X0, Y1, Z1)], shade(b.top, fTop, a));
            if (b.faces & 2 || b.small) face([P(X0, Y1, Z1), P(X1, Y1, Z1), P(X1, Y0, Z1), P(X0, Y0, Z1)], shade(b.side, fFront, a));
            if (sideOn && (b.faces & 4 || b.small)) face([P(X1, Y1, Z0), P(X1, Y1, Z1), P(X1, Y0, Z1), P(X1, Y0, Z0)], shade(b.side, fSide, a));
        }
        ctx.globalAlpha = 1;
    }

    function frame(now) {
        raf = 0;
        if (!running) return;
        const dt = last ? Math.min(0.1, (now - last) / 1000) : 0; last = now;
        shown = reduced() ? target : shown + (target - shown) * (1 - Math.exp(-dt / TAU));
        if (Math.abs(target - shown) < 0.002) shown = target;
        draw(shown);
        if (shown !== target) raf = requestAnimationFrame(frame); else last = 0;   // still once caught up
    }
    return {
        /** the loading fraction, 0..1 (a new load starting over: lower than before) */
        set(p) {
            p = Math.max(0, Math.min(1, p));
            if (p < target - 0.2 || !running) shown = p;   // a new load, or shown again: start where loading is
            if (p === target && running) return;
            target = p;
            if (!running) { running = true; last = 0; }
            if (!raf) raf = requestAnimationFrame(frame);
        },
        stop() { running = false; last = 0; if (raf) cancelAnimationFrame(raf); raf = 0; },
    };
}
