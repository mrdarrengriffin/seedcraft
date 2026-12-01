// entities.js — block entities that have no JSON geometry in the game's data, rebuilt as quads.
//
// Since 26.x beds, signs, hanging signs and the bell's frame are ordinary JSON block models, so they
// already go through assets.js. What is still drawn by Java code (BlockEntityRenderers) is rebuilt here
// from the vanilla model definitions — the same boxes (ModelPart cubes: texture offset, origin, size,
// inflation), the same texture layout and the same renderer transforms — and textured with the
// game's own entity textures (textures/entity/**), which the compiler puts in a 64x64 texture array.
//
// Each model is a list of quads: {c: 4 corners in block units, uv: 4 [u,v] in texture pixels, tex,
// tint, n: outward normal}. assets.js turns them into the same quad table as every other block.

const HORIZ_YROT = {south: 0, west: 90, north: 180, east: 270};    // Direction.toYRot()
const DATA2D = {south: 0, west: 1, north: 2, east: 3};             // Direction.get2DDataValue()
export const DYES = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];
// DyeColor texture diffuse colours (banners use them for the base layer)
export const DYE_RGB = [0xF9FFFE, 0xF9801D, 0xC74EBD, 0x3AB3DA, 0xFED83D, 0x80C71F, 0xF38BAA, 0x474F52, 0x9D9D97, 0x169C9C, 0x8932B8, 0x3C44AA, 0x835432, 0x5E7C16, 0xB02E26, 0x1D1D21];

// ---- 4x4 affine maths (column vectors, row-major arrays of 12: [r00 r01 r02 t0 | r10 … | r20 …]) ----
const I = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const mul = (a, b) => {   // a · b
    const o = new Array(12);
    for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 3; c++) o[r * 4 + c] = a[r * 4] * b[c] + a[r * 4 + 1] * b[4 + c] + a[r * 4 + 2] * b[8 + c];
        o[r * 4 + 3] = a[r * 4] * b[3] + a[r * 4 + 1] * b[7] + a[r * 4 + 2] * b[11] + a[r * 4 + 3];
    }
    return o;
};
const T = (x, y, z) => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z];
const S = (x, y, z) => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0];
const RX = a => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0]; };
const RY = a => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0]; };
const RZ = a => { const c = Math.cos(a), s = Math.sin(a); return [c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0]; };
const chain = (...ms) => ms.reduce((a, b) => mul(a, b), I());
const apply = (m, p) => [m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3], m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7], m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11]];
const applyV = (m, p) => [m[0] * p[0] + m[1] * p[1] + m[2] * p[2], m[4] * p[0] + m[5] * p[1] + m[6] * p[2], m[8] * p[0] + m[9] * p[1] + m[10] * p[2]];
const deg = d => d * Math.PI / 180;
/** ModelPart pose: translate to the pivot, then rotationZYX(z, y, x). */
const pose = (x, y, z, rx = 0, ry = 0, rz = 0) => chain(T(x, y, z), RZ(rz), RY(ry), RX(rx));

// ---- ModelPart.Cube: the 6 faces of a box with the standard entity texture layout ----
// vertices and UV corners exactly as the game builds them (Polygon: v0->(u1,v0) v1->(u0,v0) v2->(u0,v1) v3->(u1,v1))
function cube(u, v, x, y, z, w, h, d, g = 0, only = null) {
    const x0 = x - g, y0 = y - g, z0 = z - g, x1 = x + w + g, y1 = y + h + g, z1 = z + d + g;
    const A = [x0, y0, z0], B = [x1, y0, z0], C = [x1, y1, z0], D = [x0, y1, z0], E = [x0, y0, z1], F = [x1, y0, z1], G = [x1, y1, z1], H = [x0, y1, z1];
    const u1 = u + d, u2 = u + d + w, u3 = u + d + w + w, u4 = u + d + w + d, u5 = u + d + w + d + w, v1 = v + d, v2 = v + d + h;
    const P = (dir, vs, a, b, c, e, n) => ({dir, vs, uv: [[c, b], [a, b], [a, e], [c, e]], n});
    const faces = [
        P('down', [F, E, A, B], u1, v, u2, v1, [0, -1, 0]), P('up', [C, D, H, G], u2, v1, u3, v, [0, 1, 0]),
        P('west', [A, E, H, D], u, v1, u1, v2, [-1, 0, 0]), P('north', [B, A, D, C], u1, v1, u2, v2, [0, 0, -1]),
        P('east', [F, B, C, G], u2, v1, u4, v2, [1, 0, 0]), P('south', [E, F, G, H], u4, v1, u5, v2, [0, 0, 1]),
    ];
    return only ? faces.filter(f => only.includes(f.dir)) : faces;
}
/** Model-space cubes (pixels) through a transform (pixels -> block units) into quads. */
function bake(parts, m, tex, tint = 0) {
    const out = [];
    for (const {cubes, pm = I(), tex: t} of parts) {
        const full = mul(m, pm);
        for (const f of cubes) {
            if (Math.abs(f.uv[0][0] - f.uv[1][0]) < 1e-6 && Math.abs(f.uv[0][1] - f.uv[2][1]) < 1e-6) continue;   // empty texture rect
            let c = f.vs.map(p => apply(full, p)), uv = f.uv.map(x => x.slice());
            const n = applyV(full, f.n), L = Math.hypot(...n); n[0] /= L; n[1] /= L; n[2] /= L;
            const e1 = [c[1][0] - c[0][0], c[1][1] - c[0][1], c[1][2] - c[0][2]], e2 = [c[2][0] - c[0][0], c[2][1] - c[0][1], c[2][2] - c[0][2]];
            const cr = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
            if (cr[0] * n[0] + cr[1] * n[1] + cr[2] * n[2] < 0) { c = [c[0], c[3], c[2], c[1]]; uv = [uv[0], uv[3], uv[2], uv[1]]; }   // counter-clockwise from outside
            out.push({c, uv, tex: t ?? tex, tint, n});
        }
    }
    return out;
}
const PX = S(1 / 16, 1 / 16, 1 / 16);
const yawAbout = a => chain(T(0.5, 0, 0.5), RY(a), T(-0.5, 0, -0.5));

