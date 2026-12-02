// src/lib/planview.ts — the circles page's layer plan: one layer of a shape on a canvas, with zoom and pan (wheel, drag,
// pinch, keys), a grid (every block, stronger every 5 and every 16), the centre row and column, numbered edges (from the
// centre or 1…N) and each row's runs ("2 · 5 · 2") in a margin. Drawn in whole device pixels, so it's crisp at any zoom.
import type {Grid} from './shapes';

export type Numbering = 'centre' | 'edge' | 'off';
export interface PlanOptions { grid: boolean; numbers: Numbering; color: string; texture: CanvasImageSource | null }
export interface CellInfo { x: number; z: number; on: boolean; row: Run[]; label: string }
/** A run along a row: `n` blocks (on) or empty cells (off), starting at column `at` (0-based). */
export interface Run { on: boolean; n: number; at: number }

/** Position from the centre: odd sizes have a middle block 0; even sizes have none (−1 and +1 meet at the centre line). */
export const fromCentre = (i: number, n: number) => n % 2 ? i - (n - 1) / 2 : (i < n / 2 ? i - n / 2 : i - n / 2 + 1);
const signed = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v);

/** The runs of one row (z) of layer y, from the first block to the last (leading and trailing empty cells left out). */
export function rowRuns(g: Grid, y: number, z: number): Run[] {
    const out: Run[] = [];
    let first = -1, last = -1;
    for (let x = 0; x < g.w; x++) if (g.at(x, y, z)) { if (first < 0) first = x; last = x; }
    if (first < 0) return out;
    for (let x = first; x <= last; x++) {
        const on = !!g.at(x, y, z), r = out[out.length - 1];
        if (r && r.on === on) r.n++; else out.push({on, n: 1, at: x});
    }
    return out;
}
export const runsText = (runs: Run[]) => runs.map(r => r.on ? String(r.n) : `(${r.n})`).join(' · ');

const C = {
    bg: '#0b0d11', band: '#14171c', bandText: '#9aa2ad', bandHi: '#ffffff', below: '#1f2b1e',
    line: 'rgba(150,160,172,0.30)', line5: 'rgba(255,255,255,0.55)', line16: '#e0b341', centre: '#a5e07c', centreBand: 'rgba(165,224,124,0.16)',
    hover: '#ffffff', gap: '#6b7480', runs: '#e6e8eb',
};

export class PlanView {
    readonly canvas: HTMLCanvasElement;
    private x: CanvasRenderingContext2D;
    private g: Grid | null = null;
    private layer = 0;
    private o: PlanOptions = {grid: true, numbers: 'centre', color: '#46a049', texture: null};
    private cell = 16;            // device px per block
    private ox = 0; private oy = 0;   // device px of the grid's corner inside the content area
    private dpr = 1; private W = 0; private H = 0;
    private bands = {top: 0, left: 0, right: 0};
    private hover: {x: number; z: number} | null = null;
    private sel: {x: number; z: number} | null = null;
    private fitted = true;
    private noBand = false;   // fit() leaves the runs band out when it would make the rows too small to read
    private raf = 0;
    onCell: (c: CellInfo | null, client?: {x: number; y: number}) => void = () => {};

    constructor(canvas: HTMLCanvasElement) {
        this.canvas = canvas;
        this.x = canvas.getContext('2d')!;
        this.input();
        new ResizeObserver(() => this.resize()).observe(canvas.parentElement!);
    }
    set(g: Grid, layer: number, refit = false) {
        const changed = !this.g || this.g.w !== g.w || this.g.d !== g.d;
        this.g = g; this.layer = layer;
        if (changed || refit) { this.fitted = true; this.sel = null; this.hover = null; }
        if (this.fitted) this.fit(); else this.draw();
    }
    options(o: Partial<PlanOptions>) { Object.assign(this.o, o); if (this.fitted) this.fit(); else this.draw(); }

