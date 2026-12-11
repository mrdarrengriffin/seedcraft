// lod-view.js — the far terrain's voxel LOD on the main thread: which nodes the view wants (a quadtree around the camera),
// their worker jobs, their GPU buffers and the draw. The nodes themselves are made in the workers (lod-voxel.js).
//
// Selection: the coarsest level's nodes (2048 blocks) within the far view radius, each split into its 4 children while one of
// its voxels would cover more than `px` pixels of the view at its nearest point (as Voxy's traversal descends by a node's size
// on screen): every level covers a ring about 4x the area of the one below, the detail follows the field of view and the
// view's height, and phones (a smaller view, a bigger px) make fewer nodes. Drawing: a wanted node that isn't made yet is stood in for by
// its parent (zooming in) or its children (zooming out) when those are on the GPU; nodes are never drawn on top of each other.
// Faces are textured with the blocks' own textures (texture array, animation table and biome tints of the exact chunks, unit
// 0, 3 and 4; the per-state face table on faceUnit), and water is drawn translucent in a pass of its own.
// Chunks of the exact world switch the LOD off beneath them (the coverage texture main.js keeps for the chunks on the GPU),
// so the seam has neither gaps nor z-fighting; nodes entirely under exact chunks are neither drawn nor made.
import {LOD_N, LOD_LEVELS, lodSize, lodVoxel} from './lod-voxel.js';

const COV_RANGE = 60;         // the coverage texture wraps every 128 chunks: only look it up this near the camera (chunks)
const TINT = [[1, 0.55, 0.1], [0.95, 0.3, 0.6], [0.55, 0.35, 1], [0.2, 0.6, 1], [0.2, 0.9, 0.9], [0.9, 0.9, 0.2]];

