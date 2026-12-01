// lod-view.js — the far terrain's voxel LOD on the main thread: which nodes the view wants (a quadtree around the camera),
// their worker jobs, their GPU buffers and the draw. The nodes themselves are made in the workers (lod-voxel.js).
//
// Selection: the coarsest level's nodes (2048 blocks) within the far view radius, each split into its 4 children while the
// camera is closer than SPLIT x its size: every level covers a ring about 4x the area of the one below, and a voxel of s
// blocks is never seen from nearer than ~SPLIT x 16 s blocks. Drawing: a wanted node that isn't made yet is stood in for by
// its parent (zooming in) or its children (zooming out) when those are on the GPU; nodes are never drawn on top of each other.
// Chunks of the exact world switch the LOD off beneath them (the coverage texture main.js keeps for the chunks on the GPU),
// so the seam has neither gaps nor z-fighting; nodes entirely under exact chunks are neither drawn nor made.
import {LOD_N, LOD_LEVELS, lodSize, lodVoxel} from './lod-voxel.js';

const SPLIT = 2.6;            // split a node when the camera is closer than SPLIT x its size
const COV_RANGE = 60;         // the coverage texture wraps every 128 chunks: only look it up this near the camera (chunks)
const TINT = [[1, 0.55, 0.1], [0.95, 0.3, 0.6], [0.55, 0.35, 1], [0.2, 0.6, 1], [0.2, 0.9, 0.9], [0.9, 0.9, 0.2]];

const LOD_VS = `#version 300 es
precision highp float; precision highp int;
layout(location=0) in uvec2 aQuad;
uniform mat4 uVP; uniform vec3 uOrigin; uniform float uScale, uFluid, uDay; uniform vec2 uTarget, uFog;
out vec3 vColor; out float vFog; out vec2 vLocal, vNrm; flat out int vSkirt;
const float SHADE[6] = float[6](0.6, 0.6, 1.0, 0.5, 0.8, 0.8);   // the game's face shading: east/west, top, bottom, south/north
void main() {
  uint a = aQuad.x, b = aQuad.y;
  int face = int((a >> 20u) & 7u);
  float w = float(((a >> 23u) & 31u) + 1u), h = float((b & 255u) + 1u), cu = float(gl_VertexID & 1), cv = float(gl_VertexID >> 1);
  if (face == 0 || face == 2 || face == 5) { float t = cu; cu = cv; cv = t; }   // counter-clockwise seen from outside
  vec3 p = vec3(float(a & 63u), float((a >> 12u) & 255u), float((a >> 6u) & 63u)), off;
  if (face < 2) off = vec3(face == 0 ? 1.0 : 0.0, cv * h, cu * w);
  else if (face < 4) off = vec3(cu * w, face == 2 ? 1.0 : 0.0, cv * h);
  else off = vec3(cu * w, cv * h, face == 4 ? 1.0 : 0.0);
  vec3 lp = (p + off) * uScale;
  if (((a >> 28u) & 1u) == 1u) lp.y = uFluid;   // the sea's (or lava sea's) surface, not the voxel's top
  // the coverage test looks at the voxel's own column: side faces are nudged into it
  vNrm = face == 0 ? vec2(1.0, 0.0) : face == 1 ? vec2(-1.0, 0.0) : face == 4 ? vec2(0.0, 1.0) : face == 5 ? vec2(0.0, -1.0) : vec2(0.0);
  vLocal = lp.xz - vNrm * 0.5;
  vSkirt = int((a >> 29u) & 1u);
  vec3 rgb = vec3(float((b >> 8u) & 255u), float((b >> 16u) & 255u), float(b >> 24u)) / 255.0;
  vColor = rgb * SHADE[face] * mix(vec3(0.16, 0.2, 0.34), vec3(1.0), uDay);
  vec3 pos = uOrigin + lp;
  vFog = smoothstep(uFog.x, uFog.y, length(pos.xz - uTarget));
  gl_Position = uVP * vec4(pos, 1.0);
}`;
const LOD_FS = `#version 300 es
precision highp float; precision highp int;
uniform sampler2D uCov; uniform ivec2 uNodeChunk, uCamChunk; uniform int uCover; uniform vec3 uFogColor; uniform vec4 uTint;
in vec3 vColor; in float vFog; in vec2 vLocal, vNrm; flat in int vSkirt; out vec4 o;
bool covered(vec2 p) {   // an exact chunk is drawn at this local position
  ivec2 ch = uNodeChunk + ivec2(floor(p / 16.0)), dd = abs(ch - uCamChunk);
  return max(dd.x, dd.y) < ${COV_RANGE} && texelFetch(uCov, ch & 127, 0).r > 0.5;
}
void main() {
  if (uCover == 1) {
    if (covered(vLocal)) discard;
    if (vSkirt == 1 && !covered(vLocal + vNrm)) discard;   // a skirt only closes the seam with an exact chunk
  } else if (vSkirt == 1) discard;
  o = vec4(mix(mix(vColor, uTint.rgb, uTint.a), uFogColor, vFog), 1.0);
}`;

