// scene.js — a small WebGL2 view of block chunks meshed by world.js's meshChunk, for pages other than the Explorer (the
// Schematic viewer). It draws the same faces with the same tables as the Explorer's renderer (main.js): compileAssets'
// gpu data (texture arrays, quad table, animations, tints) and each chunk's 12-byte faces in an RGB32UI texture, expanded to
// quads in the vertex shader. What it leaves out: the map, fog, the sky, the far terrain, section culling. What it adds: an
// orbit camera with mouse, touch and keyboard, a block outline, a box outline, screenshots.
//
//   const s = createScene(canvas, {onHover, onChange});
//   await s.setAssets(compiled.gpu);
//   s.setChunk(key, cx, cz, {opaque, opaqueCount, water}); s.dropChunk(key); s.clearChunks();
//   s.frame([x0, y0, z0], [x1, y1, z1]); s.setBox(min, max); s.setHighlight([x, y, z] | null); s.ray(px, py) -> {o, d}
//   s.screenshot() -> Promise<Blob>; s.camera (yaw, pitch, dist, target) and s.setCamera({…})
// Blocks are drawn at their volume position: block (x, y, z) fills x..x+1 etc. A chunk (cx, cz) covers x cx*16..cx*16+15.

import {QUAD_GLSL} from './assets.js';