// ---- the models -----------------------------------------------------------------------------
function chest(tex, props) {
    const type = props.type ?? 'single', facing = props.facing ?? 'north';
    let parts;
    if (type === 'single') parts = [cube(0, 19, 1, 0, 1, 14, 10, 14), cube(0, 0, 1, 9, 1, 14, 5, 14), cube(0, 0, 7, 7, 15, 2, 4, 1)];
    else if (type === 'left') parts = [cube(0, 19, 0, 0, 1, 15, 10, 14), cube(0, 0, 0, 9, 1, 15, 5, 14), cube(0, 0, 0, 7, 15, 1, 4, 1)];
    else parts = [cube(0, 19, 1, 0, 1, 15, 10, 14), cube(0, 0, 1, 9, 1, 15, 5, 14), cube(0, 0, 15, 7, 15, 1, 4, 1)];
    const t = type === 'single' ? tex : tex + '_' + type;
    // ChestRenderer: rotate about the block centre by -facing.toYRot(); the model faces south
    return bake(parts.map(cubes => ({cubes})), chain(yawAbout(deg(-HORIZ_YROT[facing])), PX), t);
}
function shulker(tex, props) {
    const facing = props.facing ?? 'up';
    const R = {down: RX(Math.PI), up: I(), north: chain(RX(Math.PI / 2), RY(0), RZ(Math.PI)), south: RX(Math.PI / 2),
        west: chain(RX(Math.PI / 2), RZ(Math.PI / 2)), east: chain(RX(Math.PI / 2), RZ(-Math.PI / 2))}[facing];
    // ShulkerBoxRenderer: translate(.5), rotate(facing), scale(1,-1,-1), translate(0,-1,0); ShulkerModel parts sit at y 24
    const m = chain(T(0.5, 0.5, 0.5), R, S(1, -1, -1), T(0, -1, 0), PX, T(0, 24, 0));
    return bake([{cubes: cube(0, 28, -8, -8, -8, 16, 8, 16)}, {cubes: cube(0, 0, -8, -16, -8, 16, 12, 16)}], m, tex);
}
function bellBody() {
    return bake([{cubes: cube(0, 0, 5, 6, 5, 6, 7, 6)}, {cubes: cube(0, 13, 4, 4, 4, 8, 2, 8)}], PX, 'entity/bell/bell_body');
}
function conduit() { return bake([{cubes: cube(0, 0, 5, 5, 5, 6, 6, 6)}], PX, 'entity/conduit/base'); }
function decoratedPot(props) {
    const facing = props.facing ?? 'north';
    const m = chain(yawAbout(deg(180 - HORIZ_YROT[facing])), PX), base = 'entity/decorated_pot/decorated_pot_base', side = 'entity/decorated_pot/decorated_pot_side';
    const plate = cube(-14, 13, 0, 0, 0, 14, 0, 14), wall = cube(1, 0, 0, 0, 0, 14, 16, 0, 0, ['north']);
    return bake([
        {cubes: [...cube(0, 0, 4, 17, 4, 8, 3, 8, -0.1), ...cube(0, 5, 5, 20, 5, 6, 1, 6, 0.2)], pm: pose(0, 37, 16, Math.PI)},
        {cubes: plate, pm: pose(1, 16, 1)}, {cubes: plate, pm: pose(1, 0, 1)},
        {cubes: wall, pm: pose(15, 16, 1, 0, 0, Math.PI), tex: side}, {cubes: wall, pm: pose(1, 16, 1, 0, -Math.PI / 2, Math.PI), tex: side},
        {cubes: wall, pm: pose(15, 16, 15, 0, Math.PI / 2, Math.PI), tex: side}, {cubes: wall, pm: pose(1, 16, 15, Math.PI), tex: side},
    ], m, base);
}
function banner(color, props, wall, tint) {
    // BannerRenderer: standing = translate(.5,.5,.5) yaw(-rotation*22.5); wall = translate(.5,-1/6,.5) yaw(-facing) translate(0,-.3125,-.4375);
    // then scale(2/3, -2/3, -2/3). Flag (pivot y -32), pole (standing only), cross bar.
    const place = wall ? chain(T(0.5, -1 / 6, 0.5), RY(deg(-HORIZ_YROT[props.facing ?? 'north'])), T(0, -0.3125, -0.4375))
        : chain(T(0.5, 0.5, 0.5), RY(deg(-(+(props.rotation ?? 0)) * 22.5)));
    const m = chain(place, S(2 / 3, -2 / 3, -2 / 3), PX), wood = 'entity/banner/banner_base';
    const parts = [{cubes: cube(0, 42, -10, -32, -1, 20, 2, 2), tex: wood}];
    if (!wall) parts.push({cubes: cube(44, 0, -1, -30, -1, 2, 42, 2), tex: wood});
    // the base colour: the game's "base" pattern layer, tinted with the dye colour
    return [...bake(parts, m, wood), ...bake([{cubes: cube(0, 0, -10, 0, -2, 20, 40, 1), pm: pose(0, -32, 0)}], m, 'entity/banner/base', tint)];
}
const SKULL = {skeleton: ['entity/skeleton/skeleton', 'mob'], wither_skeleton: ['entity/skeleton/wither_skeleton', 'mob'], creeper: ['entity/creeper/creeper', 'mob'],
    zombie: ['entity/zombie/zombie', 'humanoid'], player: ['entity/player/wide/steve', 'humanoid'], piglin: ['entity/piglin/piglin', 'piglin']};
