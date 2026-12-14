// anvil.mjs — read chunks from Minecraft region files (.mca) for comparison with our generator.
// readChunk(dir, cx, cz) -> {status, blockAt(x, y, z) -> "minecraft:name[props]", biomeAt(x, y, z) -> "minecraft:biome", heightmaps, raw}
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib';

function parseNBT(buf) {
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength), dec = new TextDecoder(); let p = 0;
    const str = () => { const n = dv.getUint16(p); p += 2; const s = dec.decode(buf.subarray(p, p + n)); p += n; return s; };
    const read = t => {
        switch (t) {
            case 1: return dv.getInt8(p++);
            case 2: { const v = dv.getInt16(p); p += 2; return v; }
            case 3: { const v = dv.getInt32(p); p += 4; return v; }
            case 4: { const v = dv.getBigInt64(p); p += 8; return v; }
            case 5: { const v = dv.getFloat32(p); p += 4; return v; }
            case 6: { const v = dv.getFloat64(p); p += 8; return v; }
            case 7: { const n = dv.getInt32(p); p += 4; const v = buf.slice(p, p + n); p += n; return v; }
            case 8: return str();
            case 9: { const tt = dv.getInt8(p++), n = dv.getInt32(p); p += 4; const a = []; for (let i = 0; i < n; i++) a.push(read(tt)); return a; }
            case 10: { const o = {}; for (;;) { const tt = dv.getInt8(p++); if (!tt) return o; const k = str(); o[k] = read(tt); } }
            case 11: { const n = dv.getInt32(p); p += 4; const a = new Int32Array(n); for (let i = 0; i < n; i++) { a[i] = dv.getInt32(p); p += 4; } return a; }
            case 12: { const n = dv.getInt32(p); p += 4; const a = new BigInt64Array(n); for (let i = 0; i < n; i++) { a[i] = dv.getBigInt64(p); p += 8; } return a; }
            default: throw new Error('bad tag ' + t);
        }
    };
    const t = dv.getInt8(p++); if (t !== 10) throw new Error('root not compound'); str(); return read(10);
}
// palette entry: a plain "minecraft:name" string (26.x), {"": name, prop: value…} (26.x), or {Name, Properties} (older)
const key = e => { if (typeof e === 'string') return e; let n = e[''] ?? e.Name ?? e.id ?? e.name, P = e.Properties ?? e.properties;
    if (!P && e[''] !== undefined) { P = {}; for (const k of Object.keys(e)) if (k !== '') P[k] = e[k]; }   // 26.x: properties beside the name
    if (n === 'minecraft:grass') n = 'minecraft:short_grass';   // its name before 1.20.3 (the port's registry uses the new one)
    return P && Object.keys(P).length ? `${n}[${Object.keys(P).sort().map(k => k + '=' + P[k]).join(',')}]` : n; };
/** Unpack a paletted container: `bits` per entry, entries don't span longs (1.16+). */
function unpack(data, bits, count) {
    const out = new Uint16Array(count); if (!data || !bits) return out;
    const per = Math.floor(64 / bits), mask = (1n << BigInt(bits)) - 1n;
    for (let i = 0; i < count; i++) { const l = BigInt.asUintN(64, data[Math.floor(i / per)]); out[i] = Number((l >> BigInt((i % per) * bits)) & mask); }
    return out;
}
const regions = new Map();
export function readChunk(dir, cx, cz) {
    const rx = cx >> 5, rz = cz >> 5, f = path.join(dir, `r.${rx}.${rz}.mca`);
    if (!regions.has(f)) regions.set(f, fs.existsSync(f) ? fs.readFileSync(f) : null);
    const r = regions.get(f); if (!r) return null;
    const idx = ((cx & 31) + (cz & 31) * 32) * 4, off = (r[idx] << 16 | r[idx + 1] << 8 | r[idx + 2]) * 4096;
    if (!off) return null;
    const len = r.readUInt32BE(off), comp = r[off + 4], body = r.subarray(off + 5, off + 4 + len);
    const raw = comp === 2 ? zlib.inflateSync(body) : comp === 1 ? zlib.gunzipSync(body) : body;
    const nbt = parseNBT(raw), sections = new Map();
    for (const s of nbt.sections ?? []) {
        const bs = s.block_states, bi = s.biomes;
        const bpal = (bs?.palette ?? []).map(key), bbits = bpal.length > 1 ? Math.max(4, Math.ceil(Math.log2(bpal.length))) : 0;
        const ipal = (bi?.palette ?? []).map(key), ibits = ipal.length > 1 ? Math.ceil(Math.log2(ipal.length)) : 0;
        // biomes: 4×4×4 per section up to 26.3; 26.4 stores the zoomed biome of every block (16×16×16)
        const icount = bi?.data && ibits && bi.data.length * Math.floor(64 / ibits) >= 4096 ? 4096 : 64;
        sections.set(s.Y, {bpal, b: unpack(bs?.data, bbits, 4096), ipal, i: unpack(bi?.data, ibits, icount), ifull: icount === 4096});
    }
    return {
        status: nbt.Status ?? nbt.status, raw: nbt, minY: (nbt.yPos ?? -4) * 16,
        blockAt(x, y, z) { const s = sections.get(y >> 4); if (!s || !s.bpal.length) return 'minecraft:air'; return s.bpal[s.b[((y & 15) * 16 + (z & 15)) * 16 + (x & 15)]]; },
        // the stored biome: per quart (≤ 26.3; any block of the quart) or per block (26.4: already zoomed)
        biomeAt(x, y, z) { const s = sections.get(y >> 4); if (!s || !s.ipal.length) return null; return s.ipal[s.ifull ? s.i[((y & 15) * 16 + (z & 15)) * 16 + (x & 15)] : s.i[(((y & 15) >> 2) * 4 + ((z & 15) >> 2)) * 4 + ((x & 15) >> 2)]]; },
    };
}
export const REF = seed => path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')), `server-${seed}/world/dimensions/minecraft/overworld/region`);
