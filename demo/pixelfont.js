// pixelfont.js — turn a bitmap font into a real web font (a TrueType file built in memory), so every label, button and
// tooltip can use ordinary HTML text in a pixel font: selectable, accessible, wrapping, at any integer GUI scale.
//
// Two sources:
//  - this project's own small pixel font (FALLBACK_GLYPHS below, drawn for this project), used until game data is loaded;
//  - the game's bitmap font, read at runtime from the visitor's game files (assets/minecraft/font/*.json +
//    textures/font/*.png). Those files are never shipped with this project.
//
// Units: one font pixel = 128 font units and the em is 8 font pixels, so `font-size: 8 * scale px` draws one font pixel as
// `scale` CSS pixels. Ascent 7 px, descent 1 px (the game's default font metrics).

const PX = 128, EM = 8 * PX, ASC = 7, DESC = 1;

// ---- this project's own fallback glyphs ------------------------------------------------------------------------------
// Rows from the top of the 8-row cell (rows 0-6 above the baseline, row 7 below); '#' = ink. Widths vary per glyph.
const G = {
    '!': '# # # # # . #', '"': '#.# #.# ... ... ... ... ...', '#': '.#.#. .#.#. ##### .#.#. ##### .#.#. .#.#.',
    '$': '..#.. .#### #.... .###. ....# ####. ..#..', '%': '#...# #..#. ...#. ..#.. .#... .#..# #...#',
    '&': '..#.. .#.#. ..#.. .#.## #..#. #..#. .##.#', "'": '# # . . . . .', '(': '..# .#. #.. #.. #.. .#. ..#',
    ')': '#.. .#. ..# ..# ..# .#. #..', '*': '... #.# .#. #.# ... ... ...', '+': '..... ..#.. ..#.. ##### ..#.. ..#.. .....',
    ',': '. . . . . . # #', '-': '..... ..... ..... ##### ..... ..... .....', '.': '. . . . . . #',
    '/': '....# ...#. ...#. ..#.. .#... .#... #....', ':': '. # . . . # .', ';': '. # . . . # #',
    '<': '...# ..#. .#.. #... .#.. ..#. ...#', '=': '..... ..... ##### ..... ##### ..... .....',
    '>': '#... .#.. ..#. ...# ..#. .#.. #...', '?': '.###. #...# ....# ...#. ..#.. ..... ..#..',
    '@': '.###. #...# #.### #.#.# #.### #.... .####', '[': '### #.. #.. #.. #.. #.. ###',
    '\\': '#.... .#... .#... ..#.. ...#. ...#. ....#', ']': '### ..# ..# ..# ..# ..# ###', '^': '..#.. .#.#. #...# ..... ..... ..... .....',
    '_': '..... ..... ..... ..... ..... ..... ..... #####', '`': '#. .# .. .. .. .. ..', '{': '..# .#. .#. #.. .#. .#. ..#',
    '|': '# # # # # # # #', '}': '#.. .#. .#. ..# .#. .#. #..', '~': '...... .##..# #..##. ...... ...... ...... ......',
    '0': '.###. #...# #..## #.#.# ##..# #...# .###.', '1': '..#.. .##.. ..#.. ..#.. ..#.. ..#.. #####',
    '2': '.###. #...# ....# ..##. .#... #...# #####', '3': '.###. #...# ....# ..##. ....# #...# .###.',
    '4': '...#. ..##. .#.#. #..#. ##### ...#. ...#.', '5': '##### #.... ####. ....# ....# #...# .###.',
    '6': '..##. .#... #.... ####. #...# #...# .###.', '7': '##### #...# ....# ...#. ..#.. ..#.. ..#..',
    '8': '.###. #...# #...# .###. #...# #...# .###.', '9': '.###. #...# #...# .#### ....# ...#. .##..',
    A: '.###. #...# #...# ##### #...# #...# #...#', B: '####. #...# ####. #...# #...# #...# ####.', C: '.###. #...# #.... #.... #.... #...# .###.',
    D: '####. #...# #...# #...# #...# #...# ####.', E: '##### #.... ###.. #.... #.... #.... #####', F: '##### #.... ###.. #.... #.... #.... #....',
    G: '.#### #.... #..## #...# #...# #...# .###.', H: '#...# #...# ##### #...# #...# #...# #...#', I: '### .#. .#. .#. .#. .#. ###',
    J: '....# ....# ....# ....# ....# #...# .###.', K: '#...# #..#. ###.. #..#. #...# #...# #...#', L: '#.... #.... #.... #.... #.... #.... #####',
    M: '#...# ##.## #.#.# #...# #...# #...# #...#', N: '#...# ##..# #.#.# #..## #...# #...# #...#', O: '.###. #...# #...# #...# #...# #...# .###.',
    P: '####. #...# ####. #.... #.... #.... #....', Q: '.###. #...# #...# #...# #...# #..#. .##.#', R: '####. #...# ####. #...# #...# #...# #...#',
    S: '.#### #.... .###. ....# ....# #...# .###.', T: '##### ..#.. ..#.. ..#.. ..#.. ..#.. ..#..', U: '#...# #...# #...# #...# #...# #...# .###.',
    V: '#...# #...# #...# #...# .#.#. .#.#. ..#..', W: '#...# #...# #...# #...# #.#.# ##.## #...#', X: '#...# .#.#. ..#.. .#.#. #...# #...# #...#',
    Y: '#...# .#.#. ..#.. ..#.. ..#.. ..#.. ..#..', Z: '##### ....# ...#. ..#.. .#... #.... #####',
    a: '..... ..... .###. ....# .#### #...# .####', b: '#.... #.... #.##. ##..# #...# #...# ####.', c: '..... ..... .###. #...# #.... #...# .###.',
    d: '....# ....# .##.# #..## #...# #...# .####', e: '..... ..... .###. #...# ##### #.... .####', f: '..## .#.. #### .#.. .#.. .#.. .#..',
    g: '..... ..... .#### #...# #...# .#### ....# ####.', h: '#.... #.... #.##. ##..# #...# #...# #...#', i: '# . # # # # #',
    j: '....# ..... ....# ....# ....# ....# #...# .###.', k: '#... #... #..# #.#. ##.. #.#. #..#', l: '#. #. #. #. #. #. .#',
    m: '..... ..... ##.#. #.#.# #.#.# #...# #...#', n: '..... ..... ####. #...# #...# #...# #...#', o: '..... ..... .###. #...# #...# #...# .###.',
    p: '..... ..... #.##. ##..# #...# ####. #.... #....', q: '..... ..... .##.# #..## #...# .#### ....# ....#', r: '..... ..... #.##. ##..# #.... #.... #....',
    s: '..... ..... .#### #.... .###. ....# ####.', t: '.#.. .#.. #### .#.. .#.. .#.. ..##', u: '..... ..... #...# #...# #...# #...# .####',
    v: '..... ..... #...# #...# #...# .#.#. ..#..', w: '..... ..... #...# #...# #.#.# #.#.# .#.#.', x: '..... ..... #...# .#.#. ..#.. .#.#. #...#',
    y: '..... ..... #...# #...# #...# .#### ....# ####.', z: '..... ..... ##### ...#. ..#.. .#... #####',
    '°': '.#. #.# .#. ... ... ... ...', '·': '. . . # . . .', '×': '..... #...# .#.#. ..#.. .#.#. #...# .....',
    '–': '.... .... .... #### .... .... ....', '—': '...... ...... ...... ###### ...... ...... ......',
    '‘': '.# #. #. .. .. .. ..', '’': '.# .# #. .. .. .. ..', '“': '.#.# #.#. #.#. .... .... .... ....', '”': '.#.# .#.# #.#. .... .... .... ....',
    '…': '..... ..... ..... ..... ..... ..... #.#.#', '→': '..... ..#.. ...#. ##### ...#. ..#.. .....', '←': '..... ..#.. .#... ##### .#... ..#.. .....',
    '↑': '..#.. .###. #.#.# ..#.. ..#.. ..#.. ..#..', '↓': '..#.. ..#.. ..#.. ..#.. #.#.# .###. ..#..', '≈': '..... .#... #.#.# ...#. .#... #.#.# ...#.',
    '≤': '...# ..#. .#.. ..#. ...# .... ####', '≥': '#... .#.. ..#. .#.. #... .... ####', 'é': '...#. ..#.. .###. #...# ##### #.... .####',
};
/** The fallback font as glyph bitmaps: Map(codepoint -> {w, rows: [bool[]], scale: 1, asc: 7}). */
export function fallbackGlyphs() {
    const out = new Map();
    for (const [ch, src] of Object.entries(G)) {
        const rows = src.split(' ').map(r => [...r].map(c => c === '#'));
        out.set(ch.codePointAt(0), {w: rows[0].length, rows, unit: PX, asc: ASC, adv: rows[0].length + 1});
    }
    return out;
}

