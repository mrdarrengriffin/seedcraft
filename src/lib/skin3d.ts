// src/lib/skin3d.ts — a small WebGL2 player model: the skin's two layers (classic 4 px or slim 3 px arms), a cape and an
// elytra (both from the cape image), drag to turn, a few poses. No libraries. The skin and cape images come from the caller
// (loaded in the visitor's browser from textures.minecraft.net with crossorigin, or from a file they picked).
//
// Model space: 1 unit = 1 skin pixel, feet at y = 0, the player faces +z, their right arm is at -x.
// Boxes are textured the game's way: a box at (u, v) of size (w, h, d) has top and bottom in the row above, then right side,
// front, left side, back.

export type Pose = 'stand' | 'walk' | 'run' | 'wave' | 'crouch';
type V3 = [number, number, number];
interface Part { pivot: V3; rot: V3; verts: Float32Array; tex: 'skin' | 'cape'; count: number; buf?: WebGLBuffer; vao?: WebGLVertexArrayObject; outer: boolean; show: () => boolean; offset?: V3 }

const VS = `#version 300 es
layout(location=0) in vec3 p; layout(location=1) in vec2 uv; layout(location=2) in float shade;
uniform mat4 mvp; uniform mat4 model; out vec2 vUv; out float vShade;
void main() { vUv = uv; vShade = shade; gl_Position = mvp * model * vec4(p, 1.0); }`;
const FS = `#version 300 es
precision mediump float; in vec2 vUv; in float vShade; uniform sampler2D tex; uniform bool outer; out vec4 o;
void main() { vec4 c = texture(tex, vUv); if (outer && c.a < 0.5) discard; o = vec4(c.rgb * vShade, 1.0); }`;

// ---- tiny matrix helpers (column-major) ----
type M = Float32Array;
const ident = (): M => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
function mul(a: M, b: M): M {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; }
    return o;
}
const trans = (x: number, y: number, z: number): M => { const m = ident(); m[12] = x; m[13] = y; m[14] = z; return m; };
function rotX(a: number): M { const m = ident(), c = Math.cos(a), s = Math.sin(a); m[5] = c; m[6] = s; m[9] = -s; m[10] = c; return m; }
function rotY(a: number): M { const m = ident(), c = Math.cos(a), s = Math.sin(a); m[0] = c; m[2] = -s; m[8] = s; m[10] = c; return m; }
function rotZ(a: number): M { const m = ident(), c = Math.cos(a), s = Math.sin(a); m[0] = c; m[1] = s; m[4] = -s; m[5] = c; return m; }
function persp(fov: number, asp: number, n: number, f: number): M {
    const t = 1 / Math.tan(fov / 2), m = new Float32Array(16);
    m[0] = t / asp; m[5] = t; m[10] = (f + n) / (n - f); m[11] = -1; m[14] = 2 * f * n / (n - f); return m;
}

/** A box's 6 faces as triangles: [x y z u v shade]×36. Box from `a` to `b` (inflated by `inf`), texture at (u, v) with size
 *  (w, h, d) on a `tw`×`th` texture. `mirror` flips it left-right (the game's mirrored parts). */
