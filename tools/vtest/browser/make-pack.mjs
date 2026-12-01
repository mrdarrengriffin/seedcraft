// node make-pack.mjs — pack tools/vanilla/data/minecraft/{worldgen,tags} like exact.js packWorldgen (names under data/) → pack.bin + pack.json
import fs from 'node:fs'; import path from 'node:path';
const root = new URL('../../vanilla/', import.meta.url), rootP = decodeURIComponent(root.pathname).replace(/^\/([A-Z]:)/, '$1');
const names = [];
(function walk(d) { for (const e of fs.readdirSync(path.join(rootP, d), { withFileTypes: true })) { const p = d + '/' + e.name; if (e.isDirectory()) walk(p); else if (p.endsWith('.json')) names.push(p); } })('data/minecraft/worldgen');
(function walk(d) { for (const e of fs.readdirSync(path.join(rootP, d), { withFileTypes: true })) { const p = d + '/' + e.name; if (e.isDirectory()) walk(p); else if (p.endsWith('.json')) names.push(p); } })('data/minecraft/tags');
(function walk(d) { for (const e of fs.readdirSync(path.join(rootP, d), { withFileTypes: true })) { const p = d + '/' + e.name; if (e.isDirectory()) walk(p); else if (p.endsWith('.nbt')) names.push(p); } })('data/minecraft/structure');
const bufs = names.map(n => fs.readFileSync(path.join(rootP, n))); const offs = [0]; for (const b of bufs) offs.push(offs.at(-1) + b.length);
fs.writeFileSync(new URL('pack.bin', import.meta.url), Buffer.concat(bufs));
fs.writeFileSync(new URL('pack.json', import.meta.url), JSON.stringify({ names, offs }));
console.log(names.length, 'files', offs.at(-1), 'bytes');