// ---- the game's bitmap font (from the visitor's files) -------------------------------------------------------------------
/** Read the default font's bitmap providers from the game files. decode(bytes) -> {w, h, data: RGBA}. Null if absent. */
export async function gameGlyphs(files, decode) {
    const json = n => { const b = files?.get(n); try { return b ? JSON.parse(new TextDecoder().decode(b)) : null; } catch { return null; } };
    const providers = [];
    const walk = (id, depth = 0) => {
        const f = json(`assets/minecraft/font/${id.replace('minecraft:', '')}.json`);
        for (const p of f?.providers ?? []) {
            if (p.type === 'reference' && depth < 4 && !(p.filter && p.filter.uniform === true)) walk(p.id, depth + 1);
            else if (p.type === 'bitmap') providers.push(p);
        }
    };
    walk('default');
    const out = new Map();
    for (const p of providers) {
        const path = 'assets/minecraft/textures/' + String(p.file).replace('minecraft:', '');
        const bytes = files.get(path); if (!bytes || !Array.isArray(p.chars)) continue;
        let img; try { img = await decode(bytes); } catch { continue; }
        const rowsN = p.chars.length, colsN = Math.max(...p.chars.map(r => [...r].length));
        const cw = Math.floor(img.w / colsN), ch = Math.floor(img.h / rowsN), height = p.height ?? 8, scale = height / ch;
        p.chars.forEach((line, r) => [...line].forEach((c, k) => {
            const cp = c.codePointAt(0);
            if (!cp || out.has(cp)) return;
            const rows = [];
            let w = 0;
            for (let y = 0; y < ch; y++) {
                const row = [];
                for (let x = 0; x < cw; x++) { const on = img.data[((r * ch + y) * img.w + k * cw + x) * 4 + 3] > 0; row.push(on); if (on) w = Math.max(w, x + 1); }
                rows.push(row);
            }
            out.set(cp, {w, rows: rows.map(rw => rw.slice(0, Math.max(w, 1))), unit: PX * scale, asc: p.ascent ?? ASC, adv: Math.floor(0.5 + w * scale) + 1});
        }));
    }
    return out.size > 60 ? out : null;
}

