// src/lib/skin3d.ts — a small WebGL2 player model: the skin's two layers (classic 4 px or slim 3 px arms), a cape and an
// elytra (from the cape image, or the game's own elytra texture when the caller has one), orbit / zoom / pan with a mouse,
// touch (one finger turns, two pinch and pan) or the keyboard, poses, and a PNG snapshot at any size. No libraries. The
// images come from the caller (loaded in the visitor's browser from textures.minecraft.net with crossorigin, from Mojang's
// jar, or from a file they picked). Used by the Player lookup (/player/) and the 3D skin viewer (/skin/).
//
// Model space: 1 unit = 1 skin pixel, feet at y = 0, the player faces +z, their right arm is at -x.
// Boxes are textured the game's way: a box at (u, v) of size (w, h, d) has top and bottom in the row above, then right side,
// front, left side, back.

export type Pose = 'stand' | 'walk' | 'run' | 'wave' | 'crouch' | 'sit' | 'fly' | 'swim';
export type PartName = 'head' | 'body' | 'rightArm' | 'leftArm' | 'rightLeg' | 'leftLeg';
type V3 = [number, number, number];
interface Part { pivot: V3; joint: number; zyx?: boolean; tex: 'skin' | 'cape' | 'wing'; count: number; buf: WebGLBuffer; vao: WebGLVertexArrayObject; outer: boolean; show: () => boolean }

/** Where each body part sits on a 64×64 skin: the inner box at `inner`, its second layer at `outer`, size (w, h, d).
 *  Shared by the 3D model and the skin viewer's labelled 2D layout. */
export interface PartUV { name: PartName; label: string; outerLabel: string; inner: [number, number]; outer: [number, number]; size: V3 }
export function skinParts(slim: boolean): PartUV[] {
    const aw = slim ? 3 : 4;
    return [
        {name: 'head', label: 'Head', outerLabel: 'Hat', inner: [0, 0], outer: [32, 0], size: [8, 8, 8]},
        {name: 'body', label: 'Body', outerLabel: 'Jacket', inner: [16, 16], outer: [16, 32], size: [8, 12, 4]},
        {name: 'rightArm', label: 'Right arm', outerLabel: 'Right sleeve', inner: [40, 16], outer: [40, 32], size: [aw, 12, 4]},
        {name: 'leftArm', label: 'Left arm', outerLabel: 'Left sleeve', inner: [32, 48], outer: [48, 48], size: [aw, 12, 4]},
        {name: 'rightLeg', label: 'Right leg', outerLabel: 'Right trouser leg', inner: [0, 16], outer: [0, 32], size: [4, 12, 4]},
        {name: 'leftLeg', label: 'Left leg', outerLabel: 'Left trouser leg', inner: [16, 48], outer: [0, 48], size: [4, 12, 4]},
    ];
}
/** A box's six faces on the texture: [face, u, v, w, h]. "Right" is the wearer's right (the model's -x side). */
export function boxFaces(u: number, v: number, w: number, h: number, d: number): [string, number, number, number, number][] {
    return [['top', u + d, v, w, d], ['bottom', u + d + w, v, w, d], ['right', u, v + d, d, h], ['front', u + d, v + d, w, h],
        ['left', u + d + w, v + d, d, h], ['back', u + 2 * d + w, v + d, w, h]];
}

/** A legacy 64×32 skin's RGBA pixels laid out as the game converts them on loading: 64×64, the bottom half empty, the right arm
 *  and leg copied mirrored onto the left ones, then the "Notch hack": if nothing in the right half of the old file (x 32–63,
 *  y 0–31: the hat, and the arm with the space beside it) is even half transparent, that whole area is made transparent, so an
 *  old skin painted solid there gets no hat. Fully transparent pixels keep their colour, as in the game. */
