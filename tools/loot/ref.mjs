// node tools/loot/ref.mjs <seed> <areas.json> — a reference world for the /loot/ tool, made by the official server (take the heavy
// lock first: it runs Java). areas.json: {overworld|the_nether|the_end: [[cx0, cz0, cx1, cz1]…]} (tools/loot/areas.mjs).
//   1. generates the chunks (forceload, ticking frozen) and saves them;
//   2. keeps a copy of the saved block entities and entities that carry a loot table and seed (what generation assigned);
//   3. opens every one of those containers in place (/item replace … from …: the server's getItem unpacks the loot table,
//      exactly as when a player opens it, with no luck) and reads its Items back with /data get;
//   4. for suspicious sand / gravel (opened only by brushing), fills a scratch chest with the same table and seed.
// Output: TOOLS_DIR/server-loot-<seed>/loot-ref.json [{dim, kind, id, x, y, z, table, seed, items: [{Slot, id, count, components}]}]
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path';
import { TOOLS, jdkJava, serverJar } from '../vtest/tools-dir.mjs';
import { parseSNBT, readRegionChunk } from './snbt.mjs';

const [seed, areasFile] = process.argv.slice(2);
const areas = JSON.parse(fs.readFileSync(areasFile, 'utf8'));
const dir = path.join(TOOLS, `server-loot-${seed}`);
fs.mkdirSync(dir, { recursive: true });
fs.copyFileSync(areasFile, path.join(dir, 'areas.json'));   // verify.mjs reads the areas from here
fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');   // accepted by the user for local reference generation
fs.writeFileSync(path.join(dir, 'server.properties'), [`level-seed=${seed}`, 'online-mode=false', `server-port=${process.env.SERVER_PORT ?? 25597}`, 'enable-rcon=false', 'view-distance=3', 'simulation-distance=3',
  'spawn-protection=0', 'max-players=1', 'generate-structures=true', 'enable-query=false', 'region-file-compression=deflate', 'pause-when-empty-seconds=-1', 'difficulty=peaceful', 'max-tick-time=-1'].join('\n') + '\n');
const DIM = { overworld: 'overworld', the_nether: 'the_nether', the_end: 'the_end' };
// 26.x saves every dimension under world/dimensions/minecraft/<dim>/; older versions the overworld in world/, the others in
// world/DIM-1 and world/DIM1
const OLD_DIMS = { overworld: '', the_nether: 'DIM-1', the_end: 'DIM1' };
const dimDir = (d, kind) => {
  const p = path.join(dir, 'world/dimensions/minecraft', d, kind), old = path.join(dir, 'world', OLD_DIMS[d], kind);
  return !fs.existsSync(p) && fs.existsSync(old) ? old : p;
};
const chunks = function* () { const seen = new Set(); for (const [d, rects] of Object.entries(areas)) for (const [x0, z0, x1, z1] of rects) for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) { const k = d + x + ',' + z; if (!seen.has(k)) { seen.add(k); yield [d, x, z]; } } };
const missing = () => { let n = 0; const cache = new Map(); for (const [d, x, z] of chunks()) { const c = readRegionChunk(dimDir(d, 'region'), x, z, cache); if (!c || (c.Status ?? c.status) !== 'minecraft:full') n++; } return n; };

const p = spawn(jdkJava(), ['-Xmx2G', '-jar', serverJar(), '--nogui'], { cwd: dir });
let buf = '', stage = 0, log = ''; const t0 = Date.now();
const send = c => { p.stdin.write(c + '\n'); };
const secs = () => ((Date.now() - t0) / 1000).toFixed(0) + ' s';
let found = [], pending = null;

function collect() {
  const out = [], cache = new Map();
  for (const [d, x, z] of chunks()) {
    const c = readRegionChunk(dimDir(d, 'region'), x, z, cache);
    for (const be of c?.block_entities ?? []) {
      const table = be.LootTable ?? be.loot_table; if (!table) continue;
      out.push({ dim: d, kind: 'block', id: be.id, x: be.x, y: be.y, z: be.z, table, seed: String(be.LootTableSeed ?? be.loot_table_seed ?? 0) });
    }
    const e = readRegionChunk(dimDir(d, 'entities'), x, z, cache);
    for (const en of e?.Entities ?? []) {
      const table = en.LootTable ?? en.loot_table; if (!table) continue;
      const [ex, ey, ez] = en.Pos;
      out.push({ dim: d, kind: 'entity', id: en.id, x: ex, y: ey, z: ez, uuid: [...en.UUID], table, seed: String(en.LootTableSeed ?? en.loot_table_seed ?? 0) });
    }
  }
  return out;
}