// ---- TrueType writer ---------------------------------------------------------------------------------------------------
class Buf {
    constructor() { this.b = []; }
    u8(v) { this.b.push(v & 255); return this; }
    u16(v) { return this.u8(v >> 8).u8(v); }
    i16(v) { return this.u16(v < 0 ? v + 65536 : v); }
    u32(v) { return this.u16(Math.floor(v / 65536) & 0xffff).u16(v & 0xffff); }
    tag(s) { for (const c of s) this.u8(c.charCodeAt(0)); return this; }
    bytes(a) { for (const x of a) this.u8(x); return this; }
    pad4() { while (this.b.length % 4) this.u8(0); return this; }
    get length() { return this.b.length; }
}
const checksum = b => { let s = 0; for (let i = 0; i < b.length; i += 4) s = (s + ((b[i] << 24) | ((b[i + 1] ?? 0) << 16) | ((b[i + 2] ?? 0) << 8) | (b[i + 3] ?? 0)) >>> 0) >>> 0; return s; };

/** Rectangles covering a glyph's ink: horizontal runs per row, merged downwards when the run below is identical. */
function rects(rows) {
    const runs = [];
    rows.forEach((row, y) => { for (let x = 0; x < row.length;) { if (!row[x]) { x++; continue; } let e = x; while (e < row.length && row[e]) e++; runs.push({x0: x, x1: e, y0: y, y1: y + 1}); x = e; } });
    const out = [];
    for (const r of runs) { const up = out.find(o => o.x0 === r.x0 && o.x1 === r.x1 && o.y1 === r.y0); if (up) up.y1 = r.y1; else out.push(r); }
    return out;
}

