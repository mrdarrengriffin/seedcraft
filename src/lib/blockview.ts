// src/lib/blockview.ts — a small standalone WebGL2 view of a block shape (the circles page's 3D view): only the faces that
// touch air, merged into larger quads (top and bottom faces greedily in 2D, side faces along their layer, so each layer can
// still be told apart), one texture repeated per block (the chosen block's own texture, read at run time, or a drawn one),
// the current layer highlighted, the layers above it shown, ghosted or hidden, and an optional grid at the base.
// Orbit, pan and zoom with mouse, touch or keys. Draws only when something changed.
import type {Grid} from './shapes';

export type Above = 'show' | 'ghost' | 'hide';

const VS = `#version 300 es
in vec3 aPos; in vec2 aUv; in float aShade; in float aLayer;
uniform mat4 uMvp;
out vec2 vUv; out float vShade; out float vLayer;
void main() { gl_Position = uMvp * vec4(aPos, 1.0); vUv = aUv; vShade = aShade; vLayer = aLayer; }`;
const FS = `#version 300 es
precision highp float;
in vec2 vUv; in float vShade; in float vLayer;
uniform sampler2D uTex; uniform float uCut; uniform float uHi; uniform int uPass; uniform float uEdges;
out vec4 o;
void main() {
  bool above = vLayer > uCut + 0.5;
  if ((uPass == 0 && above) || (uPass == 1 && !above)) discard;
  vec4 t = texture(uTex, vUv);
  if (t.a < 0.1) discard;
  vec3 c = t.rgb * vShade;
  if (abs(vLayer - uHi) < 0.5) c = mix(c, vec3(0.70, 1.0, 0.50), 0.30) * 1.1;
  vec2 f = fract(vUv), w = fwidth(vUv) * 1.2;
  float e = min(min(f.x / w.x, (1.0 - f.x) / w.x), min(f.y / w.y, (1.0 - f.y) / w.y));
  if (uEdges > 0.0) c *= mix(0.5, 1.0, clamp(e, 0.0, 1.0));
  o = vec4(c, uPass == 1 ? 0.16 : 1.0);
}`;
const LVS = `#version 300 es
in vec3 aPos; in vec4 aCol; uniform mat4 uMvp; out vec4 vCol;
void main() { gl_Position = uMvp * vec4(aPos, 1.0); vCol = aCol; }`;
const LFS = `#version 300 es
precision mediump float; in vec4 vCol; out vec4 o; void main() { o = vCol; }`;

type M4 = Float32Array;
const persp = (fov: number, asp: number, n: number, f: number): M4 => { const t = 1 / Math.tan(fov / 2); return new Float32Array([t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, 2 * f * n / (n - f), 0]); };
function mul(a: M4, b: M4): M4 { const o = new Float32Array(16); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + j] * b[i * 4 + k]; o[i * 4 + j] = s; } return o; }
function lookAt(e: number[], c: number[]): M4 {
    const sub = (a: number[], b: number[]) => a.map((v, i) => v - b[i]), norm = (a: number[]) => { const l = Math.hypot(...a) || 1; return a.map(v => v / l); };
    const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i], 0);
    const z = norm(sub(e, c)), x = norm(cross([0, 1, 0], z)), y = cross(z, x);
    return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, e), -dot(y, e), -dot(z, e), 1]);
}

