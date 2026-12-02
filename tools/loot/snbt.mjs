// snbt.mjs — the server's command output (stringified NBT) and region-file chunks (binary NBT), as plain objects.
//   parseSNBT('[{count: 3, Slot: 5b, id: "minecraft:bone"}]') → [{count: 3, Slot: 5, id: 'minecraft:bone'}]
//   readRegionChunk(dir, cx, cz) → the chunk's NBT (read fresh from disk each time) | null
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib';

export function parseSNBT(s) {
    let i = 0;
    const ws = () => { while (i < s.length && /\s/.test(s[i])) i++; };
    const str = q => { let o = ''; i++; while (s[i] !== q) { if (s[i] === '\\') i++; o += s[i++]; } i++; return o; };
    const bare = (re = /^[-+0-9A-Za-z_.:]+/) => { const m = re.exec(s.slice(i)); if (!m) throw new Error('at ' + i + ': ' + s.slice(i, i + 20)); i += m[0].length; return m[0]; };
    const num = t => {
        const m = /^([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)([bBsSlLfFdD]?)$/.exec(t);
        if (!m) return t === 'true' ? true : t === 'false' ? false : t;
        return /[lL]/.test(m[2]) ? BigInt(m[1]) : Number(m[1]);
    };
    function val() {
        ws();
        const c = s[i];
        if (c === '{') {
            i++; const o = {}; ws();
            if (s[i] === '}') { i++; return o; }
            for (;;) {
                ws(); const k = s[i] === '"' || s[i] === "'" ? str(s[i]) : bare(/^[-+0-9A-Za-z_.]+/); ws();
                if (s[i++] !== ':') throw new Error('expected : at ' + i);
                o[k] = val(); ws();
                if (s[i] === ',') { i++; continue; }
                if (s[i] === '}') { i++; return o; }
                throw new Error('expected , or } at ' + i);
            }
        }
        if (c === '[') {
            i++; ws();
            if (/^[BIL];/.test(s.slice(i, i + 2))) i += 2;
            const a = []; ws();
            if (s[i] === ']') { i++; return a; }
            for (;;) {
                a.push(val()); ws();
                if (s[i] === ',') { i++; continue; }
                if (s[i] === ']') { i++; return a; }
                throw new Error('expected , or ] at ' + i);
            }
        }
        if (c === '"' || c === "'") return str(c);
        return num(bare());
    }
    const v = val();
    return v;
}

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
            case 7: { const n = dv.getInt32(p); p += 4; p += n; return null; }
            case 8: return str();
            case 9: { const tt = dv.getInt8(p++), n = dv.getInt32(p); p += 4; const a = []; for (let i = 0; i < n; i++) a.push(read(tt)); return a; }
            case 10: { const o = {}; for (;;) { const tt = dv.getInt8(p++); if (!tt) return o; const k = str(); o[k] = read(tt); } }
            case 11: { const n = dv.getInt32(p); p += 4; const a = []; for (let i = 0; i < n; i++) { a.push(dv.getInt32(p)); p += 4; } return a; }
            case 12: { const n = dv.getInt32(p); p += 4; p += 8 * n; return null; }
            default: throw new Error('bad tag ' + t);
        }
    };
    if (dv.getInt8(p++) !== 10) throw new Error('root not compound'); str(); return read(10);
}
/** A chunk's NBT from a region folder, read from disk now (cache: one pass's region files; the server may still be writing). Skips block data. */
export function readRegionChunk(dir, cx, cz, cache = new Map()) {
    const f = path.join(dir, `r.${cx >> 5}.${cz >> 5}.mca`);
    if (!cache.has(f)) cache.set(f, fs.existsSync(f) ? fs.readFileSync(f) : null);
    const r = cache.get(f); if (!r) return null;
    const idx = ((cx & 31) + (cz & 31) * 32) * 4;
    if (r.length < idx + 4) return null;
    const off = (r[idx] << 16 | r[idx + 1] << 8 | r[idx + 2]) * 4096;
    if (!off || r.length < off + 5) return null;
    const len = r.readUInt32BE(off), comp = r[off + 4], body = r.subarray(off + 5, off + 4 + len);
    try { return parseNBT(comp === 2 ? zlib.inflateSync(body) : comp === 1 ? zlib.gunzipSync(body) : body); } catch { return null; }
}
