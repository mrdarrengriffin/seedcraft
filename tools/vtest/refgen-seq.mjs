// node refgen-seq.mjs <seed> <name> <strip> <delayMs> <cx0,cz0,cx1,cz1>… — like refgen-features.mjs (ticking frozen), but requests the chunks
// ONE AT A TIME (forceload per chunk, x outer / z inner within each rectangle, <delayMs> apart) so every chunk's decoration order is
// deterministic: the FULL task of chunk X decorates X's undecorated 3×3 neighbours in x-major order (ChunkGenerationTask.scheduleLayer).
// feature-diff.mjs in shared mode requesting the same sequence reproduces that order.
// as soon as the server is up, so saved chunks show generation results (no random ticks / fluid flow / growth) as far as possible.
// carvers,features,structures ('none' = full world). Output: tools/server-<seed>-<name>/world/dimensions/minecraft/overworld/region.
// Waits until every requested chunk is saved at status minecraft:full (re-saving periodically), then stops the server.
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path';
import { readChunk } from '../anvil.mjs';
import { TOOLS, jdkJava, serverJar, packFormat, packVersion } from './tools-dir.mjs';
const tools = TOOLS;
const [seed, name, stripArg, delayArg, ...rectArgs] = process.argv.slice(2);
const delay = +delayArg;
const strip = stripArg === 'none' ? [] : stripArg.split(',');
const rects = rectArgs.map(r => r.split(',').map(Number));
const dir = path.join(tools, `server-${seed}-${name}`);
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');   // accepted by the user for local reference generation
fs.writeFileSync(path.join(dir, 'server.properties'), [`level-seed=${seed}`, 'online-mode=false', `server-port=${process.env.SERVER_PORT ?? 25598}`, 'enable-rcon=false', 'view-distance=3', 'simulation-distance=3',
  'spawn-protection=0', 'max-players=1', `generate-structures=${!strip.includes('structures')}`, 'enable-query=false', 'region-file-compression=deflate', 'pause-when-empty-seconds=-1', 'difficulty=peaceful', 'max-tick-time=-1'].join('\n') + '\n');
if (strip.includes('carvers') || strip.includes('features')) {
  const pack = path.join(dir, 'world/datapacks/strip');
  const biomeSrc = path.join(tools, 'vanilla/data/minecraft/worldgen/biome'), biomeDst = path.join(pack, 'data/minecraft/worldgen/biome');
  fs.mkdirSync(biomeDst, { recursive: true });
  fs.writeFileSync(path.join(pack, 'pack.mcmeta'), JSON.stringify({ pack: { description: 'strip ' + strip.join('+'), ...packVersion() } }));
  for (const f of fs.readdirSync(biomeSrc).filter(f => f.endsWith('.json'))) {
    const b = JSON.parse(fs.readFileSync(path.join(biomeSrc, f), 'utf8'));
    if (strip.includes('carvers')) b.carvers = Array.isArray(b.carvers) ? [] : {};   // before 1.21.2: {air: [...], liquid: [...]}
    if (strip.includes('features')) b.features = [];
    fs.writeFileSync(path.join(biomeDst, f), JSON.stringify(b));
  }
}
// 26.x saves the overworld in world/dimensions/minecraft/overworld; older versions in world/region
const region26 = path.join(dir, 'world/dimensions/minecraft/overworld/region'), regionOld = path.join(dir, 'world/region');
const missing = () => { const region = !fs.existsSync(region26) && fs.existsSync(regionOld) ? regionOld : region26; let n = 0; for (const [x0, z0, x1, z1] of rects) for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) { const c = fs.existsSync(region) ? readChunk(region, x, z) : null; if (!c || c.status !== 'minecraft:full') n++; } return n; };
const p = spawn(jdkJava(), ['-Xmx2G', '-jar', serverJar(), '--nogui'], { cwd: dir });
let buf = '', stage = 0; const t0 = Date.now();
const send = c => { p.stdin.write(c + '\n'); };
p.stdout.on('data', d => {
  buf += d; const s = d.toString(); if (/ERROR|Exception|[Gg]ame ?rule|frozen|Unknown/i.test(s)) process.stdout.write(s);
  if (stage === 0 && /Done \(/.test(buf)) {
    send('tick freeze'); send('gamerule randomTickSpeed 0'); send('gamerule random_tick_speed 0');
    stage = 1; console.log('server up after', ((Date.now() - t0) / 1000).toFixed(0), 's; generating chunks…');
    const seq = [];
    for (const [x0, z0, x1, z1] of rects) for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) seq.push([x, z]);
    let i = 0;
    const next = () => { if (i < seq.length) { const [x, z] = seq[i++]; send(`forceload add ${x * 16} ${z * 16}`); setTimeout(next, delay); } else send('save-all flush'); };
    next();
  }
  if (stage === 1 && /Saved the game/.test(s)) {
    // region reads race with the server's writer; good enough as a completeness poll
    let m; try { m = missing(); } catch { m = -1; }
    console.log('saved after', ((Date.now() - t0) / 1000).toFixed(0), 's; chunks not yet full:', m);
    if (m === 0) { stage = 2; send('stop'); } else setTimeout(() => send('save-all flush'), 5000);
  }
});
p.stderr.on('data', d => process.stdout.write(d.toString()));
p.on('exit', c => console.log('server exited', c));
