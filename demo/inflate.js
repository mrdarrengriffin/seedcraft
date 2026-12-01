// inflate.js — synchronous DEFLATE (RFC 1951) / gzip (RFC 1952) decoding for workers that must read structure templates
// (.nbt, gzip) inside synchronous generator code. DecompressionStream is async-only.
//
//   gunzipSync(bytes) → Uint8Array      inflateRawSync(bytes) → Uint8Array

const LBASE = new Uint16Array([3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258]);
const LEXT = new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0]);
const DBASE = new Uint16Array([1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577]);
const DEXT = new Uint8Array([0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13]);
const CLORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

// canonical Huffman table: counts per length + symbols sorted by code
function table(lengths, n) {
  const counts = new Uint16Array(16), offs = new Uint16Array(16), syms = new Uint16Array(n);
  for (let i = 0; i < n; i++) counts[lengths[i]]++;
  counts[0] = 0;
  for (let i = 1; i < 16; i++) offs[i] = offs[i - 1] + counts[i - 1];
  for (let i = 0; i < n; i++) if (lengths[i]) syms[offs[lengths[i]]++] = i;
  return { counts, syms };
}
let FIXED_L = null, FIXED_D = null;
function fixed() {
  if (FIXED_L) return;
  const l = new Uint8Array(288);
  for (let i = 0; i < 144; i++) l[i] = 8;
  for (let i = 144; i < 256; i++) l[i] = 9;
  for (let i = 256; i < 280; i++) l[i] = 7;
  for (let i = 280; i < 288; i++) l[i] = 8;
  FIXED_L = table(l, 288);
  FIXED_D = table(new Uint8Array(30).fill(5), 30);
}

export function inflateRawSync(src, sizeHint = src.length * 4) {
  let out = new Uint8Array(Math.max(1024, sizeHint)), op = 0;
  let p = 0, bitbuf = 0, bitcnt = 0;
  const need = n => {
    while (bitcnt < n) { if (p >= src.length) throw new Error('inflate: unexpected end of data'); bitbuf |= src[p++] << bitcnt; bitcnt += 8; }
  };
  const bits = n => { need(n); const v = bitbuf & ((1 << n) - 1); bitbuf >>>= n; bitcnt -= n; return v; };
  const grow = n => { if (op + n > out.length) { const o = new Uint8Array(Math.max(out.length * 2, op + n)); o.set(out.subarray(0, op)); out = o; } };
  const decode = t => {
    let code = 0, first = 0, index = 0;
    for (let len = 1; len < 16; len++) {
      code |= bits(1);
      const count = t.counts[len];
      if (code - count < first) return t.syms[index + (code - first)];
      index += count; first += count; first <<= 1; code <<= 1;
    }
    throw new Error('inflate: bad code');
  };
  for (;;) {
    const last = bits(1), type = bits(2);
    if (type === 0) {
      bitbuf = 0; bitcnt = 0;
      const len = src[p] | (src[p + 1] << 8); p += 4;
      grow(len); out.set(src.subarray(p, p + len), op); op += len; p += len;
    } else {
      let lt, dt;
      if (type === 1) { fixed(); lt = FIXED_L; dt = FIXED_D; }
      else if (type === 2) {
        const hlit = bits(5) + 257, hdist = bits(5) + 1, hclen = bits(4) + 4;
        const cl = new Uint8Array(19);
        for (let i = 0; i < hclen; i++) cl[CLORDER[i]] = bits(3);
        const ct = table(cl, 19), lens = new Uint8Array(hlit + hdist);
        for (let i = 0; i < hlit + hdist;) {
          const s = decode(ct);
          if (s < 16) lens[i++] = s;
          else {
            let rep, v = 0;
            if (s === 16) { v = lens[i - 1]; rep = 3 + bits(2); } else if (s === 17) rep = 3 + bits(3); else rep = 11 + bits(7);
            while (rep--) lens[i++] = v;
          }
        }
        lt = table(lens.subarray(0, hlit), hlit); dt = table(lens.subarray(hlit), hdist);
      } else throw new Error('inflate: bad block type');
      for (;;) {
        const s = decode(lt);
        if (s < 256) { grow(1); out[op++] = s; continue; }
        if (s === 256) break;
        const li = s - 257, len = LBASE[li] + bits(LEXT[li]);
        const di = decode(dt), dist = DBASE[di] + bits(DEXT[di]);
        grow(len);
        for (let k = 0; k < len; k++, op++) out[op] = out[op - dist];
      }
    }
    if (last) break;
  }
  return out.subarray(0, op);
}

export function gunzipSync(b) {
  if (b[0] !== 0x1f || b[1] !== 0x8b) return b;   // not gzip: already raw
  const flg = b[3];
  let p = 10;
  if (flg & 4) p += 2 + (b[p] | (b[p + 1] << 8));
  if (flg & 8) while (b[p++]);
  if (flg & 16) while (b[p++]);
  if (flg & 2) p += 2;
  const isize = (b[b.length - 4] | (b[b.length - 3] << 8) | (b[b.length - 2] << 16) | (b[b.length - 1] << 24)) >>> 0;
  return inflateRawSync(b.subarray(p, b.length - 8), isize);
}