/** Build a TrueType font from glyph bitmaps. glyphs: Map(codepoint -> {rows, unit, asc, adv}). Resolves to an ArrayBuffer.
 *  (A few thousand glyphs take 100+ ms: it lets the page draw a frame every ~30 ms of it.) */
export async function buildFont(glyphs, family) {
    let tick = performance.now();
    const breathe = async () => { if (performance.now() - tick > 30) { await new Promise(r => setTimeout(r, 0)); tick = performance.now(); } };
    const cps = [...glyphs.keys()].filter(cp => cp > 32 && cp < 0xffff).sort((a, b) => a - b);
    const list = [{adv: 0, rects: [], unit: PX, asc: ASC}, {adv: 4, rects: [], unit: PX, asc: ASC}];   // .notdef, space (4 px, as the game's space provider)
    const cmap = [[32, 1]];
    for (const cp of cps) { await breathe(); const g = glyphs.get(cp); cmap.push([cp, list.length]); list.push({adv: g.adv, rects: rects(g.rows), unit: g.unit, asc: g.asc}); }
    // glyf + loca + hmtx
    const glyf = new Buf(), loca = [], hmtx = new Buf();
    let maxPts = 0, maxCont = 0, xMin = 0, yMin = 0, xMax = 0, yMax = 0, advMax = 0;
    for (const g of list) {
        await breathe();
        loca.push(glyf.length);
        const adv = Math.round(g.adv * PX); advMax = Math.max(advMax, adv);
        if (!g.rects.length) { hmtx.u16(adv).i16(0); continue; }
        const pts = g.rects.map(r => {
            const x0 = Math.round(r.x0 * g.unit), x1 = Math.round(r.x1 * g.unit), ya = Math.round(g.asc * PX - r.y0 * g.unit), yb = Math.round(g.asc * PX - r.y1 * g.unit);
            return [[x0, yb], [x0, ya], [x1, ya], [x1, yb]];   // clockwise (y up): the outer contour direction TrueType expects
        });
        const flat = pts.flat(), gx0 = Math.min(...flat.map(p => p[0])), gx1 = Math.max(...flat.map(p => p[0])), gy0 = Math.min(...flat.map(p => p[1])), gy1 = Math.max(...flat.map(p => p[1]));
        xMin = Math.min(xMin, gx0); yMin = Math.min(yMin, gy0); xMax = Math.max(xMax, gx1); yMax = Math.max(yMax, gy1);
        maxPts = Math.max(maxPts, flat.length); maxCont = Math.max(maxCont, pts.length);
        glyf.i16(pts.length).i16(gx0).i16(gy0).i16(gx1).i16(gy1);
        pts.forEach((_, i) => glyf.u16(i * 4 + 3));
        glyf.u16(0);                                   // no instructions
        for (let i = 0; i < flat.length; i++) glyf.u8(1);   // on-curve, 16-bit deltas
        let px = 0; for (const [x] of flat) { glyf.i16(x - px); px = x; }
        let py = 0; for (const [, y] of flat) { glyf.i16(y - py); py = y; }
        glyf.pad4();
        hmtx.u16(adv).i16(gx0);
    }
    loca.push(glyf.length);
    const n = list.length;
    const head = new Buf().u32(0x10000).u32(0x10000).u32(0).u32(0x5F0F3CF5).u16(0x000B).u16(EM).u32(0).u32(0).u32(0).u32(0)
        .i16(xMin).i16(yMin).i16(xMax).i16(yMax).u16(0).u16(8).i16(2).i16(1).i16(0);
    const hhea = new Buf().u32(0x10000).i16(ASC * PX).i16(-DESC * PX).i16(0).u16(advMax).i16(0).i16(0).i16(xMax).i16(1).i16(0).i16(0)
        .i16(0).i16(0).i16(0).i16(0).i16(0).u16(n);
    const maxp = new Buf().u32(0x10000).u16(n).u16(maxPts).u16(maxCont).u16(0).u16(0).u16(2).u16(0).u16(0).u16(0).u16(0).u16(0).u16(0).u16(0).u16(0);
    const os2 = new Buf().u16(4).i16(Math.round(5 * PX)).u16(400).u16(5).u16(0)
        .i16(EM / 2).i16(EM / 2).i16(0).i16(PX).i16(EM / 2).i16(EM / 2).i16(0).i16(3 * PX).i16(PX).i16(3 * PX)
        .i16(0).bytes([2, 0, 5, 0, 0, 0, 0, 0, 0, 0]).u32(1).u32(0).u32(0).u32(0).tag('PXFT').u16(0x40)
        .u16(32).u16(Math.min(0xffff, cps[cps.length - 1] ?? 126)).i16(ASC * PX).i16(-DESC * PX).i16(PX).u16(ASC * PX).u16(DESC * PX)
        .u32(1).u32(0).i16(5 * PX).i16(7 * PX).u16(0).u16(32).u16(1);
    // cmap: format 4, one segment per code point (simple and valid)
    const segs = cmap.map(([c, g]) => [c, c, (g - c + 65536) % 65536]).concat([[0xffff, 0xffff, 1]]), sc = segs.length;
    const sr = 2 * 2 ** Math.floor(Math.log2(sc)), es = Math.floor(Math.log2(sc));
    const sub = new Buf().u16(4).u16(16 + 8 * sc).u16(0).u16(sc * 2).u16(sr).u16(es).u16(sc * 2 - sr);
    segs.forEach(s => sub.u16(s[1])); sub.u16(0); segs.forEach(s => sub.u16(s[0])); segs.forEach(s => sub.u16(s[2])); segs.forEach(() => sub.u16(0));
    const cmapT = new Buf().u16(0).u16(1).u16(3).u16(1).u32(12).bytes(sub.b);
    const locaT = new Buf(); loca.forEach(o => locaT.u32(o));
    const names = [[1, family], [2, 'Regular'], [4, family], [6, family.replace(/[^A-Za-z0-9]/g, '')]];
    const name = new Buf().u16(0).u16(names.length).u16(6 + names.length * 12);
    let off = 0; const strs = names.map(([, s]) => { const b = new Buf(); for (const c of s) b.u16(c.charCodeAt(0)); return b.b; });
    names.forEach(([id], i) => { name.u16(3).u16(1).u16(0x409).u16(id).u16(strs[i].length).u16(off); off += strs[i].length; });
    strs.forEach(s => name.bytes(s));
    const post = new Buf().u32(0x30000).u32(0).i16(-PX).i16(PX).u32(0).u32(0).u32(0).u32(0).u32(0);
    const tables = {'OS/2': os2, cmap: cmapT, glyf, head, hhea, hmtx, loca: locaT, maxp, name, post};
    const tags = Object.keys(tables).sort(), nt = tags.length, out = new Buf();
    const tsr = 16 * 2 ** Math.floor(Math.log2(nt));
    out.u32(0x10000).u16(nt).u16(tsr).u16(Math.floor(Math.log2(nt))).u16(nt * 16 - tsr);
    let at = 12 + 16 * nt; const body = new Buf();
    for (const t of tags) { const b = tables[t].b; out.tag(t).u32(checksum(b)).u32(at + body.length).u32(b.length); body.bytes(b).pad4(); }
    const all = new Uint8Array([...out.b, ...body.b]);
    const headAt = 12 + 16 * nt + tags.slice(0, tags.indexOf('head')).reduce((s, t) => s + Math.ceil(tables[t].length / 4) * 4, 0);
    const adj = (0xB1B0AFBA - checksum(all) + 2 ** 32) % 2 ** 32;
    new DataView(all.buffer).setUint32(headAt + 8, adj);
    return all.buffer;
}

/** Register a pixel font under `family` (replacing an earlier one). Resolves true when the browser accepted it. */
export async function installFont(family, glyphs) {
    try { return await installFontBytes(family, await buildFont(glyphs, family)); }
    catch (e) { console.warn('pixel font rejected', e); return false; }
}
/** Install a font file buildFont() made (the site keeps the bytes for the next page: src/lib/paint-cache.ts). */
export async function installFontBytes(family, bytes) {
    try {
        const face = new FontFace(family, bytes);
        await face.load();
        for (const f of [...document.fonts]) if (f.family.replace(/"/g, '') === family) document.fonts.delete(f);
        document.fonts.add(face);
        return true;
    } catch (e) { console.warn('pixel font rejected', e); return false; }
}
export const installFallbackFont = family => installFont(family, fallbackGlyphs());