export function convertLegacySkin(src: Uint8ClampedArray): Uint8ClampedArray {
    const out = new Uint8ClampedArray(64 * 64 * 4);
    out.set(src.subarray(0, 64 * 32 * 4));
    const copyMirrored = (sx: number, sy: number, w: number, h: number, dx: number, dy: number) => {
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            const s = ((sy + y) * 64 + sx + w - 1 - x) * 4, d = ((dy + y) * 64 + dx + x) * 4;
            for (let k = 0; k < 4; k++) out[d + k] = out[s + k];
        }
    };
    for (const [ox, dx] of [[0, 16], [40, 32]] as const) {   // leg (0,16) → (16,48); arm (40,16) → (32,48)
        copyMirrored(ox + 4, 16, 4, 4, dx + 4, 48); copyMirrored(ox + 8, 16, 4, 4, dx + 8, 48);
        copyMirrored(ox + 0, 20, 4, 12, dx + 8, 52); copyMirrored(ox + 4, 20, 4, 12, dx + 4, 52);
        copyMirrored(ox + 8, 20, 4, 12, dx + 0, 52); copyMirrored(ox + 12, 20, 4, 12, dx + 12, 52);
    }
    let solid = true;
    for (let y = 0; y < 32 && solid; y++) for (let x = 32; x < 64; x++) if (out[(y * 64 + x) * 4 + 3] < 128) { solid = false; break; }
    if (solid) for (let y = 0; y < 32; y++) for (let x = 32; x < 64; x++) out[(y * 64 + x) * 4 + 3] = 0;
    return out;
}

/** The areas of a 64×64 skin the game makes fully opaque on loading (every skin, new or old): the head, the right leg, body and
 *  right arm, and the left leg and arm, i.e. every inner part, keeping each pixel's colour. Only the second layer can be
 *  see-through. In place; returns `px`. */
export function opaqueInnerLayer(px: Uint8ClampedArray): Uint8ClampedArray {
    for (const [x0, y0, x1, y1] of [[0, 0, 32, 16], [0, 16, 64, 32], [16, 48, 48, 64]])
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) px[(y * 64 + x) * 4 + 3] = 255;
    return px;
}

let decoder: WebGL2RenderingContext | null | undefined;
/** The image's RGBA exactly as stored: through WebGL, as a 2D canvas keeps colours premultiplied and so loses the colour of
 *  fully transparent pixels (which the game shows where it makes a pixel opaque). An ImageBitmap must have been made with
 *  premultiplyAlpha: 'none'. Null if WebGL can't do it. */
function rawPixels(img: TexImageSource, w: number, h: number): Uint8ClampedArray | null {
    try {
        if (decoder === undefined) decoder = document.createElement('canvas').getContext('webgl2');
        const gl = decoder;
        if (!gl) return null;
        const t = gl.createTexture(), fb = gl.createFramebuffer();
        try {
            gl.bindTexture(gl.TEXTURE_2D, t);
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
            gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
            gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
            gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
            const out = new Uint8ClampedArray(w * h * 4);
            gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, out);   // row 0 is the image's top row (no flip on upload)
            return gl.getError() === gl.NO_ERROR ? out : null;
        } finally { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(fb); gl.deleteTexture(t); }
    } catch { return null; }
}

/** For each canvas normaliseSkin made: its pixels with their true colours, and what was drawn on the canvas, so the viewer can
 *  tell which pixels were painted over since. */
const originals = new WeakMap<HTMLCanvasElement, {raw: Uint8ClampedArray; drawn: Uint8ClampedArray}>();

/** The skin as the game reads it: 64×64, with a legacy 64×32 skin converted (convertLegacySkin). The canvas is the skin file
 *  as the player made it (saved as is by the skin viewer); the viewer makes the inner layer opaque when it draws it. */
export function normaliseSkin(img: CanvasImageSource & {width: number; height: number}): HTMLCanvasElement {
    const c = document.createElement('canvas'); c.width = 64; c.height = 64;
    const x = c.getContext('2d', {willReadFrequently: true})!;
    const legacy = img.height * 2 === img.width, h = legacy ? 32 : 64;
    let px = img.width === 64 ? rawPixels(img as TexImageSource, 64, h) : null;
    if (!px) {   // no WebGL: through a 2D canvas (transparent pixels then come out black)
        x.drawImage(img, 0, 0, 64, h);
        px = x.getImageData(0, 0, 64, h).data;
    }
    if (legacy) px = convertLegacySkin(px);
    x.clearRect(0, 0, 64, 64);
    x.putImageData(new ImageData(new Uint8ClampedArray(px), 64, 64), 0, 0);
    originals.set(c, {raw: px, drawn: x.getImageData(0, 0, 64, 64).data});
    return c;
}

/** The skin canvas's pixels as the model is drawn with them: true colours where nothing was painted since normaliseSkin, and
 *  the inner layer made opaque as the game does. */