const LOD_VS = `#version 300 es
precision highp float; precision highp int; precision highp usampler2D;
layout(location=0) in uvec3 aQuad;
uniform mat4 uVP; uniform vec3 uOrigin; uniform float uScale, uFluid, uDay, uTick, uClamp; uniform vec2 uTarget, uFog; uniform int uEdges; uniform vec2 uSink;
uniform usampler2D uFaces; uniform sampler2D uTexInfo, uTints;
out vec2 vUV, vLocal, vNrm, vCell; out vec3 vLight; out float vFog, vGraze; flat out int vSkirt, vTop; flat out vec2 vLayer; flat out vec3 vTintA, vTintB; flat out vec4 vAO;
const float SHADE[6] = float[6](0.6, 0.6, 1.0, 0.5, 0.8, 0.8);   // the game's face shading: east/west, top, bottom, south/north
float curve(float l) { float f = l / 15.0, b = f / (4.0 - 3.0 * f), g = 1.0 - b; return mix(b, 1.0 - g * g * g * g, 0.5); }   // as FACE_FS
float layerOf(uint t) {   // texture + 1 -> its texture-array layer this tick (animated textures: the frame table)
  vec4 ti = texelFetch(uTexInfo, ivec2(int(t) - 1, 0), 0);
  return ti.y > 0.5 ? texelFetch(uTexInfo, ivec2(int(mod(floor(uTick / ti.w), ti.z)), int(ti.y + 0.5)), 0).x : ti.x;
}
vec3 tintOf(uint row, int biome) { return row == 0u ? vec3(1.0) : texelFetch(uTints, ivec2(16 + biome, int(row)), 0).rgb; }
void main() {
  uint a = aQuad.x, b = aQuad.y, sh = aQuad.z;
  int face = int((a >> 18u) & 7u);
  float w = float(((a >> 21u) & 31u) + 1u), h = float((b & 255u) + 1u), cu = float(gl_VertexID & 1), cv = float(gl_VertexID >> 1);
  if (face == 0 || face == 2 || face == 5) { float t = cu; cu = cv; cv = t; }   // counter-clockwise seen from outside
  vCell = vec2(cu * w, cv * h);   // the corner in voxels along the face's width and height: the AO repeats per voxel
  vAO = vec4(float(sh & 3u), float((sh >> 2u) & 3u), float((sh >> 4u) & 3u), float((sh >> 6u) & 3u));
  vec3 p = vec3(float(a & 31u), float((a >> 10u) & 255u), float((a >> 5u) & 31u)), off;
  if (face < 2) off = vec3(face == 0 ? 1.0 : 0.0, cv * h, cu * w);
  else if (face < 4) off = vec3(cu * w, face == 2 ? 1.0 : 0.0, cv * h);
  else off = vec3(cu * w, cv * h, face == 4 ? 1.0 : 0.0);
  vec3 lp = (p + off) * uScale;
  // each quad a fraction of a pixel bigger on every side: merged rectangles meet at T-junctions, where rounding left one-pixel
  // cracks of sky between coplanar faces (more of them since the shading splits the merges)
  vec3 du = face < 2 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0), dv = face < 2 || face > 3 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0);
  float grow = ((a >> 26u) & 1u) == 1u ? 0.0 : 0.003 + 0.0007 * length(uOrigin + lp);   // not the translucent tops: they would blend twice
  lp += (du * (cu * 2.0 - 1.0) + dv * (cv * 2.0 - 1.0)) * grow;
  lp.y = min(lp.y, uClamp);   // the nether: nothing above the cut (#cut), however coarse the voxel
  // a coarse node standing in for finer ones inside the exact chunks' radius (they are still loading) sits half a voxel lower:
  // its voxel tops can overshoot the ground by that much, and it must never rise above the near terrain about to replace it
  if (uSink.x > 0.0 && length(uOrigin.xz + lp.xz - uTarget) < uSink.y) lp.y -= uSink.x;
  if (((a >> 26u) & 1u) == 1u) lp.y = uFluid;   // the sea's (or lava sea's) surface, not the voxel's top
  // the block's own textures, once per block (as the exact chunks), oriented as the game's faces
  uint state = (b >> 8u) & 0xFFFFu, idx = state * 6u + uint(face);
  int biome = int(b >> 24u);
  uvec4 fd = texelFetch(uFaces, ivec2(int(idx % 1536u), int(idx / 1536u)), 0);
  vLayer = vec2(fd.x > 0u ? layerOf(fd.x) : 0.0, fd.z > 0u ? layerOf(fd.z) : -1.0);
  vTintA = tintOf(fd.y, biome); vTintB = tintOf(fd.w, biome);
  vUV = face < 2 ? vec2(face == 0 ? -lp.z : lp.z, -lp.y) : face < 4 ? vec2(lp.x, face == 2 ? lp.z : -lp.z) : vec2(face == 4 ? lp.x : -lp.x, -lp.y);
  // light: the sky light of the voxel in front of the face (as Voxy keeps it; the far terrain has no caves), under water as dim
  // as the depth makes it, through the game's light curve; lava glows
  vec3 day = mix(vec3(0.16, 0.2, 0.34), vec3(1.0), uDay);
  float sky = float((sh >> 8u) & 15u);
  if (((a >> 28u) & 1u) == 1u) sky = min(sky, clamp(15.0 - (uFluid - lp.y), 0.0, 15.0));
  vLight = ((a >> 29u) & 1u) == 1u ? vec3(1.0) : SHADE[face] * curve(sky) * day;
  // the coverage test looks at the voxel's own column: side faces are nudged into it
  vNrm = face == 0 ? vec2(1.0, 0.0) : face == 1 ? vec2(-1.0, 0.0) : face == 4 ? vec2(0.0, 1.0) : face == 5 ? vec2(0.0, -1.0) : vec2(0.0);
  vLocal = lp.xz - vNrm * 0.5;
  vSkirt = int((a >> 27u) & 1u); vTop = int((a >> 26u) & 1u);
  vec3 pos = uOrigin + lp;
  // faces only some neighbours need: a node-edge wall where the node beside is of the same level (it would hide behind it), a
  // skirt on a node no exact chunk can border: collapsed (uEdges: walls +X -X +Z -Z, skirts)
  int side = face == 0 ? 1 : face == 1 ? 2 : face == 4 ? 4 : face == 5 ? 8 : 0;
  if ((((a >> 30u) & 1u) == 1u && (uEdges & side) == 0) || (vSkirt == 1 && (uEdges & 16) == 0)) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vFog = smoothstep(uFog.x, uFog.y, length(pos.xz - uTarget));
  // a water or ice top seen at a low angle reflects the sky: far out only (the exact chunks' water, near, has no such sheen)
  vGraze = clamp(1.0 - abs(normalize(pos).y) * 2.5, 0.0, 1.0) * smoothstep(320.0, 1400.0, length(pos));
  gl_Position = uVP * vec4(pos, 1.0);
}`;
// The fragment shader tiles the block's texture across a merged rectangle (fract of the block coordinates) and picks its mip
// level from the derivatives of the untiled coordinates (textureGrad), so the level is continuous across block edges: no seams
// at the tiles' borders, and distant faces fade to the texture's average instead of shimmering (Voxy's quads.frag does the same
// with its baked model faces).
const LOD_FS = `#version 300 es
precision highp float; precision highp int; precision highp sampler2DArray;
uniform sampler2D uCov; uniform sampler2DArray uTex; uniform ivec2 uNodeChunk, uCamChunk; uniform int uCover, uPass; uniform vec3 uFogColor; uniform vec4 uTint; uniform vec2 uFade; uniform float uTime;
in vec2 vUV, vLocal, vNrm, vCell; in vec3 vLight; in float vFog, vGraze; flat in int vSkirt, vTop; flat in vec2 vLayer; flat in vec3 vTintA, vTintB; flat in vec4 vAO; out vec4 o;
float coverAt(vec2 p) {   // the time (s + 1) an exact chunk was first drawn at this local position, or 0
  ivec2 ch = uNodeChunk + ivec2(floor(p / 16.0)), dd = abs(ch - uCamChunk);
  return max(dd.x, dd.y) < ${COV_RANGE} ? texelFetch(uCov, ch & 127, 0).r : 0.0;
}
bool covered(vec2 p) { return coverAt(p) > 0.5; }
void main() {
  // a node replacing another (a finer or coarser level) fades in over it, screen-door style: the two draw complementary pixels
  // of the same noise (uFade: share drawn, 1 = the pixels under it, 0 = the others), no blending, no popping
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
#ifndef PLAIN
  if (uFade.y > 0.5 ? n >= uFade.x : n < uFade.x) discard;
#endif
  vec2 dx = dFdx(vUV), dy = dFdy(vUV), f = fract(vUV);
  vec4 t = textureGrad(uTex, vec3(f, vLayer.x), dx, dy);
  vec3 c = t.rgb * vTintA;
  if (vLayer.y >= 0.0) { vec4 ov = textureGrad(uTex, vec3(f, vLayer.y), dx, dy); c = mix(c, ov.rgb * vTintB, ov.a); }   // grass sides' overlay
#ifndef PLAIN
  if (uCover == 1) {
    float cv = coverAt(vLocal);   // under an exact chunk: dissolves over 0.35 s as the chunk comes in
    if (vTop == 1) {
      // a sea's surface (water, lava): kept a pixel's width into the exact chunks too. The test runs once per pixel (at its
      // centre), but the edge of the exact chunks' sea covers only some of an edge pixel's samples (antialiasing): where the
      // centre was under an exact chunk, the samples beyond its edge got no sea, a dashed dark line along the edge of the loaded
      // chunks (#80). Lava is opaque, the overlap harmless; water draws first and nearer there (polygon offset, depth written),
      // so the exact chunks' water fails the depth test instead of blending a second layer over it
      vec2 m = fwidth(vLocal) + 0.02;
      cv = min(min(coverAt(vLocal + m), coverAt(vLocal - m)), min(coverAt(vLocal + vec2(m.x, -m.y)), coverAt(vLocal - vec2(m.x, -m.y))));
    }
    if (cv > 0.5 && n < clamp((uTime - cv + 1.0) / 0.35, 0.0, 1.0)) discard;
    if (vSkirt == 1 && !covered(vLocal + vNrm)) discard;   // a skirt only closes the seam with an exact chunk
  } else if (vSkirt == 1) discard;
#endif
  // a cutout texel (leaves): nothing is meshed behind a leaf voxel's faces, so they are solid, as the game's fast leaves draw
  // them: the texture's average colour (its 1 x 1 mip level), darker, where the leaves have holes
  if (uPass == 0 && t.a < 0.5) c = textureLod(uTex, vec3(0.5, 0.5, vLayer.x), 4.0).rgb * vTintA * 0.8;
  // smooth AO: the face's per-voxel corner values, bilinear within each voxel (0 = a corner in a crease .. 3 = open), as the game's
  vec2 g = fract(vCell); float ao = mix(mix(vAO.x, vAO.y, g.x), mix(vAO.z, vAO.w, g.x), g.y);
  c = mix(mix(c * vLight * (0.5 + ao / 6.0), uTint.rgb, uTint.a), uFogColor, vFog);
  if (uPass == 1) { float gz = vGraze * vGraze; o = vec4(mix(c, uFogColor * mix(0.75, 1.0, uFogColor.b), gz * 0.45), mix(max(t.a, 0.6), 0.94, gz)); }
  else o = vec4(c, 1.0);
}`;