/** The faces of a shape: [x, y, z, u, v, shade, layer] per vertex, 4 per quad. */
export function meshShape(g: Grid) {
    const v: number[] = [], idx: number[] = [], cx = g.w / 2, cz = g.d / 2;
    const quad = (p: number[][], uv: number[][], shade: number, layer: number) => {
        const b = v.length / 7;
        for (let k = 0; k < 4; k++) v.push(p[k][0] - cx, p[k][1], p[k][2] - cz, uv[k][0], uv[k][1], shade, layer);
        idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    };
    const at = g.at;
    // top and bottom faces: greedy rectangles per layer
    const mask = new Uint8Array(g.w * g.d);
    for (let y = 0; y < g.h; y++) for (const up of [1, -1]) {
        for (let z = 0; z < g.d; z++) for (let x = 0; x < g.w; x++) mask[z * g.w + x] = at(x, y, z) && !at(x, y + up, z) ? 1 : 0;
        for (let z = 0; z < g.d; z++) for (let x = 0; x < g.w; x++) {
            if (!mask[z * g.w + x]) continue;
            let w = 1; while (x + w < g.w && mask[z * g.w + x + w]) w++;
            let d = 1; outer: while (z + d < g.d) { for (let k = 0; k < w; k++) if (!mask[(z + d) * g.w + x + k]) break outer; d++; }
            for (let dz = 0; dz < d; dz++) for (let k = 0; k < w; k++) mask[(z + dz) * g.w + x + k] = 0;
            const Y = up > 0 ? y + 1 : y, x1 = x + w, z1 = z + d;
            if (up > 0) quad([[x, Y, z], [x, Y, z1], [x1, Y, z1], [x1, Y, z]], [[x, z], [x, z1], [x1, z1], [x1, z]], 1.0, y);
            else quad([[x, Y, z], [x1, Y, z], [x1, Y, z1], [x, Y, z1]], [[x, z], [x1, z], [x1, z1], [x, z1]], 0.5, y);
        }
    }
    // side faces: runs along each row of each layer
    for (let y = 0; y < g.h; y++) {
        for (const s of [1, -1]) for (let x = 0; x < g.w; x++) for (let z = 0; z < g.d;) {   // ±x faces, runs along z
            if (!(at(x, y, z) && !at(x + s, y, z))) { z++; continue; }
            let e = z + 1; while (e < g.d && at(x, y, e) && !at(x + s, y, e)) e++;
            const X = s > 0 ? x + 1 : x;
            if (s > 0) quad([[X, y, z], [X, y + 1, z], [X, y + 1, e], [X, y, e]], [[z, -y], [z, -y - 1], [e, -y - 1], [e, -y]], 0.7, y);
            else quad([[X, y, z], [X, y, e], [X, y + 1, e], [X, y + 1, z]], [[z, -y], [e, -y], [e, -y - 1], [z, -y - 1]], 0.7, y);
            z = e;
        }
        for (const s of [1, -1]) for (let z = 0; z < g.d; z++) for (let x = 0; x < g.w;) {   // ±z faces, runs along x
            if (!(at(x, y, z) && !at(x, y, z + s))) { x++; continue; }
            let e = x + 1; while (e < g.w && at(e, y, z) && !at(e, y, z + s)) e++;
            const Z = s > 0 ? z + 1 : z;
            if (s > 0) quad([[x, y, Z], [e, y, Z], [e, y + 1, Z], [x, y + 1, Z]], [[x, -y], [e, -y], [e, -y - 1], [x, -y - 1]], 0.85, y);
            else quad([[x, y, Z], [x, y + 1, Z], [e, y + 1, Z], [e, y, Z]], [[x, -y], [x, -y - 1], [e, -y - 1], [e, -y]], 0.85, y);
            x = e;
        }
    }
    return {vertices: new Float32Array(v), indices: new Uint32Array(idx)};
}

