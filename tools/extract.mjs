// node extract.mjs <regex> <outdir> — range-read matching entries from Mojang's 26.3 client jar into a local folder
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib';
const URL_ = 'https://piston-data.mojang.com/v1/objects/e877b6a07acd633fb3bb475002175cec036e7b87/client.jar', SIZE = 41483720;
const range = async (a, b) => new Uint8Array(await (await fetch(URL_, {headers: {Range: `bytes=${a}-${b - 1}`}})).arrayBuffer());
const re = new RegExp(process.argv[2]), out = process.argv[3];
const tail = await range(SIZE - 65557, SIZE), dv = new DataView(tail.buffer); let e = -1;
for (let i = tail.length - 22; i >= 0; i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
const cdSize = dv.getUint32(e + 12, true), cdOff = dv.getUint32(e + 16, true), cd = await range(cdOff, cdOff + cdSize), cv = new DataView(cd.buffer), dec = new TextDecoder(), ents = [];
for (let p = 0; p < cd.length && cv.getUint32(p, true) === 0x02014b50;) { const nl = cv.getUint16(p + 28, true), xl = cv.getUint16(p + 30, true), cl = cv.getUint16(p + 32, true);
  const name = dec.decode(cd.subarray(p + 46, p + 46 + nl)); if (re.test(name) && !name.endsWith('/')) ents.push({name, method: cv.getUint16(p + 10, true), csize: cv.getUint32(p + 20, true), off: cv.getUint32(p + 42, true)}); p += 46 + nl + xl + cl; }
ents.sort((a, b) => a.off - b.off);
const lo = ents[0].off, hi = ents.at(-1).off + ents.at(-1).csize + 1024, blob = await range(lo, Math.min(SIZE, hi)), bv = new DataView(blob.buffer);
for (const x of ents) { const at = x.off - lo, s = at + 30 + bv.getUint16(at + 26, true) + bv.getUint16(at + 28, true), raw = blob.subarray(s, s + x.csize);
  const data = x.method === 8 ? zlib.inflateRawSync(raw) : raw; const f = path.join(out, x.name); fs.mkdirSync(path.dirname(f), {recursive: true}); fs.writeFileSync(f, data); }
console.log(ents.length, 'files,', ((hi - lo) / 1e6).toFixed(1), 'MB read');
