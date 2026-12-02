// src/lib/mctext-render.ts — draw formatted game text (src/lib/mctext.ts runs) on a canvas in the project's own pixel font, the
// way the multiplayer screen draws a server entry: 32×32 icon, name in white, the MOTD in two lines of at most 271 font pixels
// (grey #808080 unless coloured), the player count and a signal icon on the right. Bold draws each glyph twice, 1 px apart, and
// advances 1 px more; italic leans the glyph 1 px either way; obfuscated swaps each glyph for a random one of the same width,
// every frame. No game textures are used: the signal bars and the empty icon are drawn here.
import {splitLines, plainStyle, type Glyph, type Run} from './mctext';
import {loadPixelFont} from './engine';

/** The server entry's size in font pixels (row width 305, as the game's server list), and the MOTD's wrap width. */
export const ENTRY_W = 305, ENTRY_H = 32, MOTD_W = ENTRY_W - 32 - 2;

let family = 'monospace';
const advances = new Map<string, number>();
let probe: CanvasRenderingContext2D | null = null;
/** Load the pixel font once (resolves when canvases can use it). */
export const ready = loadPixelFont().then(f => { if (f) family = f; advances.clear(); return f; });

/** A character's advance in font pixels (the glyph width plus 1), +1 when bold. */
export function advance(ch: string, bold = false): number {
    let a = advances.get(ch);
    if (a === undefined) {
        probe ??= document.createElement('canvas').getContext('2d')!;
        probe.font = `8px ${family}, monospace`;
        a = Math.max(1, Math.round(probe.measureText(ch).width));
        advances.set(ch, a);
    }
    return a + (bold ? 1 : 0);
}

// glyphs grouped by advance, for obfuscated text
let pool: Map<number, string[]> | null = null;
function randomLike(ch: string): string {
    if (!pool) {
        pool = new Map();
        for (let c = 33; c < 127; c++) { const s = String.fromCharCode(c), w = advance(s); (pool.get(w) ?? pool.set(w, []).get(w)!).push(s); }
    }
    const list = pool.get(advance(ch));
    return list ? list[(Math.random() * list.length) | 0] : ch;
}

/** Lay out runs into lines of at most `max` font pixels. */
export const layout = (runs: Run[], max: number) => splitLines(runs, max, advance);

/** Draw one line of glyphs with its top-left at (x, y) in font pixels; `s` device px per font pixel. True if any glyph is obfuscated. */
export function drawLine(x2d: CanvasRenderingContext2D, glyphs: Glyph[], x: number, y: number, s: number): boolean {
    let any = false;
    x2d.font = `${8 * s}px ${family}, monospace`;
    x2d.textBaseline = 'alphabetic';
    for (const g of glyphs) {
        const ch = g.obfuscated && g.ch !== ' ' ? randomLike(g.ch) : g.ch;
        if (g.obfuscated) any = true;
        x2d.fillStyle = g.color;
        const base = (y + 7) * s;
        if (ch !== ' ') {
            const paint = (dx: number) => {
                if (g.italic) {   // lean: the top 1 px right, the bottom 1 px left (about the glyph's middle)
                    x2d.save();
                    x2d.setTransform(1, 0, -0.25, 1, 0, 0);
                    x2d.fillText(ch, (x + dx) * s + 0.25 * (base - 3.5 * s), base);
                    x2d.restore();
                } else x2d.fillText(ch, (x + dx) * s, base);
            };
            paint(0);
            if (g.bold) paint(1);
        }
        if (g.strikethrough) x2d.fillRect((x - 1) * s, Math.round((y + 3.5) * s), (g.w + 1) * s, s);
        if (g.underlined) x2d.fillRect((x - 1) * s, (y + 8) * s, (g.w + 1) * s, s);
        x += g.w;
    }
    return any;
}

export interface Entry {
    name: string;
    motd: Run[];
    icon?: CanvasImageSource | null;
    /** "26361/200000" style; null hides it. */
    players?: {online: number; max: number} | null;
    /** null: no answer (the bars are crossed out); undefined: hide the bars. */
    latency?: number | null;
    /** Shown in red instead of the player count (an offline server or an error). */
    status?: string;
}

/** Bars (0–5) for a latency, as the game grades it. */
export const bars = (ms: number | null | undefined) => ms == null ? 0 : ms < 150 ? 5 : ms < 300 ? 4 : ms < 600 ? 3 : ms < 1000 ? 2 : 1;