function skinPixels(c: HTMLCanvasElement): Uint8ClampedArray {
    const px = c.getContext('2d', {willReadFrequently: true})!.getImageData(0, 0, 64, 64).data, o = originals.get(c);
    if (o) for (let i = 0; i < px.length; i += 4)
        if (px[i] === o.drawn[i] && px[i + 1] === o.drawn[i + 1] && px[i + 2] === o.drawn[i + 2] && px[i + 3] === o.drawn[i + 3])
            for (let k = 0; k < 4; k++) px[i + k] = o.raw[i + k];
    return opaqueInnerLayer(px);
}

// The texture position is interpolated at the centroid: with multisampling, a pixel only partly covered by a face otherwise
// takes it at the pixel's centre, which can lie off the face; for a face seen nearly edge-on (the hat's sides, the bottoms of
// the hat and sleeves) that lands far outside the face's texture rectangle, on another part's pixels, and showed as dashed
// lines floating beside the head and level with the shoulders (#62). Full precision, so the 0.01 px inset in box() holds.
// Drawn as the game draws a player: the skin's second layer cuts out pixels under 10% opacity and blends the rest; the inner
// layer is opaque (see skinPixels); the cape is solid; the elytra cuts out under 10%. No face culling, as in the game.
const VS = `#version 300 es
layout(location=0) in vec3 p; layout(location=1) in vec2 uv; layout(location=2) in float shade;
uniform mat4 mvp; uniform mat4 model; centroid out vec2 vUv; out float vShade;
void main() { vUv = uv; vShade = shade; gl_Position = mvp * model * vec4(p, 1.0); }`;
const FS = `#version 300 es
precision highp float; centroid in vec2 vUv; in float vShade; uniform sampler2D tex; uniform float cutout; uniform bool blend; out vec4 o;
void main() {
    vec4 c = texture(tex, vUv);
    if (c.a < cutout) discard;
    float a = blend ? c.a : 1.0;
    o = vec4(c.rgb * vShade * a, a);
}`;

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
const rotYXZ = (r: V3) => mul(rotY(r[1]), mul(rotX(r[0]), rotZ(r[2])));
const rotZYX = (r: V3) => mul(rotZ(r[2]), mul(rotY(r[1]), rotX(r[0])));   // x first, then y, then z (the game's own order)
function persp(fov: number, asp: number, n: number, f: number): M {
    const t = 1 / Math.tan(fov / 2), m = new Float32Array(16);
    m[0] = t / asp; m[5] = t; m[10] = (f + n) / (n - f); m[11] = -1; m[14] = 2 * f * n / (n - f); return m;
}

/** A box's 6 faces as triangles: [x y z u v shade]×36. Box from `a` to `b` (inflated by `inf`), texture at (u, v) with size
 *  (w, h, d) on a `tw`×`th` texture. `mirror` flips its texture left-right as the game's mirrored parts do: every face's
 *  picture reversed and the two side pictures swapped (the box itself stays where `a` and `b` put it). */