// The sky behind the far view: the fog's colour at the horizon (what distant terrain fades into, so its edge never shows) up to a
// deeper blue overhead, as the game's sky. One triangle over the screen, a view ray per pixel.
const SKY_VS = `#version 300 es
out vec2 vNdc;
void main() { vec2 p = vec2(float((gl_VertexID & 1) * 4 - 1), float((gl_VertexID >> 1) * 4 - 1)); vNdc = p; gl_Position = vec4(p, 1.0, 1.0); }`;
const SKY_FS = `#version 300 es
precision highp float;
uniform vec3 uR, uU, uD, uHorizon, uZenith; uniform vec2 uTan; in vec2 vNdc; out vec4 o;
void main() {
  vec3 dir = normalize(uD + uR * vNdc.x * uTan.x + uU * vNdc.y * uTan.y);
  o = vec4(mix(uHorizon, uZenith, sqrt(smoothstep(-0.02, 0.55, dir.y))), 1.0);
}`;

/** gl: the page's WebGL 2 context; program(vs, fs) → {p, u}; covUnit: the texture unit of the chunk coverage texture;
 *  px: a node splits while its voxels would be bigger than this on screen (CSS pixels); faceUnit: the face table's texture unit. */
/** Where each face direction's quads start among a node's opaque ones (lod-voxel.js emits them face by face, 0..5), as 7
 *  offsets; null if they aren't in that order (then the node is drawn whole). */
