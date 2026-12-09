// player-models.js — players drawn in the 3D world (the Server map, server-map.js): the skin viewer's model (src/lib/skin3d.ts:
// the same boxes, sizes and texture layout, both layers, classic or slim arms, a cape) at true scale, drawn by main.js's own
// WebGL context after the opaque chunks (its depth buffer: hidden behind blocks, seen in doorways). main.js calls
// globalThis.__draw3dExtra(gl, c) at that point; c.VP is the view-projection of positions relative to the camera, c.pos.
//
// Model space: 1 unit = 1 skin pixel, feet at y = 0, facing +z, the wearer's right arm at -x (as skin3d.ts).

const VS = `#version 300 es
layout(location=0) in vec3 p; layout(location=1) in vec2 uv; layout(location=2) in float shade;
uniform mat4 uVP, uModel; out vec2 vUv; out float vShade;
void main() { vUv = uv; vShade = shade; gl_Position = uVP * uModel * vec4(p, 1.0); }`;
const FS = `#version 300 es
precision mediump float; in vec2 vUv; in float vShade; uniform sampler2D uTex; uniform bool uOuter; uniform vec2 uSL; uniform float uDay; out vec4 o;
float curve(float l) { float f = l / 15.0, b = f / (4.0 - 3.0 * f), g = 1.0 - b; return mix(b, 1.0 - g * g * g * g, 0.5); }
void main() {
  vec4 c = texture(uTex, vUv); if (uOuter && c.a < 0.5) discard;
  // lit as the world's blocks are (main.js FACE_FS): the sky light and block light where the player's eyes are, through the
  // game's light curve; torchlight warm, the sky by the time of day; never quite black
  vec3 sky = vec3(curve(uSL.x)) * mix(vec3(0.16, 0.2, 0.34), vec3(1.0), uDay), blk = vec3(curve(uSL.y)) * vec3(1.0, 0.85, 0.62);
  o = vec4(c.rgb * vShade * max(max(sky, blk), vec3(0.09)), 1.0);
}`;
const UNIT = 8;   // (a texture unit main.js doesn't use)

// ---- column-major 4x4 matrices -------------------------------------------------------------------------------------------
const ident = () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
function mul(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; }
    return o;
}
const trans = (x, y, z) => { const m = ident(); m[12] = x; m[13] = y; m[14] = z; return m; };
const scale = s => { const m = ident(); m[0] = m[5] = m[10] = s; return m; };
function rotX(a) { const m = ident(), c = Math.cos(a), s = Math.sin(a); m[5] = c; m[6] = s; m[9] = -s; m[10] = c; return m; }
function rotY(a) { const m = ident(), c = Math.cos(a), s = Math.sin(a); m[0] = c; m[2] = -s; m[8] = s; m[10] = c; return m; }
function rotZ(a) { const m = ident(), c = Math.cos(a), s = Math.sin(a); m[0] = c; m[1] = s; m[4] = -s; m[5] = c; return m; }

/** A box's faces as triangles [x y z u v shade]: from a to b (inflated by inf), textured from (u, v) with size (w, h, d) on a
 *  tw x th texture, the game's layout (as skin3d.ts box()). */