function box(a: V3, b: V3, u: number, v: number, w: number, h: number, d: number, tw: number, th: number, inf = 0, mirror = false): number[] {
    const [x0, y0, z0] = [a[0] - inf, a[1] - inf, a[2] - inf], [x1, y1, z1] = [b[0] + inf, b[1] + inf, b[2] + inf];
    // each face: corners top-left, top-right, bottom-right, bottom-left as seen from outside; its texture rectangle; shade
    const faces: [V3[], number[], number][] = [
        [[[x0, y1, z1], [x1, y1, z1], [x1, y0, z1], [x0, y0, z1]], [u + d, v + d, w, h], 1.0],           // front (+z)
        [[[x1, y1, z0], [x0, y1, z0], [x0, y0, z0], [x1, y0, z0]], [u + 2 * d + w, v + d, w, h], 0.8],   // back
        [[[x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [x0, y0, z0]], [u, v + d, d, h], 0.86],             // right side (-x)
        [[[x1, y1, z1], [x1, y1, z0], [x1, y0, z0], [x1, y0, z1]], [u + d + w, v + d, d, h], 0.86],     // left side (+x)
        [[[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], [u + d, v, w, d], 1.05],             // top
        [[[x0, y0, z1], [x1, y0, z1], [x1, y0, z0], [x0, y0, z0]], [u + d + w, v, w, d], 0.7],          // bottom
    ];
    if (mirror) { const t = faces[2][1]; faces[2][1] = faces[3][1]; faces[3][1] = t; }
    const out: number[] = [];
    for (const [c, [fu, fv, fw, fh], sh] of faces) {
        let [l, r] = [fu / tw, (fu + fw) / tw];
        if (mirror) [l, r] = [r, l];
        const t = fv / th, bt = (fv + fh) / th;
        const uv = [[l, t], [r, t], [r, bt], [l, bt]];
        for (const i of [0, 1, 2, 0, 2, 3]) {
            const p = c[i];
            out.push(mirror ? -p[0] : p[0], p[1], p[2], uv[i][0], uv[i][1], sh);
        }
    }
    return out;
}

export interface Options { slim: boolean; outer: boolean; cape: boolean; elytra: boolean; pose: Pose; spin: boolean }

export class SkinViewer {
    readonly canvas: HTMLCanvasElement;
    private gl: WebGL2RenderingContext;
    private prog: WebGLProgram;
    private parts: Part[] = [];
    private skinTex: WebGLTexture | null = null;
    /** The skin as the model uses it (64×64, legacy skins converted). */
    skinCanvas: HTMLCanvasElement | null = null;
    private capeTex: WebGLTexture | null = null;
    opts: Options = {slim: false, outer: true, cape: true, elytra: false, pose: 'stand', spin: false};
    yaw = -0.45; pitch = 0.12; zoom = 1;
    private t0 = performance.now();
    private raf = 0;
    private dirty = true;
    private visible = true;
    private loc: Record<string, WebGLUniformLocation | null> = {};

    constructor(canvas: HTMLCanvasElement) {
        this.canvas = canvas;
        const gl = canvas.getContext('webgl2', {antialias: true, alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true});
        if (!gl) throw new Error('WebGL 2 is not available');
        this.gl = gl;
        const sh = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader'); return s; };
        const p = gl.createProgram()!;
        gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
        this.prog = p;
        for (const n of ['mvp', 'model', 'tex', 'outer']) this.loc[n] = gl.getUniformLocation(p, n);
        this.build();
        this.bindInput();
        new ResizeObserver(() => this.invalidate()).observe(canvas);
        new IntersectionObserver(([e]) => { this.visible = e.isIntersecting; }).observe(canvas);
        this.loop();
    }

    set(o: Partial<Options>) {
        const rebuild = o.slim !== undefined && o.slim !== this.opts.slim;
        Object.assign(this.opts, o);
        if (rebuild) this.build();
        this.invalidate();
    }

    invalidate() { this.dirty = true; }

    /** The skin image: 64×64, or a legacy 64×32 (converted as the game does). */
    setSkin(img: TexImageSource & {width: number; height: number}) {
        const c = document.createElement('canvas'); c.width = 64; c.height = 64;
        const x = c.getContext('2d')!;
        const legacy = img.height * 2 === img.width;
        x.drawImage(img as CanvasImageSource, 0, 0, 64, legacy ? 32 : 64);
        if (legacy) {   // copy the right arm and leg to the left ones, mirrored
            const copy = (sx: number, sy: number, w: number, h: number, dx: number, dy: number) => {
                const d = x.getImageData(sx, sy, w, h), o = x.createImageData(w, h);
                for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) for (let k = 0; k < 4; k++) o.data[(yy * w + xx) * 4 + k] = d.data[(yy * w + (w - 1 - xx)) * 4 + k];
                x.putImageData(o, dx, dy);
            };
            for (const [ox, dx] of [[0, 16], [40, 32]] as const) {   // leg (0,16) → (16,48); arm (40,16) → (32,48)
                copy(ox + 4, 16, 4, 4, dx + 4, 48); copy(ox + 8, 16, 4, 4, dx + 8, 48);
                copy(ox + 0, 20, 4, 12, dx + 8, 52); copy(ox + 4, 20, 4, 12, dx + 4, 52); copy(ox + 8, 20, 4, 12, dx + 0, 52); copy(ox + 12, 20, 4, 12, dx + 12, 52);
            }
        }
        // the game's "Notch hack" for old skins: a hat layer with no transparent pixel at all is treated as empty
        if (legacy) {
            const hat = x.getImageData(32, 0, 32, 16);
            let opaque = true;
            for (let i = 3; i < hat.data.length; i += 4) if (hat.data[i] < 128) { opaque = false; break; }
            if (opaque) x.clearRect(32, 0, 32, 16);
        }
        this.skinCanvas = c;
        this.skinTex = this.texture(c, this.skinTex);
        this.invalidate();
    }

    setCape(img: (TexImageSource & {width: number; height: number}) | null) {
        if (!img) { if (this.capeTex) this.gl.deleteTexture(this.capeTex); this.capeTex = null; this.invalidate(); return; }
        this.capeTex = this.texture(img, this.capeTex);
        this.build();
        this.invalidate();
    }
    get hasCape() { return !!this.capeTex; }

    private texture(src: TexImageSource, old: WebGLTexture | null) {
        const gl = this.gl, t = old ?? gl.createTexture()!;
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return t;
    }

    private build() {
        const gl = this.gl;
        for (const p of this.parts) { if (p.buf) gl.deleteBuffer(p.buf); if (p.vao) gl.deleteVertexArray(p.vao); }
        this.parts = [];
        const aw = this.opts.slim ? 3 : 4;
        const add = (pivot: V3, inner: number[], outer: number[] | null, tex: Part['tex'] = 'skin', show: () => boolean = () => true) => {
            this.parts.push(this.part(pivot, inner, tex, false, show));
            if (outer) this.parts.push(this.part(pivot, outer, tex, true, () => this.opts.outer && show()));
        };
        const S = 64;
        // head, body: local to the pivot
        add([0, 24, 0], box([-4, 0, -4], [4, 8, 4], 0, 0, 8, 8, 8, S, S), box([-4, 0, -4], [4, 8, 4], 32, 0, 8, 8, 8, S, S, 0.5));
        add([0, 24, 0], box([-4, -12, -2], [4, 0, 2], 16, 16, 8, 12, 4, S, S), box([-4, -12, -2], [4, 0, 2], 16, 32, 8, 12, 4, S, S, 0.25));
        // right arm (-x) and left arm
        add([-5, 22, 0], box([-aw + 1, -12, -2], [1, 0, 2], 40, 16, aw, 12, 4, S, S), box([-aw + 1, -12, -2], [1, 0, 2], 40, 32, aw, 12, 4, S, S, 0.25));
        add([5, 22, 0], box([-1, -12, -2], [aw - 1, 0, 2], 32, 48, aw, 12, 4, S, S), box([-1, -12, -2], [aw - 1, 0, 2], 48, 48, aw, 12, 4, S, S, 0.25));
        // legs
        add([-1.9, 12, 0], box([-2.1, -12, -2], [1.9, 0, 2], 0, 16, 4, 12, 4, S, S), box([-2.1, -12, -2], [1.9, 0, 2], 0, 32, 4, 12, 4, S, S, 0.25));
        add([1.9, 12, 0], box([-1.9, -12, -2], [2.1, 0, 2], 16, 48, 4, 12, 4, S, S), box([-1.9, -12, -2], [2.1, 0, 2], 0, 48, 4, 12, 4, S, S, 0.25));
        // cape: (0, 0) 10×16×1 on a 64×32 texture; its "front" faces backwards
        const capeBox = box([-5, -16, 0], [5, 0, 1], 0, 0, 10, 16, 1, 64, 32).map((v, i) => {
            const k = i % 6;   // turn it round: x → -x, z → -z
            return k === 0 || k === 2 ? -v : v;
        });
        add([0, 24, -2], capeBox, null, 'cape', () => this.opts.cape && !this.opts.elytra && this.hasCape);
        // elytra: (22, 0) 10×20×2 per wing, the right wing mirrored
        const wing = (mirror: boolean) => box([-10, -20, 0], [0, 0, 2], 22, 0, 10, 20, 2, 64, 32, 0, mirror);
        const flip = (a: number[]) => a.map((v, i) => i % 6 === 2 ? -v : v);   // outer side faces backwards
        add([5, 24, -2], flip(wing(false)), null, 'cape', () => this.opts.elytra && this.hasCape);
        add([-5, 24, -2], flip(wing(true)), null, 'cape', () => this.opts.elytra && this.hasCape);
    }

    private part(pivot: V3, data: number[], tex: Part['tex'], outer: boolean, show: () => boolean): Part {
        const gl = this.gl, verts = new Float32Array(data);
        const vao = gl.createVertexArray()!, buf = gl.createBuffer()!;
        gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
        gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 24, 12);
        gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 24, 20);
        gl.bindVertexArray(null);
        return {pivot, rot: [0, 0, 0], verts, tex, count: verts.length / 6, buf, vao, outer, show};
    }

    /** Joint rotations (x, y, z radians; +x swings a part's lower end backwards) and offsets for the pose at time t (s).
     *  Joints: head, body, right arm, left arm, right leg, left leg, cape, left wing, right wing. */
    private posed(t: number): {rot: V3; off: V3}[] {
        const P = this.opts.pose, breathe = Math.sin(t * 1.6) * 0.04;
        let head: V3 = [Math.sin(t * 0.7) * 0.04, Math.sin(t * 0.5) * 0.15, 0], body: V3 = [0, 0, 0];
        let ra: V3 = [0, 0, -0.06 - breathe], la: V3 = [0, 0, 0.06 + breathe], rl: V3 = [0, 0, 0], ll: V3 = [0, 0, 0], cape: V3 = [0.12 + breathe, 0, 0];
        let upper: V3 = [0, 0, 0], legs: V3 = [0, 0, 0], back: V3 = [0, 0, 0];
        if (P === 'walk' || P === 'run') {
            const run = P === 'run', sw = Math.sin(t * (run ? 11 : 6.5)) * (run ? 1.1 : 0.6);
            ra = [sw, 0, -0.05]; la = [-sw, 0, 0.05]; rl = [-sw, 0, 0]; ll = [sw, 0, 0];
            cape = [run ? 0.9 + Math.sin(t * 22) * 0.06 : 0.3 + Math.abs(sw) * 0.25, 0, 0];
            head = [run ? -0.08 : 0, 0, 0];
        } else if (P === 'wave') {
            ra = [-2.85 + Math.sin(t * 2) * 0.05, 0, -0.3 - Math.sin(t * 6) * 0.35]; head = [0.05, -0.25, -0.05];
        } else if (P === 'crouch') {   // as the game's sneaking: the body leans 0.5 rad, the upper body drops 3.2 px, the legs move back
            body = [0.5, 0, 0]; ra = [0.4, 0, -0.05]; la = [0.4, 0, 0.05]; head = [0.15, 0, 0]; cape = [0.85, 0, 0];
            upper = [0, -3.2, 0]; legs = [0, 0, -4]; back = [0, -3.2, 0];
        }
        const wing = 0.2;
        return [{rot: head, off: upper}, {rot: body, off: upper}, {rot: ra, off: upper}, {rot: la, off: upper}, {rot: rl, off: legs}, {rot: ll, off: legs},
            {rot: cape, off: back}, {rot: [wing, 0, wing], off: back}, {rot: [wing, 0, -wing], off: back}];
    }

    private bindInput() {
        const c = this.canvas;
        let drag: {x: number; y: number; yaw: number; pitch: number} | null = null;
        c.addEventListener('pointerdown', e => { drag = {x: e.clientX, y: e.clientY, yaw: this.yaw, pitch: this.pitch}; c.setPointerCapture(e.pointerId); this.opts.spin = false; c.dispatchEvent(new CustomEvent('spinchange')); });
        c.addEventListener('pointermove', e => {
            if (!drag) return;
            this.yaw = drag.yaw + (e.clientX - drag.x) * 0.012;
            this.pitch = Math.max(-1.2, Math.min(1.2, drag.pitch + (e.clientY - drag.y) * 0.008));
            this.invalidate();
        });
        const end = () => { drag = null; };
        c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end);
        c.addEventListener('wheel', e => { e.preventDefault(); this.zoom = Math.max(0.6, Math.min(2.2, this.zoom * Math.exp(-e.deltaY * 0.001))); this.invalidate(); }, {passive: false});
        c.addEventListener('keydown', e => {
            const k = e.key;
            if (k === 'ArrowLeft') this.yaw -= 0.2; else if (k === 'ArrowRight') this.yaw += 0.2;
            else if (k === 'ArrowUp') this.pitch = Math.max(-1.2, this.pitch - 0.15); else if (k === 'ArrowDown') this.pitch = Math.min(1.2, this.pitch + 0.15);
            else if (k === '+' || k === '=') this.zoom = Math.min(2.2, this.zoom * 1.1); else if (k === '-') this.zoom = Math.max(0.6, this.zoom / 1.1);
            else return;
            e.preventDefault(); this.invalidate();
        });
    }

    private loop() {
        const frame = () => {
            this.raf = requestAnimationFrame(frame);
            if (this.visible) this.draw();   // every pose moves a little (breathing), so draw each frame while on screen
        };
        this.raf = requestAnimationFrame(frame);
    }

    destroy() { cancelAnimationFrame(this.raf); }

    /** Draw one frame now (also used for the PNG download). */
    draw() {
        this.dirty = false;
        const gl = this.gl, c = this.canvas, dpr = Math.min(2, devicePixelRatio || 1);
        const w = Math.max(1, Math.round(c.clientWidth * dpr)), h = Math.max(1, Math.round(c.clientHeight * dpr));
        if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
        const t = (performance.now() - this.t0) / 1000;
        if (this.opts.spin) this.yaw += 0.008;
        gl.viewport(0, 0, w, h);
        gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        if (!this.skinTex) return;
        gl.enable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
        gl.useProgram(this.prog);
        const dist = 68 / this.zoom;
        const view = mul(trans(0, 0, -dist), mul(rotX(this.pitch), mul(rotY(this.yaw), trans(0, -16, 0))));
        const mvp = mul(persp(0.62, w / h, 1, 400), view);
        gl.uniformMatrix4fv(this.loc.mvp, false, mvp);
        gl.uniform1i(this.loc.tex, 0);
        gl.activeTexture(gl.TEXTURE0);
        const pose = this.posed(t);
        // each skin part has two entries (inner, outer); cape and wings have one
        const jointOf = [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 7, 8];
        // inner parts first, then outer layers (their transparent pixels are discarded)
        const order = [...this.parts.keys()].sort((a, b) => Number(this.parts[a].outer) - Number(this.parts[b].outer));
        for (const i of order) {
            const p = this.parts[i];
            if (!p.show()) continue;
            const tex = p.tex === 'skin' ? this.skinTex : this.capeTex;
            if (!tex) continue;
            const j = pose[jointOf[i]], [rx, ry, rz] = j.rot;
            const model = mul(trans(p.pivot[0] + j.off[0], p.pivot[1] + j.off[1], p.pivot[2] + j.off[2]), mul(rotY(ry), mul(rotX(rx), rotZ(rz))));
            gl.uniformMatrix4fv(this.loc.model, false, model);
            gl.uniform1i(this.loc.outer, p.outer || p.tex === 'cape' ? 1 : 0);
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.bindVertexArray(p.vao!);
            gl.drawArrays(gl.TRIANGLES, 0, p.count);
        }
        gl.bindVertexArray(null);
    }
}