function faceRuns(q, n) {
    const off = new Uint32Array(7); let last = 0;
    for (let i = 0; i < n; i++) { const f = (q[i * 3] >>> 18) & 7; if (f < last || f > 5) return null; if (f > last) { for (let g = last + 1; g <= f; g++) off[g] = i; last = f; } }
    for (let g = last + 1; g <= 6; g++) off[g] = n;
    return off;
}
export function createLodView(gl, program, covUnit, {px = 12, faceUnit = 7} = {}) {
    // two builds of the fragment shader: with its discards (fades, the dissolve under exact chunks, skirts), and without them for
    // the nodes that need none (most of the far view): a shader that can discard loses the GPU's early depth test, and the far
    // view's trees and hills overdraw a lot
    const prog = program(LOD_VS, LOD_FS), U = prog.u, progX = program(LOD_VS, LOD_FS.replace('\n', '\n#define PLAIN\n')), sky = program(SKY_VS, SKY_FS), skyVao = gl.createVertexArray();
    // the block states' faces (assets.js stateFace): RGBA16UI, 1536 texels (256 states) a row
    const faceTex = gl.createTexture(), sampler = gl.createSampler();
    gl.samplerParameteri(sampler, gl.TEXTURE_MAG_FILTER, gl.NEAREST); gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_T, gl.REPEAT);
    const nodes = new Map(), pending = new Set(), FADE = 320;
    let shown = new Set(), leaving = [];
    let prefetching = 0;   // voxel jobs ahead of the game data in flight
    const prefetched = new Map();   // nodes whose voxels a worker made ahead of the game data: key -> that worker   // the nodes picked last time; nodes fading out (replaced by another level) {n, t}
    let bytes = 0, frameNo = 0, drawList = [], want = 0, have = 0, wantAll = 0, haveAll = 0, gaps = 0, nearGap = false, quads = 0, made = 0, cached = 0, genMs = [], meshMs = [];
    const keyOf = (L, nx, nz) => L * 2 ** 42 + (nx + 2 ** 20) * 2 ** 21 + nz + 2 ** 20;   // a number: |nx|, |nz| < 2^20 inside the world border
    function free(key) { const n = nodes.get(key); if (!n) return; if (n.buf) { gl.deleteVertexArray(n.vao); gl.deleteVertexArray(n.wvao); gl.deleteBuffer(n.buf); } bytes -= n.bytes; quads -= n.count + n.water; nodes.delete(key); }
    const api = {
        plainWide: true,   // nodes clear of every exact chunk drawn with the plain shader (lodDiff compares with the old rule)
        faceCull: true,   // draw only the face directions a node can show the eye (main.js lodDiff turns it off to compare)
        prog, get bytes() { return bytes; }, get nodes() { return nodes; },
        get progress() { return {have, want}; }, get nearReady() { return !nearGap; },
        stats() { const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0; return {nodes: nodes.size, drawn: drawList.length, have, want, haveAll, wantAll, gaps, quads, made, cached, genMs: avg(genMs), meshMs: avg(meshMs), MB: bytes / 1048576}; },
        /** The game data's per-state face table (assets.js gpu.stateFace) and the filtering: mipmaps blended between levels (no
         *  shimmer far away), nearest within a texture when magnified, as the exact chunks. */
        setFaces(table) {
            const texels = table.length / 4, rows = Math.ceil(texels / 1536), data = new Uint16Array(rows * 1536 * 4); data.set(table);
            gl.activeTexture(gl.TEXTURE0 + faceUnit); gl.bindTexture(gl.TEXTURE_2D, faceTex);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16UI, 1536, rows, 0, gl.RGBA_INTEGER, gl.UNSIGNED_SHORT, data);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
            api.hasFaces = true;
        },
        /** Draw one quad of each pass into whatever 1 x 1 scissor the caller set: the GPU process (ANGLE) compiles a program's
         *  shaders for the vertex layout and state of its first draw, a stall of 100-200 ms that would otherwise land on the
         *  first 3D frame. */
        warm() {
            if (!api.hasFaces) return;
            if (!api.warmVao) {
                api.warmVao = gl.createVertexArray(); const b = gl.createBuffer(); gl.bindVertexArray(api.warmVao); gl.bindBuffer(gl.ARRAY_BUFFER, b);
                gl.bufferData(gl.ARRAY_BUFFER, new Uint32Array([2 << 18, 1 << 8, 0xfff]), gl.STATIC_DRAW);
                gl.enableVertexAttribArray(0); gl.vertexAttribIPointer(0, 3, gl.UNSIGNED_INT, 12, 0); gl.vertexAttribDivisor(0, 1); gl.bindVertexArray(null);
            }
            gl.useProgram(prog.p);
            gl.uniform1i(U.uCov, covUnit); gl.uniform1i(U.uTex, 0); gl.uniform1i(U.uTexInfo, 3); gl.uniform1i(U.uTints, 4); gl.uniform1i(U.uFaces, faceUnit);
            gl.bindSampler(0, sampler); gl.enable(gl.CULL_FACE); gl.bindVertexArray(api.warmVao);
            gl.uniform2f(U.uFade, 1, 1); gl.uniform1i(U.uEdges, 31); gl.uniform2f(U.uSink, 0, 0);
            for (const pass of [0, 1]) {
                gl.uniform1i(U.uPass, pass);
                if (pass) { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); }
                gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 1);
            }
            gl.depthMask(true); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE); gl.bindVertexArray(null); gl.bindSampler(0, null);
            if (progX.ready()) {   // the far nodes' build too (opaque pass)
                const X = progX.u; gl.useProgram(progX.p); gl.uniform1i(X.uCov, covUnit); gl.uniform1i(X.uTex, 0); gl.uniform1i(X.uTexInfo, 3); gl.uniform1i(X.uTints, 4); gl.uniform1i(X.uFaces, faceUnit);
                gl.uniform2f(X.uFade, 1, 1); gl.uniform1i(X.uEdges, 31); gl.uniform1i(X.uPass, 0); gl.bindSampler(0, sampler); gl.enable(gl.CULL_FACE); gl.bindVertexArray(api.warmVao);
                gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 1); gl.disable(gl.CULL_FACE); gl.bindVertexArray(null); gl.bindSampler(0, null);
            }
            if (sky.ready()) { gl.useProgram(sky.p); gl.bindVertexArray(skyVao); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.bindVertexArray(null); }
        },
        /** The sky gradient over the whole view (before anything else; no depth). c: the camera, col: the fog / horizon colour. */
        drawSky(c, col) {
            if (!sky.ready()) return;
            const S = sky.u;
            gl.useProgram(sky.p); gl.bindVertexArray(skyVao); gl.disable(gl.DEPTH_TEST); gl.depthMask(false);
            gl.uniform3f(S.uR, ...c.r); gl.uniform3f(S.uU, ...c.u); gl.uniform3f(S.uD, ...c.d); gl.uniform2f(S.uTan, c.tan * c.aspect, c.tan);
            gl.uniform3f(S.uHorizon, ...col); gl.uniform3f(S.uZenith, col[0] * 0.62, col[1] * 0.76, Math.min(1, col[2] * 1.02));
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            gl.depthMask(true); gl.enable(gl.DEPTH_TEST); gl.bindVertexArray(null);
        },
        setMips(on) { gl.samplerParameteri(sampler, gl.TEXTURE_MIN_FILTER, on ? gl.LINEAR_MIPMAP_LINEAR : gl.NEAREST); },
        clear() { [...nodes.keys()].forEach(free); pending.clear(); prefetched.clear(); drawList = []; shown = new Set(); leaving = []; want = have = wantAll = haveAll = gaps = 0; nearGap = true; },
        /** A finished job's mesh on the GPU. */
        upload(L, nx, nz, d) {
            const key = keyOf(L, nx, nz); pending.delete(key); free(key);
            const water = d.water ?? 0, n = {L, nx, nz, count: d.count - water, water, bytes: d.quads.byteLength, hgrid: d.hgrid, bgrid: d.bgrid, y0: d.y0, y1: d.y1, used: frameNo, vao: null, wvao: null, buf: null};
            if (d.count) {   // one buffer: the opaque quads, then the water's (a second vertex array starts there)
                n.buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, n.buf); gl.bufferData(gl.ARRAY_BUFFER, d.quads, gl.STATIC_DRAW);
                for (const [k, off] of [['vao', 0], ['wvao', n.count * 12]]) {
                    n[k] = gl.createVertexArray(); gl.bindVertexArray(n[k]);
                    gl.enableVertexAttribArray(0); gl.vertexAttribIPointer(0, 3, gl.UNSIGNED_INT, 12, off); gl.vertexAttribDivisor(0, 1);
                }
                gl.bindVertexArray(null);
            }
            n.faceOff = faceRuns(d.quads, n.count);
            nodes.set(key, n); bytes += n.bytes; quads += d.count; made++; if (d.cached) cached++;
            genMs.push(d.genMs); meshMs.push(d.meshMs); if (genMs.length > 60) { genMs.shift(); meshMs.shift(); }
            if ((api.log ??= []).length > 300) api.log.shift();   // the last jobs' timings (debugging: __demo.lodView.log)
            api.log.push({L, ms: Math.round(d.genMs), db: Math.round(d.dbMs), mesh: Math.round(d.meshMs), ...(d.parts ? Object.fromEntries(Object.entries(d.parts).map(([k, v]) => [k, Math.round(v)])) : {}), cached: d.cached});
        },
        /** Biome and surface height at a block column from the finest node on the GPU there (or null). */
        info(x, z) {
            for (let L = 0; L < LOD_LEVELS; L++) {
                const S = lodSize(L), n = nodes.get(keyOf(L, Math.floor(x / S), Math.floor(z / S)));
                if (!n?.hgrid) continue;
                const s = lodVoxel(L), i = Math.min(LOD_N - 1, Math.floor((x - n.nx * S) / s)), k = Math.min(LOD_N - 1, Math.floor((z - n.nz * S) / s));
                return {b: n.bgrid[k * LOD_N + i], h: n.hgrid[k * LOD_N + i]};
            }
            return null;
        },
        /** Pick this frame's nodes (draw list) and push jobs for the missing ones. o: {c (camera), far (blocks), covered(cx, cz),
         *  coverR (blocks round the target where exact chunks can be), visible(x0, y0, z0, x1, y1, z1) (camera-relative box test),
         *  epoch, onDone, viewR (blocks around the target that must be covered before the 3D view shows), pxScale (CSS pixels per
         *  radian of the view's height: H / 2 / tan(fov / 2))}.
         *  Jobs: nodes in view before the exact chunks' jobs (a gap first: no coarser node stands in), nodes out of view after them.
         *  jobs null: the draw list only (cheap: every frame, so the picks follow the camera; the job list is rebuilt less often).
         *  o.prefetch: the game data isn't in yet: jobs that make the nodes' voxels in view ahead (lod-voxel.js lodPrefetch). */
        schedule(jobs, o) {
            frameNo++;
            const ex = o.c.pos[0], ey = o.c.pos[1], ez = o.c.pos[2], far = o.far, Lmax = LOD_LEVELS - 1, Smax = lodSize(Lmax), splitK = o.pxScale / px;
            const draws = [], tx = o.target[0], tz = o.target[1];
            want = 0; have = 0; wantAll = 0; haveAll = 0; gaps = 0; nearGap = false;
            const covered = (L, nx, nz) => {   // every chunk of the node is drawn by the exact renderer
                if (L > 1) return false;
                const B = lodSize(L);
                if (Math.hypot(Math.max(nx * B - tx, 0, tx - nx * B - B), Math.max(nz * B - tz, 0, tz - nz * B - B)) > o.coverR) return false;
                const S = B / 16;
                for (let cz = nz * S; cz < nz * S + S; cz++) for (let cx = nx * S; cx < nx * S + S; cx++) if (!o.covered(cx, cz)) return false;
                return true;
            };
            const ready = n => !!n && (n.used = frameNo, true);
            const job = (L, nx, nz, d, gap, vis) => {
                if (!jobs) return;
                const key = keyOf(L, nx, nz);
                if (pending.has(key)) return;
                const pri = (vis ? (gap ? -3e5 : -1.5e5) + d * 0.5 : 3e4 + d) + (o.low ? 4e5 : 0);
                if (o.prefetch) {   // its voxels only, before the game data is in (they wait in that worker's memory); a few at a time,
                    // so the page's own work installing the game data keeps its share of the CPU
                    if (!prefetched.has(key) && vis && prefetching + jobs.lodvox < o.prefetch) {
                        jobs.lodvox = (jobs.lodvox ?? 0) + 1;
                        jobs.push({pri, key, set: pending, msg: {type: 'lodvox', L, nx, nz, fp: o.fp}, done: dd => { pending.delete(key); prefetching--; prefetched.set(key, dd.worker); }, sent: () => prefetching++, failed: () => prefetching--});
                    }
                    return;
                }
                const w = prefetched.get(key);   // the worker that made its voxels ahead meshes them
                jobs.push({pri, key, set: pending, prefer: w === undefined ? null : () => w, msg: {type: 'lod', L, nx, nz, fp: o.fp, prefer: w}, done: (dd, e) => { prefetched.delete(key); if (e !== o.epoch()) { pending.delete(key); return; } o.onDone(L, nx, nz, dd); }});
            };
            // returns the nodes that cover this one's area (null: none can, yet)
            const visit = (L, nx, nz, hasParent) => {
                const S = lodSize(L), x0 = nx * S, z0 = nz * S;
                // the far view is a circle round the view's target (the fog's centre); detail goes by the distance from the eye
                if (Math.hypot(Math.max(x0 - tx, 0, tx - x0 - S), Math.max(z0 - tz, 0, tz - z0 - S)) > far) return [];
                const dx = Math.max(x0 - ex, 0, ex - x0 - S), dz = Math.max(z0 - ez, 0, ez - z0 - S), dxz = Math.hypot(dx, dz);
                const n = nodes.get(keyOf(L, nx, nz)), y1 = n ? n.y1 : 200, y0 = n ? n.y0 : 0;
                const d = Math.hypot(dxz, Math.max(0, ey - y1, y0 - ey));
                const vis = o.visible(x0 - ex, (n ? y0 : -64) - ey, z0 - ez, x0 + S - ex, (n ? y1 : 320) - ey, z0 + S - ez);
                if (L > 0 && d < splitK * lodVoxel(L)) {   // its voxels would look bigger than px pixels: wants its children
                    const parts = [], ready_ = !!n;
                    let all = true;
                    for (let c = 0; c < 4; c++) { const p = visit(L - 1, nx * 2 + (c & 1), nz * 2 + (c >> 1), hasParent || ready_); if (p) parts.push(...p); else all = false; }
                    if (all) return parts;
                    if (ready(n)) return [n];          // a child is missing: this node stands in for all four
                    return parts.length ? (gaps++, parts) : null;
                }
                wantAll++; if (vis) want++;
                if (covered(L, nx, nz)) { haveAll++; if (vis) have++; return []; }
                if (ready(n)) { haveAll++; if (vis) have++; return [n]; }   // in view or not (draw culls): turning the view is no level change
                // not made yet: its children (from a closer view) stand in if they are all on the GPU
                const gap = !hasParent;
                job(L, nx, nz, d, gap, vis);
                if (L > 0) {
                    const kids = [];
                    for (let c = 0; c < 4; c++) { const k = nodes.get(keyOf(L - 1, nx * 2 + (c & 1), nz * 2 + (c >> 1))); if (k) kids.push(k); }
                    if (kids.length === 4) { kids.forEach(ready); return kids; }
                }
                if (gap && Math.max(Math.abs(x0 + S / 2 - tx) - S / 2, Math.abs(z0 + S / 2 - tz) - S / 2) < o.viewR) nearGap = true;
                return null;
            };
            for (let nz = Math.floor((tz - far) / Smax); nz <= Math.floor((tz + far) / Smax); nz++)
                for (let nx = Math.floor((tx - far) / Smax); nx <= Math.floor((tx + far) / Smax); nx++) {
                    const p = visit(Lmax, nx, nz, false);
                    if (p) draws.push(...p); else gaps++;
                }
            // nodes the view hasn't used for a while: freed (oldest first) once there are many
            if (jobs && (nodes.size > 900 || bytes > 160 * 1048576)) {
                const old = [...nodes.entries()].filter(([, n]) => frameNo - n.used > 60).sort((a, b) => a[1].used - b[1].used);
                for (const [k] of old.slice(0, Math.max(1, nodes.size - 700))) free(k);
            }
            if (o.prefetch) return;
            drawList = draws.filter(n => n.vao);
            // per node: the sides where the node beside isn't of its level (its edge walls show there), and whether exact chunks
            // can border it (its skirts)
            const picked = new Set(draws.map(n => keyOf(n.L, n.nx, n.nz)));
            for (const n of drawList) {
                const S = lodSize(n.L), x0 = n.nx * S, z0 = n.nz * S;
                n.edges = (picked.has(keyOf(n.L, n.nx + 1, n.nz)) ? 0 : 1) | (picked.has(keyOf(n.L, n.nx - 1, n.nz)) ? 0 : 2) | (picked.has(keyOf(n.L, n.nx, n.nz + 1)) ? 0 : 4) | (picked.has(keyOf(n.L, n.nx, n.nz - 1)) ? 0 : 8)
                    | (n.L <= 2 && Math.hypot(Math.max(x0 - tx, 0, tx - x0 - S), Math.max(z0 - tz, 0, tz - z0 - S)) < o.coverR + 32 ? 16 : 0);
                n.sink = n.L >= 1 && Math.hypot(Math.max(x0 - tx, 0, tx - x0 - S), Math.max(z0 - tz, 0, tz - z0 - S)) < o.coverR ? [lodVoxel(n.L) / 2 + 1, o.coverR] : null;
            }
            // level changes fade: a node that wasn't picked last time fades in, one that no longer is fades out over it
            const now = performance.now(), next = new Set(drawList);
            for (const n of drawList) if (!shown.has(n)) n.fadeIn = now;
            for (const n of shown) if (!next.has(n)) leaving.push({n, t: now});
            leaving = leaving.filter(l => now - l.t < FADE && !next.has(l.n) && nodes.get(keyOf(l.n.L, l.n.nx, l.n.nz)) === l.n);
            shown = next;
        },
        /** Draw the picked nodes: pass 0 the opaque faces (near first), pass 1 the water, blended over them (far first).
         *  u: {c, fog, tgt, day, skyCol, cover, tint, fluidY, yBase, clampY (no vertex above it: the nether's cut), visible, range, tick, pass,
         *  exactBox ([x0, z0, x1, z1] blocks round every exact chunk on the GPU, or null)} */
        draw(u) {
            if (!drawList.length || !api.hasFaces) return {calls: 0, tris: 0};
            const c = u.c, ex = c.pos[0], ey = c.pos[1], ez = c.pos[2], water = u.pass === 1;
            let U = null, cur = null;
            const use = P => {   // a program, with this pass's uniforms
                if (cur === P) return; cur = P; U = P.u; gl.useProgram(P.p);
                gl.uniformMatrix4fv(U.uVP, false, c.VP); gl.uniform2f(U.uTarget, ...u.tgt); gl.uniform2f(U.uFog, ...u.fog); gl.uniform1f(U.uDay, u.day);
                gl.uniform3f(U.uFogColor, ...u.skyCol); gl.uniform1i(U.uCov, covUnit); gl.uniform1i(U.uCover, u.cover ? 1 : 0);
                gl.uniform1i(U.uTex, 0); gl.uniform1i(U.uTexInfo, 3); gl.uniform1i(U.uTints, 4); gl.uniform1i(U.uFaces, faceUnit);
                gl.uniform1f(U.uTick, u.tick); gl.uniform1i(U.uPass, water ? 1 : 0); gl.uniform1f(U.uTime, performance.now() / 1000);
                gl.uniform2i(U.uCamChunk, Math.floor(ex / 16), Math.floor(ez / 16));
            };
            use(prog);
            gl.bindSampler(0, sampler); gl.enable(gl.CULL_FACE);
            // the water writes depth, a touch nearer than it is: where it overlaps the exact chunks' water at their edge (LOD_FS),
            // theirs (drawn next, the same surface) fails the depth test instead of blending a second layer over it
            if (water) { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-1, -4); }
            const now = performance.now(), fadeOf = new Map();
            for (const l of leaving) if (nodes.get(keyOf(l.n.L, l.n.nx, l.n.nz)) === l.n) fadeOf.set(l.n, [Math.min(1, (now - l.t) / FADE), 0]);
            const list = drawList.concat([...fadeOf.keys()]).filter(n => water ? n.water : n.count).map(n => { const S = lodSize(n.L); return [n, Math.hypot(n.nx * S + S / 2 - ex, n.nz * S + S / 2 - ez)]; })
                .sort((a, b) => water ? b[1] - a[1] : a[1] - b[1]);
            let calls = 0, tris = 0;
            for (const [n] of list) {
                const S = lodSize(n.L), s = lodVoxel(n.L), x0 = n.nx * S, z0 = n.nz * S;
                if (!u.visible(x0 - ex, n.y0 - ey, z0 - ez, x0 + S - ex, n.y1 - ey, z0 + S - ez)) continue;
                if (u.range) {   // a depth partition: only nodes reaching into [near, far] of the eye
                    const gx = Math.max(x0 - ex, 0, ex - x0 - S), gz = Math.max(z0 - ez, 0, ez - z0 - S), gy = Math.max(n.y0 - ey, 0, ey - n.y1);
                    const fx = Math.max(Math.abs(x0 - ex), Math.abs(x0 + S - ex)), fz = Math.max(Math.abs(z0 - ez), Math.abs(z0 + S - ez)), fy = Math.max(Math.abs(n.y0 - ey), Math.abs(n.y1 - ey));
                    if (Math.hypot(gx, gy, gz) > u.range[1] || Math.hypot(fx, fy, fz) < u.range[0]) continue;
                }
                const fo = fadeOf.get(n), fin = Math.min(1, (now - (n.fadeIn ?? 0)) / FADE);
                // nothing to discard: not fading, no exact chunk can be over it (the coverage test's range), no skirts
                const plain = !water && progX.ready() && !fo && fin >= 1 && !((n.edges ?? 31) & 16)
                    && (Math.max(Math.abs(x0 + S / 2 - ex), Math.abs(z0 + S / 2 - ez)) - S / 2 > (COV_RANGE + 2) * 16
                        // or no exact chunk on the GPU anywhere over the node (u.exactBox: their bounds in blocks, null if none): its
                        // coverage is 0 throughout, so the discarding shader would discard nothing (and costs the early depth test)
                        || api.plainWide && (!u.exactBox || x0 >= u.exactBox[2] || x0 + S <= u.exactBox[0] || z0 >= u.exactBox[3] || z0 + S <= u.exactBox[1]));
                use(plain ? progX : prog);
                gl.uniform3f(U.uOrigin, x0 - ex, u.yBase - ey, z0 - ez); gl.uniform1f(U.uScale, s);
                gl.uniform1f(U.uFluid, u.fluidY - u.yBase); gl.uniform1f(U.uClamp, (u.clampY ?? 1e9) - u.yBase); gl.uniform2i(U.uNodeChunk, x0 / 16, z0 / 16);
                gl.uniform4f(U.uTint, ...TINT[n.L], u.tint ? 0.45 : 0);
                gl.uniform1i(U.uEdges, fadeOf.has(n) ? 31 : n.edges ?? 31); gl.uniform2f(U.uSink, ...(n.sink ?? [0, 0]));
                if (fo) gl.uniform2f(U.uFade, fo[0], 0); else gl.uniform2f(U.uFade, fin, 1);
                const k = water ? n.water : n.count;
                gl.bindVertexArray(water ? n.wvao : n.vao);
                const fo2 = !water && api.faceCull && n.faceOff;
                if (fo2) {   // only the faces that can face the eye: +X faces only east of the node's west side, and so on
                    const can = [ex > x0, ex < x0 + S, ey > n.y0 - 2 * s - 16, ey < n.y1 + 16, ez > z0, ez < z0 + S];   // (y: room for a near node sunk under the exact chunks, uSink)
                    gl.bindBuffer(gl.ARRAY_BUFFER, n.buf);
                    for (let f = 0; f < 6;) {
                        if (!can[f]) { f++; continue; }
                        let g = f; while (g < 6 && can[g]) g++;
                        const a = fo2[f], b = fo2[g];
                        if (b > a) { gl.vertexAttribIPointer(0, 3, gl.UNSIGNED_INT, 12, a * 12); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, b - a); calls++; tris += (b - a) * 2; }
                        f = g;
                    }
                    gl.vertexAttribIPointer(0, 3, gl.UNSIGNED_INT, 12, 0);
                } else { gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, k); calls++; tris += k * 2; }
            }
            gl.bindVertexArray(null); gl.disable(gl.CULL_FACE); gl.bindSampler(0, null);
            if (water) { gl.disable(gl.POLYGON_OFFSET_FILL); gl.disable(gl.BLEND); }
            return {calls, tris};
        },
    };
    return api;
}
