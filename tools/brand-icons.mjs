// node tools/brand-icons.mjs — builds Seedcraft's icons from brand/seedcraft-icon.json (original pixel art, design #17):
//   public/favicon.svg          the 32×32 art as crisp SVG rectangles (browsers' tab icon)
//   public/favicon.ico          16 (16 px art), 32 (32 px art) and 48 (16 px art ×3), PNG-in-ICO
//   public/apple-touch-icon.png 180×180: 32 px art ×5 on the site's dark tile (iOS adds its own rounding)
//   public/icon-512.png         512×512: 32 px art ×14 on the dark tile, padded (PWA / maskable-safe)
//   public/brand-mark.svg       the 16 px art as SVG, for the wordmark beside text
// Every size is a whole-number scale, so pixels stay square. No dependencies: PNGs are written with zlib.
import fs from 'node:fs'; import zlib from 'node:zlib';

const src = JSON.parse(fs.readFileSync(new URL('../brand/seedcraft-icon.json', import.meta.url), 'utf8'));
const TILE = [0x16, 0x18, 0x1d, 255];   // the site's background, #16181d
const hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16), 255];
const grid = art => art.pixels.map(row => [...row].map(ch => ch === '.' ? null : hex(art.palette[art.keys.indexOf(ch)])));

/** RGBA buffer: art scaled by k, centred on a w×w canvas, over bg (or transparent). */
function raster(art, k, w, bg = null) {
    const g = grid(art), n = art.size, off = Math.floor((w - n * k) / 2), buf = Buffer.alloc(w * w * 4);
    if (bg) for (let i = 0; i < w * w; i++) buf.set(bg, i * 4);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        const c = g[y][x]; if (!c) continue;
        for (let dy = 0; dy < k; dy++) for (let dx = 0; dx < k; dx++) buf.set(c, ((off + y * k + dy) * w + off + x * k + dx) * 4);
    }
    return buf;
}
const crcTable = Array.from({length: 256}, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = b => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function png(rgba, w) {
    const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(w, 4); ihdr[8] = 8; ihdr[9] = 6;
    const raw = Buffer.alloc((w * 4 + 1) * w);
    for (let y = 0; y < w; y++) rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, {level: 9})), chunk('IEND', Buffer.alloc(0))]);
}
function ico(images) {   // [{w, png}]
    const head = Buffer.alloc(6 + 16 * images.length); head.writeUInt16LE(1, 2); head.writeUInt16LE(images.length, 4);
    let offset = head.length;
    images.forEach((im, i) => {
        const e = 6 + i * 16; head[e] = im.w % 256; head[e + 1] = im.w % 256; head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
        head.writeUInt32LE(im.png.length, e + 8); head.writeUInt32LE(offset, e + 12); offset += im.png.length;
    });
    return Buffer.concat([head, ...images.map(im => im.png)]);
}
function svg(art) {   // one rect per horizontal run of a colour
    const n = art.size, rects = [];
    art.pixels.forEach((row, y) => { for (let x = 0; x < n;) { const ch = row[x]; let e = x; while (e < n && row[e] === ch) e++; if (ch !== '.') rects.push(`<rect x="${x}" y="${y}" width="${e - x}" height="1" fill="${art.palette[art.keys.indexOf(ch)]}"/>`); x = e; } });
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges">${rects.join('')}</svg>\n`;
}

const small = src, big = src.detail ?? src, out = new URL('../public/', import.meta.url);
const write = (name, data) => { fs.writeFileSync(new URL(name, out), data); console.log(name, data.length, 'bytes'); };
write('favicon.svg', svg(big));
write('brand-mark.svg', svg(small));
write('favicon.ico', ico([{w: 16, png: png(raster(small, 1, 16), 16)}, {w: 32, png: png(raster(big, 1, 32), 32)}, {w: 48, png: png(raster(small, 3, 48), 48)}]));
write('apple-touch-icon.png', png(raster(big, 5, 180, TILE), 180));
write('icon-512.png', png(raster(big, 14, 512, TILE), 512));