function box(a, b, u, v, w, h, d, tw, th, inf = 0) {
    const [x0, y0, z0] = [a[0] - inf, a[1] - inf, a[2] - inf], [x1, y1, z1] = [b[0] + inf, b[1] + inf, b[2] + inf];
    const faces = [
        [[[x0, y1, z1], [x1, y1, z1], [x1, y0, z1], [x0, y0, z1]], [u + d, v + d, w, h], 1.0],           // front (+z)
        [[[x1, y1, z0], [x0, y1, z0], [x0, y0, z0], [x1, y0, z0]], [u + 2 * d + w, v + d, w, h], 0.8],   // back
        [[[x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [x0, y0, z0]], [u, v + d, d, h], 0.86],             // the wearer's right (-x)
        [[[x1, y1, z1], [x1, y1, z0], [x1, y0, z0], [x1, y0, z1]], [u + d + w, v + d, d, h], 0.86],     // left (+x)
        [[[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], [u + d, v, w, d], 1.05],             // top
        [[[x0, y0, z1], [x1, y0, z1], [x1, y0, z0], [x0, y0, z0]], [u + d + w, v, w, d], 0.7],          // bottom
    ];
    const out = [];
    for (const [c, [fu, fv, fw, fh], sh] of faces) {
        const l = fu / tw, r = (fu + fw) / tw, t = fv / th, bt = (fv + fh) / th, uv = [[l, t], [r, t], [r, bt], [l, bt]];
        for (const i of [0, 1, 2, 0, 2, 3]) out.push(...c[i], ...uv[i], sh);
    }
    return out;
}

/** The parts: their pivot (joint), box, and where the inner and outer layers sit on a 64 x 64 skin (skin3d.ts skinParts). */
function parts(slim) {
    const aw = slim ? 3 : 4;
    return [
        {name: 'head', pivot: [0, 24, 0], a: [-4, 24, -4], b: [4, 32, 4], inner: [0, 0], outer: [32, 0], size: [8, 8, 8], inf: 0.5},
        {name: 'body', pivot: [0, 24, 0], a: [-4, 12, -2], b: [4, 24, 2], inner: [16, 16], outer: [16, 32], size: [8, 12, 4], inf: 0.25},
        {name: 'rightArm', pivot: [-5, 22, 0], a: [-4 - aw, 12, -2], b: [-4, 24, 2], inner: [40, 16], outer: [40, 32], size: [aw, 12, 4], inf: 0.25},
        {name: 'leftArm', pivot: [5, 22, 0], a: [4, 12, -2], b: [4 + aw, 24, 2], inner: [32, 48], outer: [48, 48], size: [aw, 12, 4], inf: 0.25},
        {name: 'rightLeg', pivot: [-2, 12, 0], a: [-4, 0, -2], b: [0, 12, 2], inner: [0, 16], outer: [0, 32], size: [4, 12, 4], inf: 0.25},
        {name: 'leftLeg', pivot: [2, 12, 0], a: [0, 0, -2], b: [4, 12, 2], inner: [16, 48], outer: [0, 48], size: [4, 12, 4], inf: 0.25},
    ];
}

export function playerRenderer(gl) {
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog);
    const U = {}; for (const n of ['uVP', 'uModel', 'uTex', 'uOuter', 'uSL', 'uDay']) U[n] = gl.getUniformLocation(prog, n);
    const mesh = data => {
        const vao = gl.createVertexArray(), buf = gl.createBuffer();
        gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
        gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 24, 12);
        gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 24, 20);
        gl.bindVertexArray(null);
        return {vao, count: data.length / 6};
    };
    const models = new Map();   // slim → [{part, inner, outer}]
    const modelOf = slim => {
        if (!models.has(slim)) models.set(slim, parts(slim).map(p => ({p,
            inner: mesh(box(p.a, p.b, ...p.inner, ...p.size, 64, 64)), outer: mesh(box(p.a, p.b, ...p.outer, ...p.size, 64, 64, p.inf))})));
        return models.get(slim);
    };
    const cape = mesh(box([-5, 8, 0], [5, 24, 1], 0, 0, 10, 16, 1, 64, 32));   // (turned round onto the back when drawn)
    const textures = new WeakMap();   // an image → its texture
    const tex = img => {
        let t = textures.get(img);
        if (!t) {
            t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + UNIT); gl.bindTexture(gl.TEXTURE_2D, t);
            const flip = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL), pre = gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL);   // (main.js's, put back after)
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flip); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, pre);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            textures.set(img, t);
        }
        return t;
    };

    /** list: [{x, y (the feet), z, yaw, pitch (degrees, as the game), walk (0-1: how much they're walking), phase (the stride's,
     *  radians), swing (0-1 through an arm swing, or 0), sneak, lie (0-1: lying flat), glide, swim, sky and block (the light
     *  levels 0-15 where they are; full daylight if not known), skin: {img, slim, cape}}]; day: the sun (0-1, main.js uDay) */
    return function draw(c, list, day = 1) {
        if (!list.length) return;
        gl.useProgram(prog); gl.uniformMatrix4fv(U.uVP, false, c.VP); gl.uniform1i(U.uTex, UNIT); gl.uniform1f(U.uDay, day);
        gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND); gl.depthMask(true); gl.activeTexture(gl.TEXTURE0 + UNIT);
        for (const P of list) {
            if (!P.skin?.img) continue;
            // lying flat (lie 0-1: swimming or gliding with an elytra): the whole model tipped forward about the hips to the way
            // they look (flat when looking ahead), and lowered into the low box the game gives them then
            const lie = P.lie ?? 0, pitch = P.pitch * Math.PI / 180, tilt = lie * Math.max(0.2, Math.min(2.9, Math.PI / 2 + pitch));
            let root = mul(trans(P.x - c.pos[0], P.y - c.pos[1], P.z - c.pos[2]), mul(scale(0.9375 / 16), rotY(-P.yaw * Math.PI / 180)));
            if (tilt) root = mul(root, mul(trans(0, 12 - 7 * lie, 0), mul(rotX(tilt), trans(0, -12, 0))));
            // the walk (its stride from phase, how far into it from walk), an arm swing (hitting, using, placing: 0-1 through it)
            // and sneaking (as the game's model: body leant 0.5 rad, head and arms lower, legs back)
            const stride = Math.sin(P.phase ?? 0) * 0.7 * P.walk, hit = P.swing ? Math.sin(P.swing * Math.PI) : 0, sn = P.sneak;
            // arms: walking (or sneaking), else gliding (held a little out from the sides) or swimming (a slow stroke overhead)
            const stroke = P.swim ? Math.sin(performance.now() / 260) : 0, mix = (a, b) => a * (1 - lie) + b * lie;
            const rx = mix(-stride - 1.4 * hit + (sn ? 0.4 : 0), P.swim ? -2.4 - 0.5 * stroke : 0), lx = mix(stride + (sn ? 0.4 : 0), P.swim ? -2.4 + 0.5 * stroke : 0);
            const out = lie * (P.swim ? 0.35 + 0.25 * stroke : 0.3);
            const legs = stride * (P.swim ? 0.5 : 1), spread = P.glide ? lie * 0.12 : 0;
            const rot = {head: rotX(Math.max(-1.5, Math.min(1.5, pitch - tilt))), body: sn ? rotX(0.5) : null,
                rightArm: mul(rotZ(-out), rotX(rx)), leftArm: mul(rotZ(out), rotX(lx)),
                rightLeg: mul(rotZ(-spread), rotX(legs)), leftLeg: mul(rotZ(spread), rotX(-legs))};
            const off = sn ? {head: [0, -4.2, 0], body: [0, -3.2, 0], rightArm: [0, -3.2, 0], leftArm: [0, -3.2, 0], rightLeg: [0, -0.2, -4], leftLeg: [0, -0.2, -4]} : {};
            gl.uniform2f(U.uSL, P.sky ?? 15, P.block ?? 0);
            gl.bindTexture(gl.TEXTURE_2D, tex(P.skin.img));
            for (const {p, inner, outer} of modelOf(!!P.skin.slim)) {
                const r = rot[p.name], o = off[p.name];
                let m = r ? mul(trans(...p.pivot), mul(r, trans(-p.pivot[0], -p.pivot[1], -p.pivot[2]))) : null;
                if (o) m = mul(trans(...o), m ?? ident());
                m = m ? mul(root, m) : root;
                gl.uniformMatrix4fv(U.uModel, false, m);
                gl.uniform1i(U.uOuter, 0); gl.bindVertexArray(inner.vao); gl.drawArrays(gl.TRIANGLES, 0, inner.count);
                gl.uniform1i(U.uOuter, 1); gl.bindVertexArray(outer.vao); gl.drawArrays(gl.TRIANGLES, 0, outer.count);
            }
            if (P.skin.cape) {   // hanging from the shoulders, swung back a little more while walking
                gl.bindTexture(gl.TEXTURE_2D, tex(P.skin.cape));
                const m = mul(root, mul(trans(0, 24 - (sn ? 3.2 : 0), -2), mul(rotX(0.1 + 0.35 * P.walk + (sn ? 0.5 : 0)), mul(rotY(Math.PI), trans(0, -24, 0)))));
                gl.uniformMatrix4fv(U.uModel, false, m); gl.uniform1i(U.uOuter, 0);
                gl.bindVertexArray(cape.vao); gl.drawArrays(gl.TRIANGLES, 0, cape.count);
            }
        }
        gl.bindVertexArray(null); gl.enable(gl.CULL_FACE);
    };
}
