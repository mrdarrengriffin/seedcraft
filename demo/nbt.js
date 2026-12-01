// nbt.js — Minecraft's Named Binary Tag format (big-endian), as used by structure templates (.nbt).
// Structure files are gzip'd; the browser's DecompressionStream does that natively.

export async function gunzip(bytes) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Parse an uncompressed NBT buffer into plain JS: compounds -> objects, lists -> arrays,
 *  int/long arrays -> typed arrays (longs as BigInt64Array). */
export function parseNBT(buf) {
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength), dec = new TextDecoder();
    let p = 0;
    // short ASCII strings (nearly all of them: keys, block names) without a TextDecoder call each
    const str = () => {
        const n = dv.getUint16(p); p += 2;
        let s = '', ascii = n <= 64;
        if (ascii) for (let i = 0; i < n; i++) { const c = buf[p + i]; if (c > 127) { ascii = false; break; } s += String.fromCharCode(c); }
        if (!ascii) s = dec.decode(buf.slice(p, p + n));
        p += n; return s;
    };
    const read = type => {
        switch (type) {
            case 1: return dv.getInt8(p++);
            case 2: { const v = dv.getInt16(p); p += 2; return v; }
            case 3: { const v = dv.getInt32(p); p += 4; return v; }
            case 4: { const v = dv.getBigInt64(p); p += 8; return v; }
            case 5: { const v = dv.getFloat32(p); p += 4; return v; }
            case 6: { const v = dv.getFloat64(p); p += 8; return v; }
            case 7: { const n = dv.getInt32(p); p += 4; const v = buf.slice(p, p + n); p += n; return v; }
            case 8: return str();
            case 9: { const t = dv.getInt8(p++), n = dv.getInt32(p); p += 4; const a = new Array(n); for (let i = 0; i < n; i++) a[i] = read(t); return a; }
            case 10: { const o = {}; for (;;) { const t = dv.getInt8(p++); if (t === 0) return o; const k = str(); o[k] = read(t); } }
            case 11: { const n = dv.getInt32(p); p += 4; const a = new Int32Array(n); for (let i = 0; i < n; i++) { a[i] = dv.getInt32(p); p += 4; } return a; }
            case 12: { const n = dv.getInt32(p); p += 4; const a = new BigInt64Array(n); for (let i = 0; i < n; i++) { a[i] = dv.getBigInt64(p); p += 8; } return a; }
            default: throw new Error('NBT: unknown tag ' + type + ' at ' + p);
        }
    };
    const t = dv.getInt8(p++);
    if (t !== 10) throw new Error('NBT: root is not a compound');
    str();
    return read(10);
}

/** A structure template, compacted: palette of "name[k=v,...]" keys and flat block arrays. */
export function compactTemplate(nbt) {
    const palette = (nbt.palette ?? nbt.palettes?.[0] ?? []).map(stateKeyOf);
    const n = nbt.blocks.length, pos = new Int16Array(n * 3), state = new Uint16Array(n), jigsaws = [];
    nbt.blocks.forEach((b, i) => {
        pos[i * 3] = b.pos[0]; pos[i * 3 + 1] = b.pos[1]; pos[i * 3 + 2] = b.pos[2]; state[i] = b.state;
        if (palette[b.state].startsWith('minecraft:jigsaw') && b.nbt) {
            const orientation = /orientation=([a-z_]+)/.exec(palette[b.state])?.[1] ?? 'north_up';
            jigsaws.push({x: b.pos[0], y: b.pos[1], z: b.pos[2], facing: orientation.split('_')[0], name: b.nbt.name, target: b.nbt.target,
                pool: b.nbt.pool, finalState: b.nbt.final_state ?? 'minecraft:air'});
        }
    });
    return {size: [...nbt.size], palette, pos, state, jigsaws};
}

/** "minecraft:oak_stairs[facing=east,half=bottom]" with properties sorted, so equal states share one key. */
export function stateKeyOf(entry) {
    const P = entry.Properties ?? entry.properties, name = entry.Name ?? entry.id;
    const props = P ? Object.keys(P).sort().map(k => k + "=" + P[k]) : [];
    return props.length ? `${name}[${props.join(",")}]` : name;
}