    // ---- geometry ----
    private resize() {
        const r = this.canvas.getBoundingClientRect();
        this.dpr = devicePixelRatio || 1;
        this.W = Math.max(1, Math.round(r.width * this.dpr)); this.H = Math.max(1, Math.round(r.height * this.dpr));
        if (this.canvas.width !== this.W || this.canvas.height !== this.H) { this.canvas.width = this.W; this.canvas.height = this.H; }
        if (this.fitted) this.fit(); else this.draw();
    }
    private font(px: number) { return `${Math.round(px * this.dpr)}px ui-monospace, Consolas, Menlo, monospace`; }
    /** Bands: numbers along the top and left; the rows' runs on the right, once rows are tall enough to read. */
    private layout() {
        const g = this.g!, num = this.o.numbers !== 'off', cssCell = this.cell / this.dpr;
        this.x.font = this.font(11);
        const widest = Math.max(this.x.measureText(String(this.o.numbers === 'edge' ? g.d : -Math.floor(g.d / 2))).width, this.x.measureText('−00').width);
        this.bands.top = num ? Math.round(18 * this.dpr) : 0;
        this.bands.left = num ? Math.round(widest + 10 * this.dpr) : 0;
        let right = 0;
        if (!this.noBand && cssCell >= 11) {
            this.x.font = this.font(Math.min(12, cssCell - 2));
            for (let z = 0; z < g.d; z++) right = Math.max(right, this.x.measureText(runsText(rowRuns(g, this.layer, z))).width);
            right = Math.min(Math.round(right + 14 * this.dpr), Math.round(this.W * 0.4));
        }
        this.bands.right = right;
    }
    private area() { const b = this.bands; return {x: b.left, y: b.top, w: this.W - b.left - b.right, h: this.H - b.top}; }
    fit() {
        if (!this.g || !this.W) return;
        this.fitted = true;
        // the runs band needs rows tall enough to read, and takes width: fit without it, then with it if the rows stay readable
        const fitCell = () => { const a = this.area(), pad = Math.round(8 * this.dpr);
            return Math.max(1, Math.min(Math.round(40 * this.dpr), Math.floor(Math.min((a.w - 2 * pad) / this.g!.w, (a.h - 2 * pad) / this.g!.d)))); };
        this.noBand = true; this.layout();
        const bare = fitCell();
        this.noBand = false; this.cell = bare; this.layout();
        const banded = this.bands.right ? fitCell() : bare;
        if (banded / this.dpr >= 11) this.cell = banded; else { this.cell = bare; this.noBand = true; }
        this.layout();
        const a = this.area();
        this.ox = Math.round((a.w - this.cell * this.g.w) / 2); this.oy = Math.round((a.h - this.cell * this.g.d) / 2);
        this.draw();
    }
    /** Zoom by f about a point in device px of the canvas (default: the middle of the content area). */
    zoomBy(f: number, px?: number, py?: number) {
        if (!this.g) return;
        const a = this.area(), cx = (px ?? a.x + a.w / 2) - a.x, cy = (py ?? a.y + a.h / 2) - a.y;
        const old = this.cell, next = Math.max(1, Math.min(Math.round(120 * this.dpr), Math.round(old * f) === old ? old + Math.sign(f - 1) : Math.round(old * f)));
        if (next === old) return;
        const gx = (cx - this.ox) / old, gy = (cy - this.oy) / old;
        this.cell = next; this.fitted = false; this.noBand = false;
        this.layout();
        const b = this.area();   // the bands may change size with the zoom: keep the point under the cursor
        this.ox = Math.round(cx + a.x - b.x - gx * next); this.oy = Math.round(cy + a.y - b.y - gy * next);
        this.clamp(); this.draw();
    }
    private pan(dx: number, dy: number) { this.ox = Math.round(this.ox + dx); this.oy = Math.round(this.oy + dy); this.fitted = false; this.clamp(); this.draw(); }
    private clamp() {
        const a = this.area(), gw = this.cell * this.g!.w, gh = this.cell * this.g!.d, m = Math.round(40 * this.dpr);
        this.ox = Math.min(a.w - m, Math.max(m - gw, this.ox)); this.oy = Math.min(a.h - m, Math.max(m - gh, this.oy));
    }
    private cellAt(clientX: number, clientY: number) {
        const r = this.canvas.getBoundingClientRect(), a = this.area();
        const px = (clientX - r.left) * this.dpr - a.x, py = (clientY - r.top) * this.dpr - a.y;
        if (px < 0 || py < 0 || px >= a.w || py >= a.h) return null;
        const x = Math.floor((px - this.ox) / this.cell), z = Math.floor((py - this.oy) / this.cell);
        return x >= 0 && z >= 0 && x < this.g!.w && z < this.g!.d ? {x, z} : null;
    }
    info(c: {x: number; z: number}): CellInfo {
        const g = this.g!, on = !!g.at(c.x, this.layer, c.z), row = rowRuns(g, this.layer, c.z);
        const n = row.filter(r => r.on).reduce((s, r) => s + r.n, 0);
        const where = `x ${signed(fromCentre(c.x, g.w))}, z ${signed(fromCentre(c.z, g.d))} from the centre (column ${c.x + 1}, row ${c.z + 1})`;
        return {x: c.x, z: c.z, on, row, label: `${where}: ${on ? 'a block' : 'empty'}. Row ${this.rowName(c.z)}: ${n ? `${runsText(row)}, ${n} block${n === 1 ? '' : 's'}` : 'no blocks'}.`};
    }
    rowName(z: number) { return this.o.numbers === 'edge' ? String(z + 1) : signed(fromCentre(z, this.g!.d)); }
    colName(x: number) { return this.o.numbers === 'edge' ? String(x + 1) : signed(fromCentre(x, this.g!.w)); }