export function box(a: V3, b: V3, u: number, v: number, w: number, h: number, d: number, tw: number, th: number, inf = 0, mirror = false): number[] {
    const [x0, y0, z0] = [a[0] - inf, a[1] - inf, a[2] - inf], [x1, y1, z1] = [b[0] + inf, b[1] + inf, b[2] + inf];
    // each face: corners top-left, top-right, bottom-right, bottom-left as seen from outside; its texture rectangle; shade
    const faces: [V3[], number[], number][] = [
        [[[x0, y1, z1], [x1, y1, z1], [x1, y0, z1], [x0, y0, z1]], [u + d, v + d, w, h], 1.0],           // front (+z)
        [[[x1, y1, z0], [x0, y1, z0], [x0, y0, z0], [x1, y0, z0]], [u + 2 * d + w, v + d, w, h], 0.8],   // back
        [[[x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [x0, y0, z0]], [u, v + d, d, h], 0.86],             // right side (-x)
        [[[x1, y1, z1], [x1, y1, z0], [x1, y0, z0], [x1, y0, z1]], [u + d + w, v + d, d, h], 0.86],     // left side (+x)
        [[[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], [u + d, v, w, d], 1.05],             // top
        // bottom: the game lays its texture with the top row at the back (ModelPart.Cube: the bottom polygon's v runs from the
        // front edge to the back the other way to the top's), so it isn't simply the top face's layout seen from below
        [[[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [u + d + w, v, w, d], 0.7],
    ];
    if (mirror) { const t = faces[2][1]; faces[2][1] = faces[3][1]; faces[3][1] = t; }
    const out: number[] = [];
    // each face's texture rectangle pulled in by a hundredth of a pixel: at a face's very edge the GPU can otherwise sample the
    // neighbouring pixel in the skin file (another part's), which shows as thin wrong-coloured lines along the edges (#62)
    const ix = 0.01 / tw, iy = 0.01 / th;
    for (const [c, [fu, fv, fw, fh], sh] of faces) {
        let [l, r] = [fu / tw + ix, (fu + fw) / tw - ix];
        if (mirror) [l, r] = [r, l];
        const t = fv / th + iy, bt = (fv + fh) / th - iy;
        const uv = [[l, t], [r, t], [r, bt], [l, bt]];
        for (const i of [0, 1, 2, 0, 2, 3]) {
            const p = c[i];
            out.push(p[0], p[1], p[2], uv[i][0], uv[i][1], sh);
        }
    }
    return out;
}

export type Layers = Record<PartName, boolean>;
export interface Options {
    slim: boolean;
    /** the second layer as a whole; `layers` turns it off part by part */
    outer: boolean; layers: Layers;
    cape: boolean; elytra: boolean; pose: Pose; spin: boolean;
    /** false freezes the pose where it is (and the view only redraws when something changes) */
    animate: boolean;
}
const ZOOM_MIN = 0.5, ZOOM_MAX = 4;

export class SkinViewer {
    readonly canvas: HTMLCanvasElement;
    private gl: WebGL2RenderingContext;
    private prog: WebGLProgram;
    private parts: Part[] = [];
    private skinTex: WebGLTexture | null = null;
    /** The skin as the model uses it (64×64, legacy skins converted). Edit it and call refreshSkin() to see the change. */
    skinCanvas: HTMLCanvasElement | null = null;
    private capeTex: WebGLTexture | null = null;
    private wingTex: WebGLTexture | null = null;
    opts: Options = {slim: false, outer: true, layers: {head: true, body: true, rightArm: true, leftArm: true, rightLeg: true, leftLeg: true},
        cape: true, elytra: false, pose: 'stand', spin: false, animate: true};
    yaw = -0.45; pitch = 0.12; zoom = 1; panX = 0; panY = 0;
    private t = 0;
    private last = performance.now();
    private raf = 0;
    private dirty = true;
    private visible = true;
    private size: [number, number] | null = null;   // a fixed drawing-buffer size (snapshot), else the element's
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
        for (const n of ['mvp', 'model', 'tex', 'cutout', 'blend']) this.loc[n] = gl.getUniformLocation(p, n);
        this.build();
        this.bindInput();
        new ResizeObserver(() => this.invalidate()).observe(canvas);
        new IntersectionObserver(([e]) => { this.visible = e.isIntersecting; }).observe(canvas);
        this.loop();
    }

    set(o: Partial<Options>) {
        const rebuild = o.slim !== undefined && o.slim !== this.opts.slim;
        if (o.layers) o = {...o, layers: {...this.opts.layers, ...o.layers}};
        Object.assign(this.opts, o);
        if (rebuild) this.build();
        this.invalidate();
    }

    invalidate() { this.dirty = true; }

    /** Back to the starting angle, zoom and position. */
    resetView() { this.yaw = -0.45; this.pitch = 0.12; this.zoom = 1; this.panX = this.panY = 0; this.invalidate(); this.emitView(); }

    /** The skin image: 64×64, or a legacy 64×32 (converted as the game does). */
    setSkin(img: CanvasImageSource & {width: number; height: number}) {
        this.skinCanvas = normaliseSkin(img);
        this.refreshSkin();
    }
    /** Upload skinCanvas again after drawing on it. */
    refreshSkin() {
        if (!this.skinCanvas) return;
        this.skinTex = this.texture(skinPixels(this.skinCanvas), this.skinTex);
        this.invalidate();
    }

    setCape(img: (TexImageSource & {width: number; height: number}) | null) {
        if (!img) { if (this.capeTex) this.gl.deleteTexture(this.capeTex); this.capeTex = null; this.invalidate(); return; }
        this.capeTex = this.texture(img, this.capeTex);
        this.invalidate();
    }
    get hasCape() { return !!this.capeTex; }
    /** The elytra's own texture (the game's entity/equipment/wings/elytra.png, 64×32), used when there's no cape. */
    setElytraTexture(img: TexImageSource | null) {
        if (!img) { if (this.wingTex) this.gl.deleteTexture(this.wingTex); this.wingTex = null; this.invalidate(); return; }
        this.wingTex = this.texture(img, this.wingTex);
        this.invalidate();
    }
    get hasWings() { return !!(this.capeTex || this.wingTex); }

    /** A texture from an image, or from a 64×64 skin's RGBA pixels. */
    private texture(src: TexImageSource | Uint8ClampedArray, old: WebGLTexture | null) {
        const gl = this.gl, t = old ?? gl.createTexture()!;
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        if (src instanceof Uint8ClampedArray) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 64, 64, 0, gl.RGBA, gl.UNSIGNED_BYTE, src);
        else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return t;
    }

    private build() {
        const gl = this.gl;
        for (const p of this.parts) { gl.deleteBuffer(p.buf); gl.deleteVertexArray(p.vao); }
        this.parts = [];
        const aw = this.opts.slim ? 3 : 4, S = 64;
        // per part: its joint (see posed()), pivot, and the box relative to the pivot
        const geo: Record<PartName, {joint: number; pivot: V3; a: V3; b: V3; inf: number}> = {
            head: {joint: 0, pivot: [0, 24, 0], a: [-4, 0, -4], b: [4, 8, 4], inf: 0.5},
            body: {joint: 1, pivot: [0, 24, 0], a: [-4, -12, -2], b: [4, 0, 2], inf: 0.25},
            rightArm: {joint: 2, pivot: [-5, 22, 0], a: [-aw + 1, -10, -2], b: [1, 2, 2], inf: 0.25},   // (the shoulder joint is 2 px below the arm's top, as in game)
            leftArm: {joint: 3, pivot: [5, 22, 0], a: [-1, -10, -2], b: [aw - 1, 2, 2], inf: 0.25},
            rightLeg: {joint: 4, pivot: [-1.9, 12, 0], a: [-2.1, -12, -2], b: [1.9, 0, 2], inf: 0.25},
            leftLeg: {joint: 5, pivot: [1.9, 12, 0], a: [-1.9, -12, -2], b: [2.1, 0, 2], inf: 0.25},
        };
        for (const pu of skinParts(this.opts.slim)) {
            const g = geo[pu.name], [w, h, d] = pu.size;
            this.parts.push(this.part(g.pivot, g.joint, box(g.a, g.b, pu.inner[0], pu.inner[1], w, h, d, S, S), 'skin', false, () => true));
            this.parts.push(this.part(g.pivot, g.joint, box(g.a, g.b, pu.outer[0], pu.outer[1], w, h, d, S, S, g.inf), 'skin', true,
                () => this.opts.outer && this.opts.layers[pu.name]));
        }
        // cape: (0, 0) 10×16×1 on a 64×32 texture; its "front" faces backwards
        const capeBox = box([-5, -16, 0], [5, 0, 1], 0, 0, 10, 16, 1, 64, 32).map((v, i) => {
            const k = i % 6;   // turn it round: x → -x, z → -z
            return k === 0 || k === 2 ? -v : v;
        });
        this.parts.push(this.part([0, 24, -2], 6, capeBox, 'cape', false, () => this.opts.cape && !this.wingsShown() && this.hasCape));
        // Elytra, as the game builds it. The game's model space is y down, with the front at -z; here y is up and the front is
        // +z, so a game point (x, y, z) is (x, 24 - y, -z) here (a half turn about x). Its x rotations keep their sign, its y and
        // z rotations change sign, and it applies them x first, then y, then z (zyx below).
        // Each wing is a 10×20×2 box at (22, 0) on a 64×32 texture (the cape's, or the elytra's own), grown by 1 px all round,
        // hanging from a pivot on the shoulder line 5 px out from the middle and 2 px behind the body's centre (the wings layer
        // is drawn 2 px further back). Each box reaches 10 px inwards, so the two cross over the spine; the right wing is the
        // left one mirrored.
        const wing = (a: V3, b: V3, mirror: boolean) => box(a, b, 22, 0, 10, 20, 2, 64, 32, 1, mirror);
        this.parts.push({...this.part([5, 24, -2], 7, wing([-10, -20, -2], [0, 0, 0], false), 'wing', false, () => this.wingsShown()), zyx: true});
        this.parts.push({...this.part([-5, 24, -2], 8, wing([0, -20, -2], [10, 0, 0], true), 'wing', false, () => this.wingsShown()), zyx: true});
        // inner parts first, then the outer layers (blended over them)
        this.parts.sort((a, b) => Number(a.outer) - Number(b.outer));
    }
    private wingsShown() { return this.opts.elytra && this.hasWings; }

    private part(pivot: V3, joint: number, data: number[], tex: Part['tex'], outer: boolean, show: () => boolean): Part {
        const gl = this.gl, verts = new Float32Array(data);
        const vao = gl.createVertexArray()!, buf = gl.createBuffer()!;
        gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
        gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 24, 12);
        gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 24, 20);
        gl.bindVertexArray(null);
        return {pivot, joint, tex, count: verts.length / 6, buf, vao, outer, show};
    }

    /** Joint rotations (x, y, z radians, applied z, x, then y, but x, y, then z for the wings; +x swings a part's lower end
     *  backwards) and offsets for the pose at time t (s), and the whole body's turn about `root.pivot` (lying flat to fly or swim).
     *  Joints: head, body, right arm, left arm, right leg, left leg, cape, left wing, right wing. */
    private posed(t: number): {joints: {rot: V3; off: V3}[]; root: {pivot: V3; rot: V3; off: V3}} {
        const P = this.opts.pose, breathe = Math.sin(t * 1.6) * 0.04;
        let head: V3 = [Math.sin(t * 0.7) * 0.04, Math.sin(t * 0.5) * 0.15, 0], body: V3 = [0, 0, 0];
        let ra: V3 = [0, 0, -0.06 - breathe], la: V3 = [0, 0, 0.06 + breathe], rl: V3 = [0, 0, 0], ll: V3 = [0, 0, 0], cape: V3 = [0.12 + breathe, 0, 0];
        let upper: V3 = [0, 0, 0], legs: V3 = [0, 0, 0], back: V3 = [0, 0, 0];
        // the wings (rotations in this model's terms, applied x, y, then z; see build()): at rest they lean back π/12 and splay
        // out π/12; the right wing is the left one mirrored (y and z negated)
        let wingL: V3 = [Math.PI / 12, 0, Math.PI / 12], wingOff: V3 = [0, 0, 0];
        const root = {pivot: [0, 16, 0] as V3, rot: [0, 0, 0] as V3, off: [0, 0, 0] as V3};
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
            wingL = [2 * Math.PI / 9, -0.0873, Math.PI / 4]; wingOff = [0, -3, 0];   // the game's sneaking wings, 3 px lower
        } else if (P === 'sit') {   // as the game's riding pose: legs forward and splayed by π/10, arms forward
            rl = [-1.4137, 0.3142, 0]; ll = [-1.4137, -0.3142, 0]; ra = [-0.6283, 0, -0.05]; la = [-0.6283, 0, 0.05];
            cape = [0.05, 0, 0]; root.off = [0, -6, 0];
        } else if (P === 'fly') {   // gliding: the body nearly flat, head up to look ahead, wings spread
            const bob = Math.sin(t * 1.4);
            root.rot = [1.35 + bob * 0.04, 0, Math.sin(t * 0.7) * 0.06];
            head = [-1.15, Math.sin(t * 0.5) * 0.1, 0]; ra = [0.12, 0, -0.1]; la = [0.12, 0, 0.1]; rl = [0.05, 0, -0.04]; ll = [0.05, 0, 0.04];
            cape = [0.05 + bob * 0.03, 0, 0];
            // gliding: from the resting angles towards π/9 back and π/2 out (fully spread when level), less when diving
            const level = 0.92 + bob * 0.08, lerp = (a: number, b: number) => a + (b - a) * level;
            wingL = [lerp(Math.PI / 12, Math.PI / 9), 0, lerp(Math.PI / 12, Math.PI / 2)];
        } else if (P === 'swim') {   // the game's swimming pose: flat, head up, a breaststroke and a flutter kick
            const p = (t * 0.9) % 1, s = (1 - Math.cos(p * Math.PI * 2)) / 2, k = Math.sin(t * 9) * 0.3;
            root.rot = [Math.PI / 2, 0, 0];
            head = [-1.25, 0, 0];
            ra = [-Math.PI + Math.PI * s, 0, -0.15 - 1.1 * Math.sin(Math.PI * s)]; la = [ra[0], 0, -ra[2]];
            rl = [k, 0, -0.05]; ll = [-k, 0, 0.05]; cape = [0.05, 0, 0];
        }
        return {root, joints: [{rot: head, off: upper}, {rot: body, off: upper}, {rot: ra, off: upper}, {rot: la, off: upper}, {rot: rl, off: legs},
            {rot: ll, off: legs}, {rot: cape, off: back}, {rot: wingL, off: wingOff}, {rot: [wingL[0], -wingL[1], -wingL[2]], off: wingOff}]};
    }

    private emitView() { this.canvas.dispatchEvent(new CustomEvent('viewchange')); }

    private bindInput() {
        const c = this.canvas;
        // one pointer turns the model (or pans: right / middle button, or Shift); two pointers pinch to zoom and pan together
        const pts = new Map<number, {x: number; y: number}>();
        let mode: 'turn' | 'pan' | 'pinch' | null = null, pinch0 = 0, zoom0 = 1, mid0 = {x: 0, y: 0}, pan0 = {x: 0, y: 0};
        const mid = () => { const a = [...pts.values()]; return {x: (a[0].x + a[1].x) / 2, y: (a[0].y + a[1].y) / 2}; };
        const spread = () => { const a = [...pts.values()]; return Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y); };
        const panScale = () => (68 / this.zoom) * 2 * Math.tan(0.31) / Math.max(1, c.clientHeight);   // px → model units at the target
        c.addEventListener('contextmenu', e => e.preventDefault());
        c.addEventListener('pointerdown', e => {
            pts.set(e.pointerId, {x: e.clientX, y: e.clientY});
            try { c.setPointerCapture(e.pointerId); } catch { /* */ }
            if (this.opts.spin) { this.opts.spin = false; c.dispatchEvent(new CustomEvent('spinchange')); }
            if (pts.size === 2) { mode = 'pinch'; pinch0 = spread(); zoom0 = this.zoom; mid0 = mid(); pan0 = {x: this.panX, y: this.panY}; }
            else if (pts.size === 1) { mode = e.button === 1 || e.button === 2 || e.shiftKey ? 'pan' : 'turn'; mid0 = {x: e.clientX, y: e.clientY}; pan0 = {x: this.panX, y: this.panY}; zoom0 = this.yaw; pinch0 = this.pitch; }
        });
        c.addEventListener('pointermove', e => {
            if (!pts.has(e.pointerId)) return;
            pts.set(e.pointerId, {x: e.clientX, y: e.clientY});
            if (mode === 'turn') {
                this.yaw = zoom0 + (e.clientX - mid0.x) * 0.012;
                this.pitch = Math.max(-1.4, Math.min(1.4, pinch0 + (e.clientY - mid0.y) * 0.008));
            } else if (mode === 'pan') {
                const k = panScale(); this.panX = pan0.x + (e.clientX - mid0.x) * k; this.panY = pan0.y - (e.clientY - mid0.y) * k;
            } else if (mode === 'pinch' && pts.size === 2) {
                this.zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, zoom0 * spread() / Math.max(1, pinch0)));
                const m = mid(), k = panScale(); this.panX = pan0.x + (m.x - mid0.x) * k; this.panY = pan0.y - (m.y - mid0.y) * k;
            } else return;
            this.invalidate(); this.emitView();
        });
        const end = (e: PointerEvent) => {
            pts.delete(e.pointerId);
            if (pts.size === 1) {   // one finger left after a pinch: carry on turning from here
                const [p] = [...pts.values()]; mode = 'turn'; mid0 = p; zoom0 = this.yaw; pinch0 = this.pitch;
            } else if (!pts.size) mode = null;
        };
        c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end);
        c.addEventListener('wheel', e => { e.preventDefault(); this.zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, this.zoom * Math.exp(-e.deltaY * 0.001))); this.invalidate(); this.emitView(); }, {passive: false});
        c.addEventListener('dblclick', () => this.resetView());
        c.addEventListener('keydown', e => {
            const k = e.key, step = 2 / this.zoom;
            if (e.shiftKey && k.startsWith('Arrow')) {   // Shift + arrows pan
                if (k === 'ArrowLeft') this.panX -= step; else if (k === 'ArrowRight') this.panX += step;
                else if (k === 'ArrowUp') this.panY += step; else this.panY -= step;
            }
            else if (k === 'ArrowLeft') this.yaw -= 0.2; else if (k === 'ArrowRight') this.yaw += 0.2;
            else if (k === 'ArrowUp') this.pitch = Math.max(-1.4, this.pitch - 0.15); else if (k === 'ArrowDown') this.pitch = Math.min(1.4, this.pitch + 0.15);
            else if (k === '+' || k === '=') this.zoom = Math.min(ZOOM_MAX, this.zoom * 1.1); else if (k === '-') this.zoom = Math.max(ZOOM_MIN, this.zoom / 1.1);
            else if (k === '0' || k === 'Home') { this.resetView(); }
            else return;
            e.preventDefault(); this.invalidate(); this.emitView();
        });
    }

    private loop() {
        const frame = (now: number) => {
            this.raf = requestAnimationFrame(frame);
            const dt = Math.min(0.1, (now - this.last) / 1000); this.last = now;
            if (this.opts.animate) this.t += dt;
            if (this.opts.spin) { this.yaw += dt * 0.5; this.dirty = true; }
            // the pose moves (breathing at least) while animating; otherwise draw only when something changed
            if (this.visible && (this.opts.animate || this.dirty) && !this.size) this.draw();
        };
        this.raf = requestAnimationFrame(frame);
    }

    destroy() { cancelAnimationFrame(this.raf); }

    /** The view drawn now at w×h device pixels, with a transparent background (the stage's background is the page's). */
    snapshot(w: number, h: number): HTMLCanvasElement {
        this.size = [Math.round(w), Math.round(h)];
        try {
            this.draw();
            const out = document.createElement('canvas'); out.width = this.size[0]; out.height = this.size[1];
            out.getContext('2d')!.drawImage(this.canvas, 0, 0);
            return out;
        } finally { this.size = null; this.draw(); }
    }

    /** Draw one frame now (also used for snapshots). */
    draw() {
        this.dirty = false;
        const gl = this.gl, c = this.canvas, dpr = Math.min(2, devicePixelRatio || 1);
        const [w, h] = this.size ?? [Math.max(1, Math.round(c.clientWidth * dpr)), Math.max(1, Math.round(c.clientHeight * dpr))];
        if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
        gl.viewport(0, 0, w, h);
        gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        if (!this.skinTex) return;
        gl.enable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);   // the game doesn't cull a player's faces either
        gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);   // premultiplied (the canvas is)
        gl.useProgram(this.prog);
        const dist = 68 / this.zoom;
        const view = mul(trans(this.panX, this.panY, -dist), mul(rotX(this.pitch), mul(rotY(this.yaw), trans(0, -16, 0))));
        const mvp = mul(persp(0.62, w / h, 1, 400), view);
        gl.uniformMatrix4fv(this.loc.mvp, false, mvp);
        gl.uniform1i(this.loc.tex, 0);
        gl.activeTexture(gl.TEXTURE0);
        const {joints, root} = this.posed(this.t);
        const rp = root.pivot, rootM = mul(trans(rp[0] + root.off[0], rp[1] + root.off[1], rp[2] + root.off[2]), mul(rotYXZ(root.rot), trans(-rp[0], -rp[1], -rp[2])));
        for (const p of this.parts) {
            if (!p.show()) continue;
            const tex = p.tex === 'skin' ? this.skinTex : p.tex === 'cape' ? this.capeTex : this.capeTex ?? this.wingTex;
            if (!tex) continue;
            const j = joints[p.joint];
            const model = mul(rootM, mul(trans(p.pivot[0] + j.off[0], p.pivot[1] + j.off[1], p.pivot[2] + j.off[2]), p.zyx ? rotZYX(j.rot) : rotYXZ(j.rot)));
            gl.uniformMatrix4fv(this.loc.model, false, model);
            // (see FS) the second layer: cut out under 10%, blended; the elytra: cut out under 10%; the body and cape: solid
            gl.uniform1f(this.loc.cutout, p.outer || p.tex === 'wing' ? 0.1 : 0);
            gl.uniform1i(this.loc.blend, p.outer ? 1 : 0);
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.bindVertexArray(p.vao);
            gl.drawArrays(gl.TRIANGLES, 0, p.count);
        }
        gl.bindVertexArray(null);
    }
}