function skull(kind, props, wall) {
    const [tex, shape] = SKULL[kind];
    // SkullBlockRenderer: floor translate(.5,0,.5); wall translate(.5 - dx*.25, .25, .5 - dz*.25); scale(-1,-1,1); head yRot
    const dir = props.facing ?? 'north', dv = {north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0]}[dir] ?? [0, 0];
    const seg = wall ? (2 + DATA2D[dir]) * 4 : +(props.rotation ?? 0);
    const m = chain(wall ? T(0.5 - dv[0] * 0.25, 0.25, 0.5 - dv[1] * 0.25) : T(0.5, 0, 0.5), S(-1, -1, 1), PX, RY(deg(seg * 22.5)));
    let parts;
    if (shape === 'piglin') parts = [{cubes: [...cube(0, 0, -5, -8, -4, 10, 8, 8), ...cube(31, 1, -2, -4, -5, 4, 4, 1), ...cube(2, 4, 2, -2, -5, 1, 2, 1), ...cube(2, 0, -3, -2, -5, 1, 2, 1)]},
        {cubes: cube(51, 6, 0, 0, -2, 1, 5, 4), pm: pose(4.5, -6, 0, 0, 0, -Math.PI / 6)}, {cubes: cube(39, 6, -1, 0, -2, 1, 5, 4), pm: pose(-4.5, -6, 0, 0, 0, Math.PI / 6)}];
    else parts = [{cubes: cube(0, 0, -4, -8, -4, 8, 8, 8)}, ...(shape === 'humanoid' ? [{cubes: cube(32, 0, -4, -8, -4, 8, 8, 8, 0.25)}] : [])];
    return bake(parts, m, tex);
}

/** Quads for a block entity state, or null if the block has its own JSON geometry (or isn't one we draw).
 *  dyeTint(i) gives the tint id for dye colour i. */
export function blockEntityModel(name, props, dyeTint) {
    const n = name.replace('minecraft:', '');
    let m;
    if (n === 'chest') return chest('entity/chest/normal', props);
    if (n === 'trapped_chest') return chest('entity/chest/trapped', props);
    if (n === 'ender_chest') return chest('entity/chest/ender', {...props, type: 'single'});
    if ((m = /^(?:waxed_)?(?:(exposed|weathered|oxidized)_)?copper_chest$/.exec(n))) return chest('entity/chest/copper' + (m[1] ? '_' + m[1] : ''), props);
    if ((m = /^(?:(\w+)_)?shulker_box$/.exec(n))) return shulker('entity/shulker/shulker' + (m[1] ? '_' + m[1] : ''), props);
    if (n === 'decorated_pot') return decoratedPot(props);
    if (n === 'conduit') return conduit();
    if (n === 'bell') return bellBody();
    if ((m = /^(\w+?)_(wall_)?banner$/.exec(n)) && DYES.includes(m[1])) return banner(m[1], props, !!m[2], dyeTint(DYES.indexOf(m[1])));
    if ((m = /^(skeleton|wither_skeleton|creeper|zombie|player|piglin)_(wall_)?(?:skull|head)$/.exec(n))) return skull(m[1], props, !!m[2]);
    return null;
}
/** Every entity texture the models above can use (the jar loader fetches these). */
export const ENTITY_TEXTURE_RE = /^assets\/minecraft\/textures\/entity\/(chest\/(normal|trapped|ender|copper)[a-z_]*|shulker\/shulker[a-z_]*|banner\/(banner_)?base|bell\/bell_body|conduit\/base|decorated_pot\/decorated_pot_(base|side)|skeleton\/(skeleton|wither_skeleton)|creeper\/creeper|zombie\/zombie|player\/wide\/steve|piglin\/piglin)\.png$/;