const BRUSH = /suspicious_(sand|gravel)|brushable/;
function open() {
  found = collect();
  console.log('loot containers saved:', found.length, '(' + found.filter(f => BRUSH.test(f.id)).length + ' suspicious blocks)');
  fs.writeFileSync(path.join(dir, 'loot-seeds.json'), JSON.stringify(found, null, 0));
  // scratch chest for suspicious blocks: top of the first overworld rect
  const [sx, sz] = areas.overworld?.[0] ?? [0, 0], SX = sx * 16, SZ = sz * 16, SY = 310;
  found.forEach((f, i) => {
    const pre = `execute in minecraft:${DIM[f.dim]} run `;
    send(`say LOOT ${i}`);
    if (f.kind === 'entity') {
      const sel = `@e[type=${f.id},x=${f.x},y=${f.y},z=${f.z},distance=..0.01,limit=1]`;
      send(pre + `item replace entity ${sel} container.0 from entity ${sel} container.0`);
      send(pre + `data get entity ${sel} Items`);
    } else if (BRUSH.test(f.id)) {
      send(`execute in minecraft:overworld run setblock ${SX} ${SY} ${SZ} minecraft:air`);
      send(`execute in minecraft:overworld run setblock ${SX} ${SY} ${SZ} minecraft:chest{LootTable:"${f.table}",LootTableSeed:${f.seed}L}`);
      send(`execute in minecraft:overworld run item replace block ${SX} ${SY} ${SZ} container.0 from block ${SX} ${SY} ${SZ} container.0`);
      send(`execute in minecraft:overworld run data get block ${SX} ${SY} ${SZ} Items`);
    } else {
      send(pre + `item replace block ${f.x} ${f.y} ${f.z} container.0 from block ${f.x} ${f.y} ${f.z} container.0`);
      send(pre + `data get block ${f.x} ${f.y} ${f.z} ${f.id === 'minecraft:decorated_pot' ? 'item' : 'Items'}`);
    }
  });
  send('say LOOT END');
}

p.stdout.on('data', d => {
  const s = d.toString(); buf += s;
  if (stage >= 2) log += s;
  if (/ERROR|Exception/.test(s) && stage < 2) process.stdout.write(s);
  if (stage === 0 && /Done \(/.test(buf)) {
    send('tick freeze'); send('gamerule random_tick_speed 0'); send('gamerule randomTickSpeed 0');
    stage = 1; console.log('server up after', secs(), '; generating chunks…');
    for (const [d, rects] of Object.entries(areas)) for (const [x0, z0, x1, z1] of rects)
      for (let x = x0; x <= x1; x += 16) for (let z = z0; z <= z1; z += 16)
        send(`execute in minecraft:${DIM[d]} run forceload add ${x * 16} ${z * 16} ${Math.min(x1, x + 15) * 16 + 15} ${Math.min(z1, z + 15) * 16 + 15}`);
    send('save-all flush');
  }
  if (stage === 1 && /Saved the game/.test(s)) {
    let m; try { m = missing(); } catch { m = -1; }
    console.log('saved after', secs(), '; chunks not yet full:', m);
    if (m === 0) { stage = 2; open(); } else setTimeout(() => send('save-all flush'), 5000);
  }
  if (stage === 2 && /LOOT END/.test(s)) { stage = 3; finish(); send('stop'); }
});
p.stderr.on('data', d => process.stdout.write(d.toString()));
p.on('exit', c => console.log('server exited', c, 'after', secs()));

function finish() {
  // log lines: "[Server] LOOT i", then "... has the following entity/block data: [...]" or "Found no elements matching Items"
  const lines = log.split(/\r?\n/);
  let cur = -1, ok = 0;
  for (const l of lines) {
    const m = /\[Server\] LOOT (\d+)/.exec(l);
    if (m) { cur = +m[1]; continue; }
    if (cur < 0 || !found[cur]) continue;
    const d = /has the following (?:block|entity) data: (.*)$/.exec(l);
    if (d) { try { const v = parseSNBT(d[1]); found[cur].items = Array.isArray(v) ? v : [{ ...v, Slot: 0 }]; ok++; } catch (e) { found[cur].error = 'snbt: ' + e.message; } continue; }
    if (/Found no elements matching|has no item/.test(l)) { found[cur].items = []; ok++; continue; }
    if (/No (entity|block)|not a container|Unknown|Incorrect|Invalid|Expected|Could not/i.test(l)) found[cur].error = l.replace(/^.*?INFO\]: /, '');
  }
  fs.writeFileSync(path.join(dir, 'loot-ref.json'), JSON.stringify(found, (k, v) => typeof v === 'bigint' ? String(v) : v));
  console.log('opened', ok, '/', found.length, '→', path.join(dir, 'loot-ref.json'));
}