/** Fit a canvas to `cssWidth` CSS px at whole device pixels per font pixel; returns that scale. */
export function fit(canvas: HTMLCanvasElement, w: number, h: number, cssWidth: number): number {
    // whole device pixels per font pixel; on a narrow phone, round up and let CSS shrink it a little rather than halve it
    const dpr = devicePixelRatio || 1, r = Math.min(cssWidth / w, 3) * dpr, s = Math.max(1, r >= 1.5 ? Math.floor(r) : Math.round(r));
    canvas.width = w * s; canvas.height = h * s;
    const cw = Math.min(w * s / dpr, Math.max(cssWidth, 1));
    canvas.style.width = cw + 'px'; canvas.style.height = (cw * h / w) + 'px';
    return s;
}

/** Draw a server entry onto a canvas `cssWidth` px wide (or less). Returns true when it should be redrawn every frame. */
export function drawEntry(canvas: HTMLCanvasElement, e: Entry, cssWidth: number): boolean {
    const pad = 2, W = ENTRY_W + pad * 2, H = ENTRY_H + pad * 2;
    const s = fit(canvas, W, H, cssWidth), x = canvas.getContext('2d')!;
    x.imageSmoothingEnabled = false;
    x.clearRect(0, 0, canvas.width, canvas.height);
    x.fillStyle = 'rgba(0,0,0,0.55)'; x.fillRect(0, 0, canvas.width, canvas.height);
    const L = pad, T = pad;
    // icon (or an empty frame)
    if (e.icon) x.drawImage(e.icon, L * s, T * s, 32 * s, 32 * s);
    else { x.fillStyle = '#2a2d33'; x.fillRect(L * s, T * s, 32 * s, 32 * s); x.fillStyle = '#4a4f57'; x.fillRect((L + 12) * s, (T + 12) * s, 8 * s, 8 * s); }
    let anim = false;
    // the right side: player count (grey/dark grey/grey) and the signal bars, or a red status
    let right = L + ENTRY_W;
    if (e.latency !== undefined) {
        const n = bars(e.latency), bx = right - 10;
        for (let i = 0; i < 5; i++) {
            const h = 2 + i * 1.5 | 0;
            x.fillStyle = i < n ? (n >= 4 ? '#3fd04b' : n === 3 ? '#e6d243' : '#e2752f') : '#3b3f46';
            x.fillRect((bx + i * 2) * s, (T + 8 - h) * s, s, h * s);
        }
        if (e.latency === null) { x.fillStyle = '#ff5555'; x.fillRect((bx - 1) * s, (T + 3) * s, 11 * s, s); }
        right = bx - 3;
    }
    let tail: Glyph[] = [];
    const st = (color: string, t: string) => [...t].map(ch => ({...plainStyle(color), ch, w: advance(ch)}));
    if (e.status) tail = st('#FF5555', e.status);
    else if (e.players) tail = [...st('#AAAAAA', String(e.players.online)), ...st('#555555', '/'), ...st('#AAAAAA', String(e.players.max))];
    const tw = tail.reduce((a, g) => a + g.w, 0);
    if (tail.length) drawLine(x, tail, right - tw, T + 1, s);
    // the name, cut to fit before the player count
    const nameMax = right - tw - 4 - (L + 35);
    const name = layout([{...plainStyle('#FFFFFF'), text: e.name}], 10_000)[0];
    let nw = 0; const cut: Glyph[] = [];
    for (const g of name) { if (nw + g.w > nameMax) break; cut.push(g); nw += g.w; }
    drawLine(x, cut, L + 35, T + 1, s);
    // the MOTD: two lines
    const lines = layout(e.motd, MOTD_W);
    for (let i = 0; i < Math.min(2, lines.length); i++) anim = drawLine(x, lines[i], L + 35, T + 12 + 9 * i, s) || anim;
    return anim;
}

/** Keep redrawing while something is obfuscated (stopped by the returned function; respects reduced motion). */
export function animate(draw: () => boolean): () => void {
    let raf = 0, last = 0, stopped = false;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const tick = (t: number) => {
        if (stopped) return;
        if (t - last > 50) { last = t; if (!draw() || still) return; }
        raf = requestAnimationFrame(tick);
    };
    if (draw() && !still) raf = requestAnimationFrame(tick);
    return () => { stopped = true; cancelAnimationFrame(raf); };
}