export class BlockView {
    static supported() { try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; } }
    private gl: WebGL2RenderingContext;
    private prog: WebGLProgram; private lprog: WebGLProgram;
    private vao: WebGLVertexArrayObject; private lvao: WebGLVertexArrayObject;
    private vbo: WebGLBuffer; private ibo: WebGLBuffer; private lbo: WebGLBuffer;
    private tex: WebGLTexture;
    private count = 0; private lcount = 0;
    private g: Grid | null = null;
    private layer = 0; private above: Above = 'ghost'; private grid = true;
    private yaw = -0.7; private pitch = 0.6; private dist = 30; private target = [0, 0, 0];
    private raf = 0;
    readonly canvas: HTMLCanvasElement;

    constructor(canvas: HTMLCanvasElement) {
        this.canvas = canvas;
        const gl = canvas.getContext('webgl2', {antialias: true, alpha: false})!;
        this.gl = gl;
        const sh = (t: number, s: string) => { const o = gl.createShader(t)!; gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o) ?? 'shader'); return o; };
        const prog = (vs: string, fs: string) => { const p = gl.createProgram()!; gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p); return p; };
        this.prog = prog(VS, FS); this.lprog = prog(LVS, LFS);
        this.vao = gl.createVertexArray()!; this.vbo = gl.createBuffer()!; this.ibo = gl.createBuffer()!;
        gl.bindVertexArray(this.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
        const attr = (p: WebGLProgram, n: string, size: number, stride: number, off: number) => { const l = gl.getAttribLocation(p, n); if (l < 0) return; gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, size, gl.FLOAT, false, stride, off); };
        attr(this.prog, 'aPos', 3, 28, 0); attr(this.prog, 'aUv', 2, 28, 12); attr(this.prog, 'aShade', 1, 28, 20); attr(this.prog, 'aLayer', 1, 28, 24);
        this.lvao = gl.createVertexArray()!; this.lbo = gl.createBuffer()!;
        gl.bindVertexArray(this.lvao); gl.bindBuffer(gl.ARRAY_BUFFER, this.lbo);
        attr(this.lprog, 'aPos', 3, 28, 0); attr(this.lprog, 'aCol', 4, 28, 12);
        gl.bindVertexArray(null);
        this.tex = gl.createTexture()!;
        this.setTexture(null, '#46a049');
        this.input();
        new ResizeObserver(() => this.draw()).observe(canvas);
    }

    setGrid(g: Grid) {
        const gl = this.gl, refit = !this.g || this.g.w !== g.w || this.g.h !== g.h || this.g.d !== g.d;
        this.g = g;
        const m = meshShape(g);
        gl.bindVertexArray(this.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo); gl.bufferData(gl.ARRAY_BUFFER, m.vertices, gl.STATIC_DRAW);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.indices, gl.STATIC_DRAW);
        gl.bindVertexArray(null);
        this.count = m.indices.length;
        this.baseGrid();
        if (refit) this.resetCamera(); else this.draw();
    }
    setLayer(y: number) { this.layer = y; this.draw(); }
    setAbove(a: Above) { this.above = a; this.draw(); }
    setGridLines(on: boolean) { this.grid = on; this.draw(); }
    /** The block's texture (an image, 16×16 or any square), or a drawn one from a colour. */
    setTexture(img: TexImageSource | null, color: string) {
        const gl = this.gl;
        gl.bindTexture(gl.TEXTURE_2D, this.tex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        if (img) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        else {   // our own: the colour with a little noise, so faces read as blocks
            const px = new Uint8Array(16 * 16 * 4), n = parseInt(color.slice(1), 16), base = [n >> 16, (n >> 8) & 255, n & 255];
            let s = 9;
            for (let i = 0; i < 256; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; const f = 0.88 + ((s >> 16) % 24) / 100; for (let c = 0; c < 3; c++) px[i * 4 + c] = Math.min(255, base[c] * f); px[i * 4 + 3] = 255; }
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 16, 16, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
        }
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
        this.draw();
    }
    resetCamera() {
        const g = this.g; if (!g) return;
        this.target = [0, g.h / 2, 0];
        this.dist = Math.max(g.w, g.d, g.h * 1.4) * 1.55 + 4;
        this.yaw = -0.7; this.pitch = g.h > 1 ? 0.55 : 0.9;
        this.draw();
    }
    /** Lines on the ground: every block faint, every 5 brighter, every 16 gold, the middle lines green (from the centre). */
    private baseGrid() {
        const g = this.g!, v: number[] = [], m = 2, hw = g.w / 2, hd = g.d / 2;
        const line = (a: number[], b: number[], c: number[]) => v.push(...a, ...c, ...b, ...c);
        const col = (k: number, n: number) => {   // k: boundary index 0…n from the left; strength from the centre
            const off = k - n / 2, odd = n % 2 ? 0.5 : 0, r = Math.abs(off) - odd;
            if (Math.abs(off) < 1e-6) return [0.65, 0.88, 0.49, 0.9];
            if (r > 0 && r % 16 === 0) return [0.88, 0.70, 0.25, 0.85];
            if (r > 0 && r % 5 === 0) return [1, 1, 1, 0.42];
            return [1, 1, 1, 0.16];
        };
        for (let k = -m; k <= g.w + m; k++) line([k - hw, -0.01, -hd - m], [k - hw, -0.01, hd + m], col(k, g.w));
        for (let k = -m; k <= g.d + m; k++) line([-hw - m, -0.01, k - hd], [hw + m, -0.01, k - hd], col(k, g.d));
        if (g.w % 2) line([0, -0.01, -hd - m], [0, -0.01, hd + m], [0.65, 0.88, 0.49, 0.9]);
        if (g.d % 2) line([-hw - m, -0.01, 0], [hw + m, -0.01, 0], [0.65, 0.88, 0.49, 0.9]);
        const gl = this.gl;
        gl.bindBuffer(gl.ARRAY_BUFFER, this.lbo); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
        this.lcount = v.length / 7;
    }

    // ---- camera input: drag orbits (right button or Shift: pans), wheel or pinch zooms, two fingers pan; keys too ----
    private input() {
        const cv = this.canvas, pts = new Map<number, {x: number; y: number}>();
        let last: {x: number; y: number} | null = null, pinch = 0, panning = false;
        cv.addEventListener('contextmenu', e => e.preventDefault());
        cv.addEventListener('pointerdown', e => {
            cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, {x: e.clientX, y: e.clientY});
            panning = e.button === 2 || e.shiftKey;
            if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); last = {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2}; }
            else last = {x: e.clientX, y: e.clientY};
        });
        cv.addEventListener('pointermove', e => {
            if (!pts.has(e.pointerId) || !last) return;
            pts.set(e.pointerId, {x: e.clientX, y: e.clientY});
            if (pts.size >= 2) {
                const [a, b] = [...pts.values()], d = Math.hypot(a.x - b.x, a.y - b.y), m = {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2};
                this.panBy(m.x - last.x, m.y - last.y);
                if (pinch) this.zoom(pinch / d);
                pinch = d; last = m;
            } else {
                const dx = e.clientX - last.x, dy = e.clientY - last.y;
                if (panning) this.panBy(dx, dy); else this.orbit(dx, dy);
                last = {x: e.clientX, y: e.clientY};
            }
        });
        const up = (e: PointerEvent) => { pts.delete(e.pointerId); pinch = 0; last = pts.size ? [...pts.values()][0] : null; };
        cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
        cv.addEventListener('wheel', e => { e.preventDefault(); this.zoom(Math.exp(Math.sign(e.deltaY) * Math.min(1, Math.abs(e.deltaY) / 100) * 0.25)); }, {passive: false});
        cv.addEventListener('keydown', e => {
            const k = e.key;
            if (k === 'ArrowLeft') this.orbit(-20, 0); else if (k === 'ArrowRight') this.orbit(20, 0);
            else if (k === 'ArrowUp') this.orbit(0, -20); else if (k === 'ArrowDown') this.orbit(0, 20);
            else if (k === '+' || k === '=') this.zoom(0.85); else if (k === '-' || k === '_') this.zoom(1.18);
            else if (k === '0') this.resetCamera(); else return;
            e.preventDefault();
        });
    }
    private orbit(dx: number, dy: number) { this.yaw -= dx * 0.008; this.pitch = Math.max(-1.45, Math.min(1.45, this.pitch + dy * 0.008)); this.draw(); }
    zoom(f: number) { this.dist = Math.max(2, Math.min(2000, this.dist * f)); this.draw(); }
    private panBy(dx: number, dy: number) {
        const s = this.dist / Math.max(1, this.canvas.clientHeight) * 0.9, cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
        const right = [cy, 0, -sy], up = [-Math.sin(this.pitch) * sy, Math.cos(this.pitch), -Math.sin(this.pitch) * cy];
        for (let i = 0; i < 3; i++) this.target[i] += (-dx * right[i] + dy * up[i]) * s;
        this.draw();
    }

    draw() { if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.paint(); }); }
    private paint() {
        const gl = this.gl, cv = this.canvas, dpr = Math.min(devicePixelRatio || 1, 2);
        const W = Math.max(1, Math.round(cv.clientWidth * dpr)), H = Math.max(1, Math.round(cv.clientHeight * dpr));
        if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
        gl.viewport(0, 0, W, H);
        gl.clearColor(0.043, 0.051, 0.067, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        if (!this.g) return;
        const t = this.target, cp = Math.cos(this.pitch);
        const eye = [t[0] + this.dist * cp * Math.sin(this.yaw), t[1] + this.dist * Math.sin(this.pitch), t[2] + this.dist * cp * Math.cos(this.yaw)];
        const mvp = mul(persp(0.8, W / H, Math.max(0.1, this.dist / 200), this.dist * 6 + 400), lookAt(eye, t));
        gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); gl.frontFace(gl.CCW);
        if (this.grid && this.lcount) {
            gl.useProgram(this.lprog); gl.uniformMatrix4fv(gl.getUniformLocation(this.lprog, 'uMvp'), false, mvp);
            gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
            gl.bindVertexArray(this.lvao); gl.drawArrays(gl.LINES, 0, this.lcount);
            gl.depthMask(true); gl.disable(gl.BLEND);
        }
        gl.useProgram(this.prog);
        const u = (n: string) => gl.getUniformLocation(this.prog, n);
        gl.uniformMatrix4fv(u('uMvp'), false, mvp);
        gl.uniform1f(u('uCut'), this.above === 'show' ? 1e6 : this.layer); gl.uniform1f(u('uHi'), this.g.h > 1 ? this.layer : -10);
        gl.uniform1f(u('uEdges'), this.grid ? 1 : 0);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.tex); gl.uniform1i(u('uTex'), 0);
        gl.bindVertexArray(this.vao);
        gl.uniform1i(u('uPass'), 0);
        gl.drawElements(gl.TRIANGLES, this.count, gl.UNSIGNED_INT, 0);
        if (this.above === 'ghost') {
            gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
            gl.uniform1i(u('uPass'), 1);
            gl.drawElements(gl.TRIANGLES, this.count, gl.UNSIGNED_INT, 0);
            gl.depthMask(true); gl.disable(gl.BLEND);
        }
        gl.bindVertexArray(null);
    }
}
