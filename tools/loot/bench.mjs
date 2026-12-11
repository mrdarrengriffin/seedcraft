// node tools/loot/bench.mjs [seed] [x] [z] [radius] — how long demo/loot-scan.js takes for one area in Node, one thread (the
// /loot/ tool's worker does the same work), and a fingerprint of its answer (every chest, its seed and contents) to check that a
// speed change finds exactly the same. env: DIM (overworld, nether, end), DUNGEONS=1, OUT (write the sorted chests there).
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
import { createLootScan } from '../../demo/loot-scan.js';
import { TOOLS } from '../vtest/tools-dir.mjs';
const [seed = '20261130', x = '0', z = '0', radius = '256'] = process.argv.slice(2);
const DATA = path.join(TOOLS, 'vanilla/data'), cache = new Map();
const loader = {
  json(p) { let v = cache.get(p); if (v === undefined) { v = JSON.parse(fs.readFileSync(path.join(DATA, p), 'utf8')); cache.set(p, v); } return v; },
  has: p => fs.existsSync(path.join(DATA, p)), bytes: p => new Uint8Array(fs.readFileSync(path.join(DATA, p))),
};
const lootJson = p => { try { return loader.json(p); } catch { return null; } };
const t0 = performance.now();
const scan = createLootScan({seed, loader, lootJson, dim: process.env.DIM ?? 'overworld'});
const t1 = performance.now(), c1 = process.cpuUsage();
// STARTS=1: the structure starts over the area first, timed on their own (run() then finds them cached)
let ts = 0;
if (process.env.STARTS === '1') { const R = +radius; for (let sx = ((+x - R) >> 4) - 8; sx <= ((+x + R) >> 4) + 8; sx++) for (let sz = ((+z - R) >> 4) - 8; sz <= ((+z + R) >> 4) + 8; sz++) scan.sg.startsInChunk(sx, sz); ts = performance.now() - t1; console.log(`starts ${Math.round(ts)} ms`); }
const part = process.env.PART ? process.env.PART.split('/').map(Number) : null;   // PART=i/n: one worker's share
const r = scan.run({x: +x, z: +z, radius: +radius, dungeons: process.env.DUNGEONS === '1', part});
const t2 = performance.now(), c2 = process.cpuUsage(c1);
const key = c => c.x + ',' + c.y + ',' + c.z;
const chests = r.chests.slice().sort((a, b) => key(a) < key(b) ? -1 : 1);
const h = crypto.createHash('sha256').update(JSON.stringify(chests)).digest('hex').slice(0, 16);
console.log(`setup ${Math.round(t1 - t0)} ms · scan ${Math.round(t2 - t1)} ms (CPU ${Math.round((c2.user + c2.system) / 1000)} ms) ·${r.chunks} chunks · ${r.starts} starts · ${r.chests.length} chests · answer ${h}`);
if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify(chests));