/** gl: the page's WebGL 2 context; program(vs, fs) → {p, u}; covUnit: the texture unit of the chunk coverage texture.
 *  dim: {yBase (block y of voxel layer 0), fluidY (the default fluid's surface, or null)}. */
export function createLodView(gl, program, covUnit) {
    const prog = program(LOD_VS, LOD_FS), U = prog.u;
    const nodes = new Map(), pending = new Set();
    let bytes = 0, frameNo = 0, drawList = [], want = 0, have = 0, wantAll = 0, haveAll = 0, gaps = 0, nearGap = false, quads = 0, made = 0, cached = 0, genMs = [], meshMs = [];
    const keyOf = (L, nx, nz) => L * 2 ** 42 + (nx + 2 ** 20) * 2 ** 21 + nz + 2 ** 20;   // a number: |nx|, |nz| < 2^20 inside the world border
    function free(key) { const n = nodes.get(key); if (!n) return; if (n.vao) { gl.deleteVertexArray(n.vao); gl.deleteBuffer(n.buf); } bytes -= n.bytes; quads -= n.count; nodes.delete(key); }
    const api = {
        get bytes() { return bytes; }, get nodes() { return nodes; },
        get progress() { return {have, want}; }, get nearReady() { return !nearGap; },
        stats() { const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0; return {nodes: nodes.size, drawn: drawList.length, have, want, haveAll, wantAll, gaps, quads, made, cached, genMs: avg(genMs), meshMs: avg(meshMs), MB: bytes / 1048576}; },
        clear() { [...nodes.keys()].forEach(free); pending.clear(); drawList = []; want = have = wantAll = haveAll = gaps = 0; nearGap = true; },
        /** A finished job's mesh on the GPU. */
        upload(L, nx, nz, d) {
            const key = keyOf(L, nx, nz); pending.delete(key); free(key);
            const n = {L, nx, nz, count: d.count, bytes: d.quads.byteLength, hgrid: d.hgrid, bgrid: d.bgrid, y0: d.y0, y1: d.y1, used: frameNo, vao: null, buf: null};
            if (d.count) {
                n.vao = gl.createVertexArray(); n.buf = gl.createBuffer();
                gl.bindVertexArray(n.vao); gl.bindBuffer(gl.ARRAY_BUFFER, n.buf); gl.bufferData(gl.ARRAY_BUFFER, d.quads, gl.STATIC_DRAW);
                gl.enableVertexAttribArray(0); gl.vertexAttribIPointer(0, 2, gl.UNSIGNED_INT, 8, 0); gl.vertexAttribDivisor(0, 1);
                gl.bindVertexArray(null);
            }
            nodes.set(key, n); bytes += n.bytes; quads += n.count; made++; if (d.cached) cached++;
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
         *  epoch, onDone, viewR (blocks around the target that must be covered before the 3D view shows)}.
         *  Jobs: nodes in view before the exact chunks' jobs (a gap first: no coarser node stands in), nodes out of view after them. */
        schedule(jobs, o) {
            frameNo++;
            const ex = o.c.pos[0], ey = o.c.pos[1], ez = o.c.pos[2], far = o.far, Lmax = LOD_LEVELS - 1, Smax = lodSize(Lmax);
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
                const key = keyOf(L, nx, nz);
                if (pending.has(key)) return;
                const pri = vis ? (gap ? -3e5 : -1.5e5) + d * 0.5 : 3e4 + d;
                jobs.push({pri, key, set: pending, msg: {type: 'lod', L, nx, nz, fp: o.fp}, done: (dd, e) => { if (e !== o.epoch()) { pending.delete(key); return; } o.onDone(L, nx, nz, dd); }});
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
                if (L > 0 && d < SPLIT * S) {   // wants its children
                    const parts = [], ready_ = !!n;
                    let all = true;
                    for (let c = 0; c < 4; c++) { const p = visit(L - 1, nx * 2 + (c & 1), nz * 2 + (c >> 1), hasParent || ready_); if (p) parts.push(...p); else all = false; }
                    if (all) return parts;
                    if (ready(n)) return [n];          // a child is missing: this node stands in for all four
                    return parts.length ? (gaps++, parts) : null;
                }
                wantAll++; if (vis) want++;
                if (covered(L, nx, nz)) { haveAll++; if (vis) have++; return []; }
                if (ready(n)) { haveAll++; if (vis) have++; return vis ? [n] : []; }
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
            if (nodes.size > 900 || bytes > 160 * 1048576) {
                const old = [...nodes.entries()].filter(([, n]) => frameNo - n.used > 60).sort((a, b) => a[1].used - b[1].used);
                for (const [k] of old.slice(0, Math.max(1, nodes.size - 700))) free(k);
            }
            drawList = draws.filter(n => n.vao);
        },
        /** Draw the picked nodes. u: {c, fog, tgt, day, skyCol, cover, tint, fluidY, yBase, visible} */
        draw(u) {
            if (!drawList.length) return {calls: 0, tris: 0};
            const c = u.c, ex = c.pos[0], ey = c.pos[1], ez = c.pos[2];
            gl.useProgram(prog.p);
            gl.uniformMatrix4fv(U.uVP, false, c.VP); gl.uniform2f(U.uTarget, ...u.tgt); gl.uniform2f(U.uFog, ...u.fog); gl.uniform1f(U.uDay, u.day);
            gl.uniform3f(U.uFogColor, ...u.skyCol); gl.uniform1i(U.uCov, covUnit); gl.uniform1i(U.uCover, u.cover ? 1 : 0);
            gl.uniform2i(U.uCamChunk, Math.floor(ex / 16), Math.floor(ez / 16));
            gl.enable(gl.CULL_FACE);
            const list = drawList.map(n => { const S = lodSize(n.L); return [n, Math.hypot(n.nx * S + S / 2 - ex, n.nz * S + S / 2 - ez)]; }).sort((a, b) => a[1] - b[1]);
            let calls = 0, tris = 0;
            for (const [n] of list) {
                const S = lodSize(n.L), s = lodVoxel(n.L), x0 = n.nx * S, z0 = n.nz * S;
                if (!u.visible(x0 - ex, n.y0 - ey, z0 - ez, x0 + S - ex, n.y1 - ey, z0 + S - ez)) continue;
                if (u.range) {   // a depth partition: only nodes reaching into [near, far] of the eye
                    const gx = Math.max(x0 - ex, 0, ex - x0 - S), gz = Math.max(z0 - ez, 0, ez - z0 - S), gy = Math.max(n.y0 - ey, 0, ey - n.y1);
                    const fx = Math.max(Math.abs(x0 - ex), Math.abs(x0 + S - ex)), fz = Math.max(Math.abs(z0 - ez), Math.abs(z0 + S - ez)), fy = Math.max(Math.abs(n.y0 - ey), Math.abs(n.y1 - ey));
                    if (Math.hypot(gx, gy, gz) > u.range[1] || Math.hypot(fx, fy, fz) < u.range[0]) continue;
                }
                gl.uniform3f(U.uOrigin, x0 - ex, u.yBase - ey, z0 - ez); gl.uniform1f(U.uScale, s);
                gl.uniform1f(U.uFluid, u.fluidY - u.yBase); gl.uniform2i(U.uNodeChunk, x0 / 16, z0 / 16);
                gl.uniform4f(U.uTint, ...TINT[n.L], u.tint ? 0.45 : 0);
                gl.bindVertexArray(n.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n.count);
                calls++; tris += n.count * 2;
            }
            gl.bindVertexArray(null); gl.disable(gl.CULL_FACE);
            return {calls, tris};
        },
    };
    return api;
}