const FACE_W = 1024;
const FACE_VS = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D; precision highp usampler2D;
uniform highp usampler2D uFaces;
uniform mat4 uVP; uniform vec3 uOrigin; uniform float uTick;
uniform sampler2D uQuads, uTexInfo, uTints;
const float AO[4] = float[4](0.5, 0.68, 0.84, 1.0);
${QUAD_GLSL}
out vec3 vUV; out vec3 vTint; out vec2 vSL; out float vShade; flat out int vHi;
void main() {
  int fi = gl_VertexID >> 2, c = gl_VertexID & 3;
  uvec3 face = texelFetch(uFaces, ivec2(fi & ${FACE_W - 1}, fi >> ${Math.log2(FACE_W)}), 0).xyz;
  uint a = face.x, b = face.y, l2 = face.z;
  int q = quadOf(b), biome = int((b >> 16u) & 15u);
  ivec2 qb = ivec2((q & 255) * 5, q >> 8);
  vec4 k = texelFetch(uQuads, qb + ivec2(c, 0), 0), info = texelFetch(uQuads, qb + ivec2(4, 0), 0);
  int fl = int(info.w + 0.5);
  vec3 cp = k.xyz;
  float u = floor(k.w / 1024.0), v = k.w - u * 1024.0;
  bool fluid = (fl & 16) != 0;
  if (fluid) {
    uint hb = ((a >> 16u) & 255u) | (((b >> 20u) & 255u) << 8u);
    int hi = (cp.x > 0.5 ? 1 : 0) + (cp.z > 0.5 ? 2 : 0);
    float h = float((hb >> uint(hi * 4)) & 15u) / 15.0;
    if (cp.y > 0.5) {
      if ((fl & 32) != 0) { v += (1.0 - h) * 4.0 * 32.0; cp.y = h; }
      else cp.y = h - 0.001;
    }
    if ((fl & 64) != 0) {
      float ang = float((b >> 28u) & 15u) * (6.2831853 / 16.0), s = sin(ang) * 0.25, co = cos(ang) * 0.25;
      vec2 d = cp.x < 0.5 ? (cp.z < 0.5 ? vec2(-co - s, -co + s) : vec2(-co + s, co + s)) : (cp.z > 0.5 ? vec2(co + s, co - s) : vec2(co - s, -co - s));
      u = (4.0 + 8.0 * d.x) * 32.0; v = (4.0 + 8.0 * d.y) * 32.0;
    }
  }
  vec3 pos = uOrigin + vec3(float(a & 15u), float(((a >> 8u) & 255u) | ((b >> 15u) & 1u) << 8u), float((a >> 4u) & 15u)) + cp;
  int offType = (fl >> 1) & 3;
  if (offType > 0) pos += vec3((float((b >> 20u) & 15u) / 15.0 - 0.5) * 0.5, (float((b >> 24u) & 15u) / 15.0 - 1.0) * 0.2, (float((b >> 28u) & 15u) / 15.0 - 0.5) * 0.5);
  vec4 ti = texelFetch(uTexInfo, ivec2(int(info.x + 0.5), 0), 0);
  float layer = ti.x;
  if (ti.y > 0.5) layer = texelFetch(uTexInfo, ivec2(int(mod(floor(uTick / ti.w), ti.z)), int(ti.y + 0.5)), 0).x;
  vUV = vec3(u / 512.0, v / 512.0, layer);
  vHi = (fl & 8) != 0 ? 1 : 0;
  int tint = int(info.y + 0.5);
  vTint = tint == 0 ? vec3(1.0) : texelFetch(uTints, ivec2(biome, tint), 0).rgb;
  uint sky = (l2 >> uint(c * 5)) & 31u, blk = ((l2 >> uint(20 + c * 3)) & 7u) | (((a >> uint(24 + c * 2)) & 3u) << 3u);
  vSL = (fl & 1) != 0 ? vec2(-1.0) : min(vec2(float(sky) * 0.5, float(blk) * 0.5), vec2(15.0));
  vShade = info.z * (fluid ? 1.0 : AO[(a >> (16u + uint(c) * 2u)) & 3u]);
  gl_Position = uVP * vec4(pos, 1.0);
}`;
const FACE_FS = `#version 300 es
precision highp float; precision highp int; precision highp sampler2DArray;
uniform sampler2DArray uTex, uHi; uniform int uPass; uniform float uFloor;
in vec3 vUV; in vec3 vTint; in vec2 vSL; in float vShade; flat in int vHi; out vec4 o;
float curve(float l) {   // the game's light curve at the default brightness
  float f = l / 15.0, b = f / (4.0 - 3.0 * f), g = 1.0 - b;
  return mix(b, 1.0 - g * g * g * g, 0.5);
}
void main() {
  vec4 t = vHi == 1 ? texture(uHi, vUV) : texture(uTex, vUV);
  if (uPass == 0 ? t.a < 0.5 : t.a < 0.02) discard;
  float light = vSL.x < 0.0 ? 1.0 : max(max(curve(vSL.x), curve(vSL.y) * 0.95), uFloor);   // a viewer: shade, never black
  vec3 c = t.rgb * vTint * light * vShade;
  o = vec4(c, uPass == 1 ? max(t.a, 0.6) : 1.0);
}`;
const LINE_VS = `#version 300 es
layout(location=0) in vec3 aPos; uniform mat4 uVP; void main() { gl_Position = uVP * vec4(aPos, 1.0); }`;
const LINE_FS = `#version 300 es
precision mediump float; uniform vec4 uColor; out vec4 o; void main() { o = uColor; }`;

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
/** Perspective x view (rotation only: everything is drawn relative to the eye, so far coordinates keep their precision). */
function viewProj(r, u, d, aspect, near, far, tan) {
    const P = new Float32Array(16), t = 1 / tan;
    P[0] = t / aspect; P[5] = t; P[10] = (far + near) / (near - far); P[11] = -1; P[14] = 2 * far * near / (near - far);
    const V = [r[0], u[0], -d[0], 0, r[1], u[1], -d[1], 0, r[2], u[2], -d[2], 0, 0, 0, 0, 1], VP = new Float32Array(16);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { let s = 0; for (let k = 0; k < 4; k++) s += P[k * 4 + j] * V[i * 4 + k]; VP[i * 4 + j] = s; }
    return VP;
}

/** Texture array with alpha-weighted mips (cutout textures keep their colour at a distance; see main.js uploadArray). */
function uploadArray(gl, unit, size, count, data) {
    const levels = [data];
    let w = size, src = data;
    while (w > 1 && levels.length < 5) {
        const nw = w >> 1, out = new Uint8Array(nw * nw * 4 * count);
        for (let l = 0; l < count; l++) for (let y = 0; y < nw; y++) for (let x = 0; x < nw; x++) {
            let r = 0, g = 0, b = 0, a = 0;
            for (let k = 0; k < 4; k++) { const i = ((l * w + y * 2 + (k >> 1)) * w + x * 2 + (k & 1)) * 4, al = src[i + 3]; r += src[i] * al; g += src[i + 1] * al; b += src[i + 2] * al; a += al; }
            const o = ((l * nw + y) * nw + x) * 4;
            if (a) { out[o] = r / a; out[o + 1] = g / a; out[o + 2] = b / a; }
            out[o + 3] = Math.min(255, a / 4 * 1.25);   // a little denser, so cutouts don't thin out with distance
        }
        levels.push(out); src = out; w = nw;
    }
    const t = gl.createTexture();
    gl.activeTexture(unit); gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, levels.length, gl.RGBA8, size, size, count);
    for (let k = 0, lw = size; k < levels.length; k++, lw >>= 1) gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, k, 0, 0, 0, lw, lw, count, gl.RGBA, gl.UNSIGNED_BYTE, levels[k]);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAX_LEVEL, levels.length - 1);
    return t;
}

export function createScene(canvas, {onHover = null, onChange = null, background = [0.53, 0.68, 0.9]} = {}) {
    const gl = canvas.getContext('webgl2', {antialias: true, alpha: false, powerPreference: 'high-performance'});
    if (!gl) return null;
    const program = (vs, fs) => {
        const p = gl.createProgram();
        for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); }
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
        const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
        for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name.replace(/\[0\]$/, ''); u[name] = gl.getUniformLocation(p, name); }
        return {p, u};
    };
    const face = program(FACE_VS, FACE_FS), line = program(LINE_VS, LINE_FS);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    const tex = {array: null, hi: null, quads: gl.createTexture(), info: gl.createTexture(), tint: gl.createTexture()};
    const nearest = t => { gl.texParameteri(t, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(t, gl.TEXTURE_MAG_FILTER, gl.NEAREST); };
    let animated = false, ready = false;

    // ---- chunks ----
    const chunks = new Map();
    const vao = gl.createVertexArray(), idxBuf = gl.createBuffer();
    let idxCap = 0;
    const ensureIndices = n => {
        if (n <= idxCap) return;
        idxCap = Math.max(n, idxCap * 2, 32768);
        const idx = new Uint32Array(idxCap * 6);
        for (let k = 0, o = 0; k < idxCap; k++) { const v = k * 4; idx[o++] = v; idx[o++] = v + 1; idx[o++] = v + 2; idx[o++] = v; idx[o++] = v + 2; idx[o++] = v + 3; }
        gl.bindVertexArray(vao); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW); gl.bindVertexArray(null);
    };
    const faceTex = (data, n) => {
        if (!n) return null;
        const rows = Math.ceil(n / FACE_W), t = gl.createTexture(), full = Math.floor(n / FACE_W), rest = n - full * FACE_W;
        gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGB32UI, FACE_W, rows); nearest(gl.TEXTURE_2D);
        if (full) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, FACE_W, full, gl.RGB_INTEGER, gl.UNSIGNED_INT, data, 0);
        if (rest) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, full, rest, 1, gl.RGB_INTEGER, gl.UNSIGNED_INT, data, full * FACE_W * 3);
        ensureIndices(n);
        return {t, n};
    };
    const freeChunk = c => { if (c?.opaque) gl.deleteTexture(c.opaque.t); if (c?.water) gl.deleteTexture(c.water.t); };

    // ---- camera ----
    const cam = {target: [0, 0, 0], yaw: 0.6, pitch: 0.5, dist: 40, fov: 50};
    let radius = 32, box = null, highlight = null, dirty = true, last = null;
    const eye = () => { const cp = Math.cos(cam.pitch); return [cam.target[0] + cam.dist * cp * Math.sin(cam.yaw), cam.target[1] + cam.dist * Math.sin(cam.pitch), cam.target[2] + cam.dist * cp * Math.cos(cam.yaw)]; };
    function view() {
        const W = canvas.width, H = canvas.height, aspect = W / Math.max(1, H), tan = Math.tan(cam.fov * Math.PI / 360);
        const pos = eye(), d = norm([cam.target[0] - pos[0], cam.target[1] - pos[1], cam.target[2] - pos[2]]);
        const r = norm(cross(d, [0, 1, 0])), u = cross(r, d);
        const near = Math.max(0.05, cam.dist * 0.005), far = cam.dist + radius * 3 + 200;
        return last = {pos, r, u, d, aspect, tan, VP: viewProj(r, u, d, aspect, near, far, tan)};
    }
    const changed = () => { dirty = true; onChange?.(); };

    // ---- drawing ----
    const lineBuf = gl.createBuffer(), lineVao = gl.createVertexArray();
    gl.bindVertexArray(lineVao); gl.bindBuffer(gl.ARRAY_BUFFER, lineBuf); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0); gl.bindVertexArray(null);
    function boxLines(min, max, p, grow = 0) {
        const a = min.map((v, i) => v - grow - p[i]), b = max.map((v, i) => v + grow - p[i]), c = (i, j, k) => [i ? b[0] : a[0], j ? b[1] : a[1], k ? b[2] : a[2]];
        const out = [];
        for (const [i, j, k, di, dj, dk] of [[0, 0, 0, 1, 0, 0], [0, 1, 0, 1, 0, 0], [0, 0, 1, 1, 0, 0], [0, 1, 1, 1, 0, 0], [0, 0, 0, 0, 1, 0], [1, 0, 0, 0, 1, 0], [0, 0, 1, 0, 1, 0], [1, 0, 1, 0, 1, 0],
            [0, 0, 0, 0, 0, 1], [1, 0, 0, 0, 0, 1], [0, 1, 0, 0, 0, 1], [1, 1, 0, 0, 0, 1]]) out.push(...c(i, j, k), ...c(i | di, j | dj, k | dk));
        return out;
    }
    function drawLines(verts, color, depth) {
        gl.useProgram(line.p); gl.bindVertexArray(lineVao); gl.bindBuffer(gl.ARRAY_BUFFER, lineBuf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STREAM_DRAW);
        gl.uniformMatrix4fv(line.u.uVP, false, last.VP); gl.uniform4f(line.u.uColor, ...color);
        if (!depth) gl.disable(gl.DEPTH_TEST);
        gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.drawArrays(gl.LINES, 0, verts.length / 3);
        gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.bindVertexArray(null);
    }
    function render(now = performance.now()) {
        dirty = false;
        resize();
        const c = view(), p = c.pos;
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clearColor(...background, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
        if (ready && chunks.size) {
            const U = face.u;
            gl.useProgram(face.p); gl.bindVertexArray(vao);
            gl.uniformMatrix4fv(U.uVP, false, c.VP); gl.uniform1f(U.uTick, now / 50); gl.uniform1f(U.uFloor, 0.3);
            gl.uniform1i(U.uTex, 0); gl.uniform1i(U.uQuads, 2); gl.uniform1i(U.uTexInfo, 3); gl.uniform1i(U.uTints, 4); gl.uniform1i(U.uHi, 5); gl.uniform1i(U.uFaces, 6);
            gl.activeTexture(gl.TEXTURE6);
            const list = [...chunks.values()].map(ch => [ch, (ch.cx * 16 + 8 - p[0]) ** 2 + (ch.cz * 16 + 8 - p[2]) ** 2]).sort((a, b) => a[1] - b[1]);
            gl.uniform1i(U.uPass, 0); gl.enable(gl.CULL_FACE);
            for (const [ch] of list) if (ch.opaque) {
                gl.bindTexture(gl.TEXTURE_2D, ch.opaque.t); gl.uniform3f(U.uOrigin, ch.cx * 16 - p[0], -p[1], ch.cz * 16 - p[2]);
                gl.drawElements(gl.TRIANGLES, ch.opaque.n * 6, gl.UNSIGNED_INT, 0);
            }
            gl.disable(gl.CULL_FACE);
            gl.uniform1i(U.uPass, 1); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
            for (let i = list.length - 1; i >= 0; i--) { const ch = list[i][0]; if (!ch.water) continue;
                gl.bindTexture(gl.TEXTURE_2D, ch.water.t); gl.uniform3f(U.uOrigin, ch.cx * 16 - p[0], -p[1], ch.cz * 16 - p[2]);
                gl.drawElements(gl.TRIANGLES, ch.water.n * 6, gl.UNSIGNED_INT, 0); }
            gl.depthMask(true); gl.disable(gl.BLEND); gl.bindVertexArray(null);
        }
        if (box) { drawLines(boxLines(box[0], box[1], p, 0.02), [1, 1, 1, 0.12], false); drawLines(boxLines(box[0], box[1], p, 0.02), [1, 1, 1, 0.5], true); }
        if (highlight) { const h = highlight; drawLines(boxLines(h, [h[0] + 1, h[1] + 1, h[2] + 1], p, 0.004), [0, 0, 0, 0.75], true); drawLines(boxLines(h, [h[0] + 1, h[1] + 1, h[2] + 1], p, 0.004), [1, 1, 1, 0.25], false); }
    }
    let lastAnim = 0, raf = 0, visible = true;
    const loop = now => {
        raf = requestAnimationFrame(loop);
        if (!visible) return;
        if (dirty || (animated && now - lastAnim > 100)) { lastAnim = now; render(now); }
    };
    raf = requestAnimationFrame(loop);
    if (typeof IntersectionObserver === 'function') new IntersectionObserver(es => { visible = es.some(e => e.isIntersecting); if (visible) dirty = true; }).observe(canvas);
    function resize() {
        const dpr = Math.min(2, devicePixelRatio || 1), w = Math.max(1, Math.round(canvas.clientWidth * dpr)), h = Math.max(1, Math.round(canvas.clientHeight * dpr));
        if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    }
    if (typeof ResizeObserver === 'function') new ResizeObserver(() => { dirty = true; }).observe(canvas);

    // ---- input: orbit (left drag / one finger), pan (right or shift drag / two fingers), zoom (wheel / pinch), keys ----
    const pts = new Map();
    let drag = null, moved = 0;
    const clampPitch = v => Math.max(-1.5, Math.min(1.5, v));
    const zoom = f => { cam.dist = Math.max(1.5, Math.min(radius * 8 + 200, cam.dist * f)); changed(); };
    const pan = (dx, dy) => {   // CSS pixels
        const c = last ?? view(), s = 2 * cam.dist * c.tan / Math.max(1, canvas.clientHeight);
        for (let i = 0; i < 3; i++) cam.target[i] += (-c.r[i] * dx + c.u[i] * dy) * s;
        changed();
    };
    const orbit = (dx, dy) => { cam.yaw -= dx * 0.008; cam.pitch = clampPitch(cam.pitch + dy * 0.008); changed(); };
    const local = e => { const b = canvas.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    canvas.addEventListener('pointerdown', e => {
        canvas.setPointerCapture?.(e.pointerId);
        pts.set(e.pointerId, local(e)); moved = 0;
        if (pts.size === 1) drag = {panning: e.button === 1 || e.button === 2 || e.shiftKey || e.ctrlKey || e.metaKey};
        else drag = {two: true, ...twoInfo()};
    });
    const twoInfo = () => { const [a, b] = [...pts.values()]; return {mx: (a[0] + b[0]) / 2, my: (a[1] + b[1]) / 2, d: Math.hypot(b[0] - a[0], b[1] - a[1]) || 1}; };
    canvas.addEventListener('pointermove', e => {
        const p = local(e), prev = pts.get(e.pointerId);
        if (!prev) { if (e.pointerType === 'mouse') onHover?.(p[0], p[1]); return; }
        pts.set(e.pointerId, p);
        const dx = p[0] - prev[0], dy = p[1] - prev[1];
        moved += Math.abs(dx) + Math.abs(dy);
        if (drag?.two && pts.size >= 2) {
            const t = twoInfo();
            zoom(drag.d / t.d); pan(t.mx - drag.mx, t.my - drag.my);
            Object.assign(drag, t);
        } else if (drag && pts.size === 1) { if (drag.panning) pan(dx, dy); else orbit(dx, dy); }
        if (e.pointerType === 'mouse') onHover?.(p[0], p[1]);
    });
    const up = e => {
        const p = pts.get(e.pointerId);
        pts.delete(e.pointerId);
        if (p && moved < 6 && e.pointerType !== 'mouse' && e.type === 'pointerup') onHover?.(p[0], p[1]);   // a tap shows the block
        if (pts.size === 1) drag = {panning: true}; else if (!pts.size) drag = null;   // after a pinch, the last finger pans
    };
    canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse' && !pts.size) onHover?.(-1, -1); });
    canvas.addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp((e.deltaMode ? e.deltaY * 16 : e.deltaY) * 0.0015)); }, {passive: false});
    canvas.addEventListener('keydown', e => {
        const k = e.key, step = e.shiftKey ? 40 : 20;
        if (k === 'ArrowLeft') e.shiftKey ? pan(step, 0) : orbit(-step, 0);
        else if (k === 'ArrowRight') e.shiftKey ? pan(-step, 0) : orbit(step, 0);
        else if (k === 'ArrowUp') e.shiftKey ? pan(0, step) : orbit(0, step);
        else if (k === 'ArrowDown') e.shiftKey ? pan(0, -step) : orbit(0, -step);
        else if (k === '+' || k === '=') zoom(0.85);
        else if (k === '-' || k === '_') zoom(1 / 0.85);
        else return;
        e.preventDefault();
    });

    return {
        gl, camera: cam,
        get ready() { return ready; },
        async setAssets(g) {
            for (const t of [tex.array, tex.hi]) if (t) gl.deleteTexture(t);
            tex.array = uploadArray(gl, gl.TEXTURE0, 16, g.layers, g.texData);
            tex.hi = uploadArray(gl, gl.TEXTURE5, 64, g.hiLayers, g.hiData);
            gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, tex.quads);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 256 * 5, g.quadTex.length / (256 * 5 * 4), 0, gl.RGBA, gl.FLOAT, g.quadTex); nearest(gl.TEXTURE_2D);
            gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, tex.info);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, g.animW, g.animRows, 0, gl.RGBA, gl.FLOAT, g.texInfo); nearest(gl.TEXTURE_2D);
            gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, tex.tint);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, g.tintW ?? 16, g.tintRows, 0, gl.RGBA, gl.UNSIGNED_BYTE, g.tintTable); nearest(gl.TEXTURE_2D);
            animated = g.animRows > 1; ready = true; changed();
        },
        /** A chunk's meshed faces (world.js meshChunk): opaque faces (the first opaqueCount are drawn) and translucent ones. */
        setChunk(key, cx, cz, {opaque, opaqueCount, water}) {
            freeChunk(chunks.get(key));
            chunks.set(key, {cx, cz, opaque: faceTex(opaque, opaqueCount ?? opaque.length / 3), water: faceTex(water, water.length / 3)});
            changed();
        },
        dropChunk(key) { freeChunk(chunks.get(key)); chunks.delete(key); changed(); },
        clearChunks() { for (const c of chunks.values()) freeChunk(c); chunks.clear(); changed(); },
        get chunkCount() { return chunks.size; },
        /** Frame a box: target its middle, distance to fit it. */
        frame(min, max, {yaw = 0.7, pitch = 0.55} = {}) {
            const size = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
            radius = Math.max(4, Math.hypot(...size) / 2);
            cam.target = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
            cam.yaw = yaw; cam.pitch = pitch;
            const tan = Math.tan(cam.fov * Math.PI / 360), aspect = canvas.clientWidth && canvas.clientHeight ? canvas.clientWidth / canvas.clientHeight : 1;
            cam.dist = radius / Math.sin(Math.atan(tan * Math.min(1, aspect))) * 1.05;
            changed();
        },
        setCamera(o) { Object.assign(cam, o); if (o.target) cam.target = [...o.target]; changed(); },
        setBox(min, max) { box = min ? [min, max] : null; changed(); },
        setHighlight(b) { if (String(b) === String(highlight)) return; highlight = b; dirty = true; },
        /** The ray under a point of the canvas (CSS pixels): origin and unit direction in block coordinates. */
        ray(px, py) {
            const c = view(), nx = (px / Math.max(1, canvas.clientWidth)) * 2 - 1, ny = 1 - (py / Math.max(1, canvas.clientHeight)) * 2;
            return {o: c.pos, d: norm([0, 1, 2].map(i => c.d[i] + c.r[i] * nx * c.tan * c.aspect + c.u[i] * ny * c.tan))};
        },
        redraw() { dirty = true; },
        /** The view as a PNG (drawn afresh, then read in the same task). */
        screenshot() { render(); return new Promise(res => canvas.toBlob(res, 'image/png')); },
        destroy() { cancelAnimationFrame(raf); for (const c of chunks.values()) freeChunk(c); chunks.clear(); },
    };
}

/** The first solid block a ray meets in a volume: solid(x, y, z) -> bool. Returns [x, y, z] or null. (Amanatides & Woo.) */
export function pickBlock(o, d, size, solid, maxSteps = 4096) {
    const [W, H, L] = size;
    // start where the ray enters the box
    let t0 = 0, t1 = Infinity;
    for (let a = 0; a < 3; a++) {
        const lo = 0, hi = size[a];
        if (Math.abs(d[a]) < 1e-12) { if (o[a] < lo || o[a] > hi) return null; continue; }
        let ta = (lo - o[a]) / d[a], tb = (hi - o[a]) / d[a];
        if (ta > tb) [ta, tb] = [tb, ta];
        t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
    }
    if (t0 > t1) return null;
    const p = [0, 1, 2].map(a => o[a] + d[a] * (t0 + 1e-6));
    const c = p.map((v, a) => Math.min(size[a] - 1, Math.max(0, Math.floor(v))));
    const step = d.map(v => v > 0 ? 1 : -1), delta = d.map(v => Math.abs(1 / (v || 1e-12)));
    const next = [0, 1, 2].map(a => (d[a] > 0 ? c[a] + 1 - p[a] : p[a] - c[a]) * delta[a]);
    for (let i = 0; i < maxSteps; i++) {
        if (c[0] < 0 || c[1] < 0 || c[2] < 0 || c[0] >= W || c[1] >= H || c[2] >= L) return null;
        if (solid(c[0], c[1], c[2])) return c;
        const a = next[0] < next[1] ? (next[0] < next[2] ? 0 : 2) : (next[1] < next[2] ? 1 : 2);
        c[a] += step[a]; next[a] += delta[a];
    }
    return null;
}
