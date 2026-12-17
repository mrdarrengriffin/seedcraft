// node refgen-dims.mjs <seed> <name> <strip> <dim:cx0,cz0,cx1,cz1>…
// Reference worlds for the Nether and the End (and the overworld): like refgen-features.mjs (tick freeze, random tick
// speed 0, strip = comma list of carvers,features,structures or 'none'), but each rectangle names its dimension:
//   overworld:-8,-8,7,7   the_nether:-8,-8,7,7   the_end:60,-8,75,7
// Output: $TOOLS_DIR/server-<seed>-<name>/world/dimensions/minecraft/<dim>/region (TOOLS_DIR defaults to tools/).
// Waits until every requested chunk is saved at status minecraft:full, then stops the server.
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path';
import { toolsDir } from './dims-common.mjs';
import { TOOLS, jdkJava, serverJar, packFormat, packVersion } from './tools-dir.mjs';
const here = TOOLS;
const tools = toolsDir();
const [seed, name, stripArg, ...rectArgs] = process.argv.slice(2);
const strip = stripArg === 'none' ? [] : stripArg.split(',');
const rects = rectArgs.map(r => { const [d, c] = r.split(':'); return [d, ...c.split(',').map(Number)]; });
const dir = path.join(tools, `server-${seed}-${name}`);
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');   // accepted by the user for local reference generation
fs.writeFileSync(path.join(dir, 'server.properties'), [`level-seed=${seed}`, 'online-mode=false', `server-port=${process.env.SERVER_PORT ?? 25597}`, 'enable-rcon=false', 'view-distance=3', 'simulation-distance=3',
  'spawn-protection=0', 'max-players=1', `generate-structures=${!strip.includes('structures')}`, 'enable-query=false', 'region-file-compression=deflate', 'pause-when-empty-seconds=-1', 'difficulty=peaceful', 'max-tick-time=-1'].join('\n') + '\n');
if (strip.includes('carvers') || strip.includes('features')) {
  const pack = path.join(dir, 'world/datapacks/strip');
  const biomeSrc = path.join(here, 'vanilla/data/minecraft/worldgen/biome'), biomeDst = path.join(pack, 'data/minecraft/worldgen/biome');
  fs.mkdirSync(biomeDst, { recursive: true });
  fs.writeFileSync(path.join(pack, 'pack.mcmeta'), JSON.stringify({ pack: { description: 'strip ' + strip.join('+'), ...packVersion() } }));
  for (const f of fs.readdirSync(biomeSrc).filter(f => f.endsWith('.json'))) {
    const b = JSON.parse(fs.readFileSync(path.join(biomeSrc, f), 'utf8'));
    if (strip.includes('carvers')) b.carvers = Array.isArray(b.carvers) ? [] : {};   // before 1.21.2: {air: [...], liquid: [...]}
    if (strip.includes('features')) b.features = [];
    fs.writeFileSync(path.join(biomeDst, f), JSON.stringify(b));
  }
}
if (process.env.EXTRA_PACK) fs.cpSync(process.env.EXTRA_PACK, path.join(dir, 'world/datapacks/extra'), { recursive: true });
let gen = 0;
async function missing() {   // a fresh anvil.mjs instance each poll (it caches region files)
  const { readChunk } = await import(`../anvil.mjs?poll=${gen++}`);
  let n = 0;
  for (const [d, x0, z0, x1, z1] of rects) {
    const region26 = path.join(dir, `world/dimensions/minecraft/${d}/region`), OLD = { the_nether: "DIM-1", the_end: "DIM1", overworld: "" };
    const region = fs.existsSync(region26) ? region26 : path.join(dir, "world", OLD[d], "region");   // before 26.1: world/DIM-1, world/DIM1
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) { const c = fs.existsSync(region) ? readChunk(region, x, z) : null; if (!c || c.status !== 'minecraft:full') n++; }
  }
  return n;
}
const p = spawn(jdkJava(), ['-Xmx2G', '-jar', serverJar(), '--nogui'], { cwd: dir });
let buf = '', stage = 0; const t0 = Date.now();
const send = c => { p.stdin.write(c + '\n'); };
p.stdout.on('data', async d => {
  buf += d; const s = d.toString(); if (/ERROR|Exception|Unknown|Too many/i.test(s)) process.stdout.write(s);
  if (stage === 0 && /Done \(/.test(buf)) {
    send('tick freeze'); send('gamerule random_tick_speed 0');
    stage = 1; console.log('server up after', ((Date.now() - t0) / 1000).toFixed(0), 's; generating chunks…');
    for (const [d, x0, z0, x1, z1] of rects)
      for (let x = x0; x <= x1; x += 16) for (let z = z0; z <= z1; z += 16)
        send(`execute in minecraft:${d} run forceload add ${x * 16} ${z * 16} ${Math.min(x1, x + 15) * 16 + 15} ${Math.min(z1, z + 15) * 16 + 15}`);
    send('save-all flush');
  }
  if (stage === 1 && /Saved the game/.test(s)) {
    let m; try { m = await missing(); } catch (e) { m = -1; }
    console.log('saved after', ((Date.now() - t0) / 1000).toFixed(0), 's; chunks not yet full:', m);
    if (m === 0) { stage = 2; send('stop'); } else setTimeout(() => send('save-all flush'), 5000);
  }
});
p.stderr.on('data', d => process.stdout.write(d.toString()));
p.on('exit', c => console.log('server exited', c));