    // ---- input: wheel zoom, drag pan, pinch, tap/hover for a block's position, keys ----
    private input() {
        const cv = this.canvas, pts = new Map<number, {x: number; y: number}>();
        let moved = 0, pinch = 0, last: {x: number; y: number} | null = null;
        const dev = (e: {clientX: number; clientY: number}) => { const r = cv.getBoundingClientRect(); return {x: (e.clientX - r.left) * this.dpr, y: (e.clientY - r.top) * this.dpr}; };
        cv.addEventListener('wheel', e => { e.preventDefault(); const p = dev(e); this.zoomBy(Math.exp(-Math.sign(e.deltaY) * Math.min(1, Math.abs(e.deltaY) / 100) * 0.35), p.x, p.y); }, {passive: false});
        cv.addEventListener('pointerdown', e => {
            cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, dev(e)); moved = 0;
            if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); last = {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2}; }
            else last = dev(e);
        });
        cv.addEventListener('pointermove', e => {
            if (!pts.has(e.pointerId)) {   // hover (mouse)
                if (e.pointerType === 'mouse' && this.g) { const c = this.cellAt(e.clientX, e.clientY); this.setHover(c, e); }
                return;
            }
            pts.set(e.pointerId, dev(e));
            if (pts.size >= 2) {
                const [a, b] = [...pts.values()], d = Math.hypot(a.x - b.x, a.y - b.y), m = {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2};
                if (last) this.pan(m.x - last.x, m.y - last.y);
                if (pinch && Math.abs(d / pinch - 1) > 0.04) { this.zoomBy(d / pinch, m.x, m.y); pinch = d; }
                last = m; moved = 99;
            } else if (last) {
                const p = dev(e); moved += Math.abs(p.x - last.x) + Math.abs(p.y - last.y);
                if (moved > 6 * this.dpr) { this.pan(p.x - last.x, p.y - last.y); cv.style.cursor = 'grabbing'; }
                last = p;
            }
        });
        const up = (e: PointerEvent) => {
            if (!pts.has(e.pointerId)) return;
            pts.delete(e.pointerId);
            if (!pts.size) {
                cv.style.cursor = '';
                if (moved <= 6 * this.dpr && this.g) { const c = this.cellAt(e.clientX, e.clientY); this.sel = c; this.setHover(c, e); }
                last = null; pinch = 0;
            } else { const [a] = [...pts.values()]; last = a; pinch = 0; }
        };
        cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
        cv.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse' && !pts.size) { this.hover = null; this.onCell(this.sel ? this.info(this.sel) : null); this.draw(); } });
        cv.addEventListener('keydown', e => {
            if (!this.g) return;
            const k = e.key, step: Record<string, [number, number]> = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]};
            if (k === '+' || k === '=') this.zoomBy(1.25);
            else if (k === '-' || k === '_') this.zoomBy(0.8);
            else if (k === '0') this.fit();
            else if (step[k]) {
                const s = this.sel ?? {x: Math.floor(this.g.w / 2), z: Math.floor(this.g.d / 2)};
                this.sel = {x: Math.max(0, Math.min(this.g.w - 1, s.x + step[k][0])), z: Math.max(0, Math.min(this.g.d - 1, s.z + step[k][1]))};
                this.scrollTo(this.sel); this.setHover(this.sel);
            } else return;
            e.preventDefault();
        });
    }
    private scrollTo(c: {x: number; z: number}) {
        const a = this.area(), px = this.ox + c.x * this.cell, py = this.oy + c.z * this.cell;
        if (px < 0) this.ox -= px; else if (px + this.cell > a.w) this.ox -= px + this.cell - a.w;
        if (py < 0) this.oy -= py; else if (py + this.cell > a.h) this.oy -= py + this.cell - a.h;
    }
    private setHover(c: {x: number; z: number} | null, e?: {clientX: number; clientY: number}) {
        this.hover = c;
        this.onCell(c ? this.info(c) : null, e ? {x: e.clientX, y: e.clientY} : undefined);
        this.draw();
    }

    // ---- drawing ----
    draw() { if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.paint(); }); }
    private paint() {
        const g = this.g, x = this.x;
        if (!g || !this.W) return;
        this.layout();
        const a = this.area(), s = this.cell, y = this.layer, o = this.o;
        x.setTransform(1, 0, 0, 1, 0, 0);
        x.fillStyle = C.bg; x.fillRect(0, 0, this.W, this.H);
        x.save(); x.beginPath(); x.rect(a.x, a.y, a.w, a.h); x.clip(); x.translate(a.x + this.ox, a.y + this.oy);
        const x0 = Math.max(0, Math.floor(-this.ox / s)), x1 = Math.min(g.w, Math.ceil((a.w - this.ox) / s));
        const z0 = Math.max(0, Math.floor(-this.oy / s)), z1 = Math.min(g.d, Math.ceil((a.h - this.oy) / s));
        // blocks: the texture when the blocks are big enough to show it, else the colour (with a faint checker to count by)
        const tex = o.texture && s >= 6 ? o.texture : null, dark = shade(o.color, -0.12);
        x.imageSmoothingEnabled = false;
        for (let z = z0; z < z1; z++) for (let i = x0; i < x1; i++) {
            if (g.at(i, y, z)) {
                if (tex) x.drawImage(tex, i * s, z * s, s, s);
                else { x.fillStyle = (i + z) % 2 ? o.color : dark; x.fillRect(i * s, z * s, s, s); }
            } else if (y > 0 && g.at(i, y - 1, z)) { x.fillStyle = C.below; x.fillRect(i * s, z * s, s, s); }
        }
        // the centre: a band over the middle row and column (odd sizes), and lines through the middle
        const mx = g.w % 2 ? (g.w - 1) / 2 : g.w / 2, mz = g.d % 2 ? (g.d - 1) / 2 : g.d / 2;
        x.fillStyle = C.centreBand;
        if (g.w % 2) x.fillRect(mx * s, z0 * s, s, (z1 - z0) * s);
        if (g.d % 2) x.fillRect(x0 * s, mz * s, (x1 - x0) * s, s);
        // grid lines: every block (when there's room), every 5 and every 16 from the numbering's origin
        const lw = Math.max(1, Math.round(this.dpr));
        const vline = (i: number, w: number) => x.fillRect(Math.round(i * s - w / 2), z0 * s, w, (z1 - z0) * s);
        const hline = (z: number, w: number) => x.fillRect(x0 * s, Math.round(z * s - w / 2), (x1 - x0) * s, w);
        if (o.grid) {
            if (s >= 5) { x.fillStyle = C.line; for (let i = x0; i <= x1; i++) vline(i, lw); for (let z = z0; z <= z1; z++) hline(z, lw); }
            const every = (n: number, k: number) => {   // the boundaries (0…n) that end a group of k, counted from the origin
                const out: number[] = [];
                if (o.numbers === 'edge' || o.numbers === 'off') { for (let b = k; b < n; b += k) out.push(b); return out; }
                const c = n / 2, half = n % 2 ? 0.5 : 0;   // odd: the middle block is 0, so ±k ends k blocks out from it
                for (let b = c + half + k; b < n; b += k) out.push(b);
                for (let b = c - half - k; b > 0; b -= k) out.push(b);
                return out;
            };
            if (s >= 2) { x.fillStyle = C.line5; for (const b of every(g.w, 5)) vline(b, lw); for (const b of every(g.d, 5)) hline(b, lw); }
            x.fillStyle = C.line16; for (const b of every(g.w, 16)) vline(b, 2 * lw); for (const b of every(g.d, 16)) hline(b, 2 * lw);
        }
        x.fillStyle = C.centre;
        const cl = Math.max(1, Math.round(this.dpr * (s >= 8 ? 2 : 1)));
        x.fillRect(Math.round(g.w / 2 * s - cl / 2), z0 * s, cl, (z1 - z0) * s);
        x.fillRect(x0 * s, Math.round(g.d / 2 * s - cl / 2), (x1 - x0) * s, cl);
        // the hovered or selected block
        for (const c of [this.sel, this.hover]) if (c) {
            x.strokeStyle = C.hover; x.lineWidth = Math.max(1, Math.round(2 * this.dpr));
            x.strokeRect(c.x * s + x.lineWidth / 2, c.z * s + x.lineWidth / 2, s - x.lineWidth, s - x.lineWidth);
        }
        x.restore();
        this.paintBands(a, x0, x1, z0, z1);
    }
    private paintBands(a: {x: number; y: number; w: number; h: number}, x0: number, x1: number, z0: number, z1: number) {
        const g = this.g!, x = this.x, s = this.cell, b = this.bands, hl = this.hover ?? this.sel;
        x.fillStyle = C.band;
        if (b.top) x.fillRect(0, 0, this.W, b.top);
        if (b.left) x.fillRect(0, 0, b.left, this.H);
        if (b.right) x.fillRect(this.W - b.right, b.top, b.right, this.H);
        x.textBaseline = 'middle';
        // which indices get a number: all of them when there's room, else every 5th or 10th (and the ends)
        const stepFor = (px: number) => px >= 22 * this.dpr ? 1 : px >= 5 * this.dpr ? 5 : px >= 2.5 * this.dpr ? 10 : 20;
        if (this.o.numbers !== 'off') {
            x.font = this.font(11);
            const show = (i: number, n: number, k: number) => {
                const v = this.o.numbers === 'edge' ? i + 1 : fromCentre(i, n);
                return k === 1 || v % k === 0 || (this.o.numbers === 'edge' && (i === 0 || i === n - 1));
            };
            x.save(); x.beginPath(); x.rect(a.x, 0, a.w, b.top); x.clip(); x.textAlign = 'center';
            const kx = stepFor(s);
            for (let i = x0; i < x1; i++) if (show(i, g.w, kx) || hl?.x === i) {
                x.fillStyle = hl?.x === i ? C.bandHi : C.bandText;
                x.fillText(this.colName(i), a.x + this.ox + i * s + s / 2, b.top / 2 + 1);
            }
            x.restore();
            x.save(); x.beginPath(); x.rect(0, a.y, b.left, a.h); x.clip(); x.textAlign = 'right';
            const kz = stepFor(s);
            for (let z = z0; z < z1; z++) if (show(z, g.d, kz) || hl?.z === z) {
                x.fillStyle = hl?.z === z ? C.bandHi : C.bandText;
                x.fillText(this.rowName(z), b.left - 5 * this.dpr, a.y + this.oy + z * s + s / 2 + 1);
            }
            x.restore();
        }
        if (b.right) {   // each row's runs: blocks in white, gaps (in brackets) grey
            x.save(); x.beginPath(); x.rect(this.W - b.right, a.y, b.right, a.h); x.clip(); x.textAlign = 'left';
            x.font = this.font(Math.min(12, s / this.dpr - 2));
            const sep = x.measureText(' · ').width;
            for (let z = z0; z < z1; z++) {
                let px = this.W - b.right + 8 * this.dpr;
                const py = a.y + this.oy + z * s + s / 2 + 1;
                rowRuns(g, this.layer, z).forEach((r, k) => {
                    if (k) { x.fillStyle = C.gap; x.fillText(' · ', px, py); px += sep; }
                    const t = r.on ? String(r.n) : `(${r.n})`;
                    x.fillStyle = r.on ? (hl?.z === z ? C.bandHi : C.runs) : C.gap; x.fillText(t, px, py); px += x.measureText(t).width;
                });
            }
            x.restore();
        }
    }
}

/** A colour lightened (+) or darkened (−) by f. */
export function shade(hex: string, f: number) {
    const n = parseInt(hex.slice(1), 16), c = [n >> 16, (n >> 8) & 255, n & 255].map(v => Math.round(Math.max(0, Math.min(255, f < 0 ? v * (1 + f) : v + (255 - v) * f))));
    return '#' + c.map(v => v.toString(16).padStart(2, '0')).join('');
}
