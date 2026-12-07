// node render-states-test.mjs [world-name] [cx0,cz0,cx1,cz1 ...]
// Does the renderer draw every block of a reference world in its own state? Compiles the block models the way the Explorer
// does (assets.js compileAssets with the exact generator's state keys), maps each block state of the official server's world
// onto the renderer's registry the way the workers do (exact.js ExactWorld.resolveName), and counts the blocks whose
// render-relevant properties (renderKey: what the blockstates file selects on, plus facing, axis, rail shape, …) survive.
// A state missing from the registry falls back to the closest registered one: a rail always north_south, a log always
// upright, stairs always straight.
// Needs the client jar's block models next to the data (never committed):
//   node tools/extract.mjs '^assets/minecraft/(blockstates|models/block)/' <TOOLS_DIR>/client-assets
// Default world: server-20261130-struct (structures on, features stripped); `full` = server-20261130.
import fs from 'node:fs'; import path from 'node:path';
import { compileAssets, jarSource, renderKey } from '../../demo/assets.js';
import { worldgenStateKeys, ExactWorld } from '../../demo/exact.js';
import { defaultState } from '../../demo/vanilla/block-defaults.js';
import { readChunk } from '../anvil.mjs';
import { toolsPath, regionPath } from './tools-dir.mjs';

const name = process.argv[2] ?? 'struct', seed = '20261130';
const rects = process.argv.slice(3).map(r => r.split(',').map(Number));
const files = new Map();
const walk = (root, dir = '') => { for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) { const p = dir ? dir + '/' + e.name : e.name; if (e.isDirectory()) walk(root, p); else files.set(p, fs.readFileSync(path.join(root, p))); } };
const assetsDir = process.env.CLIENT_ASSETS ?? toolsPath('client-assets');
if (!fs.existsSync(path.join(assetsDir, 'assets/minecraft/blockstates'))) { console.error(`no block models in ${assetsDir} (see the header)`); process.exit(1); }
walk(assetsDir); walk(toolsPath('vanilla'));
const src = jarSource(files, async () => null);
const compiled = await compileAssets(src, { worldgenKeys: worldgenStateKeys(files, src.json) });
const A = compiled.payload;
const world = Object.create(ExactWorld.prototype);
Object.assign(world, { A, index: new Map(A.keys.map((k, i) => [k, i])), byBlock: new Map() });
A.keys.forEach((k, i) => { const n = k.split('[')[0]; let l = world.byBlock.get(n); if (!l) world.byBlock.set(n, l = []); const props = {}; if (k.includes('[')) k.slice(k.indexOf('[') + 1, -1).split(',').forEach(kv => { const [a, b] = kv.split('='); props[a] = b; }); l.push({ id: i, props }); });
const verdict = new Map();   // state → render-relevant properties kept?
const okOf = s => {
  let v = verdict.get(s);
  if (v === undefined) { const id = world.resolveName(s); v = !id ? /air$/.test(s.split('[')[0]) : renderKey(s, A.renderProps) === renderKey(A.keys[id], A.renderProps); verdict.set(s, v); }
  return v;
};
const region = regionPath(`server-${seed}${name === 'full' ? '' : '-' + name}`);
const chunks = [];
if (rects.length) for (const [x0, z0, x1, z1] of rects) for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) chunks.push([x, z]);
else for (const f of fs.readdirSync(region)) { const [, rx, rz] = f.split('.').map(Number); for (let x = rx * 32; x < rx * 32 + 32; x++) for (let z = rz * 32; z < rz * 32 + 32; z++) chunks.push([x, z]); }
let n = 0, ok = 0, used = 0;
const miss = new Map();
for (const [cx, cz] of chunks) {
  const c = readChunk(region, cx, cz);
  if (c?.status !== 'minecraft:full') continue;
  used++;
  for (let y = c.minY; y < c.minY + 384; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
    let s = c.blockAt(x, y, z); if (!s.includes('[')) s = defaultState(s);
    n++;
    if (okOf(s)) ok++; else miss.set(s, (miss.get(s) ?? 0) + 1);
  }
}
console.log(`registry: ${compiled.stats.states} states, ${compiled.stats.quads} quads, compiled in ${compiled.stats.ms} ms`);
console.log('top misses (game state -> drawn as):');
for (const [s, k] of [...miss].sort((a, b) => b[1] - a[1]).slice(0, 15)) console.log(String(k).padStart(8), s, '->', A.keys[world.resolveName(s)]);
console.log(`render states: ${ok}/${n} blocks drawn in their own state (${(100 * ok / n).toFixed(5)}%), ${[...verdict.values()].filter(v => !v).length}/${verdict.size} distinct states missing, ${used} chunks`);
