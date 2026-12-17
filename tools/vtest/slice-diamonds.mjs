// node tools/vtest/slice-diamonds.mjs [y0] [y1] > file.json — the x-ray map's diamond columns in the 26.4 server's own world
// (seed 20261130, TOOLS_DIR/mc-26.4/server-20261130): for every finished chunk, each column whose first block the ores mode
// shows, from y1 down to y0, is a diamond ore. Prints {y0, y1, chunks: ['cx,cz'…], diamonds: ['x,z'…]}, which
// browser/slice-timing.mjs (CHECK=file.json) compares with what the browser cut.
import fs from 'node:fs'; import path from 'node:path';
import {readChunk} from '../anvil.mjs';
import {TOOLS as TOOLS_DIR} from './tools-dir.mjs';
const y0 = Number(process.argv[2] ?? -63), y1 = Number(process.argv[3] ?? -56);
const dir = path.join(TOOLS_DIR, 'mc-26.4/server-20261130/world/dimensions/minecraft/overworld/region');
// the blocks the ores mode leaves out: demo/world.js's own lists (XRAY_FILLER, XRAY_PLANTS), read from its source
const src = fs.readFileSync(new URL('../../demo/world.js', import.meta.url), 'utf8');
const grab = name => { const s = src.match(new RegExp(`const ${name} = \\/(.*)\\/;`))[1]; return new RegExp(s); };
const FILLER = grab('XRAY_FILLER'), PLANTS = grab('XRAY_PLANTS');
const chunks = [], diamonds = [];
for (const f of fs.readdirSync(dir)) {
    const m = /^r\.(-?\d+)\.(-?\d+)\.mca$/.exec(f); if (!m) continue;
    for (let i = 0; i < 1024; i++) {
        const cx = +m[1] * 32 + (i & 31), cz = +m[2] * 32 + (i >> 5), c = readChunk(dir, cx, cz);
        if (!c || !/full$/.test(String(c.status))) continue;
        chunks.push(cx + ',' + cz);
        for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) for (let y = y1; y >= y0; y--) {
            const n = c.blockAt(x, y, z).replace(/^minecraft:/, '').replace(/\[.*$/, '');
            if (n === 'air' || n === 'cave_air' || n === 'void_air' || FILLER.test(n) || PLANTS.test(n)) continue;
            if (/diamond_ore$/.test(n)) diamonds.push((cx * 16 + x) + ',' + (cz * 16 + z));
            break;
        }
    }
}
console.log(JSON.stringify({y0, y1, chunks, diamonds}));
