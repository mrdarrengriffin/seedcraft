// node refgen-stripped.mjs <seed> <cx0> <cz0> <cx1> <cz1> [strip]
// strip: comma list of carvers,features,structures (default all three). Output dir: server-<seed>-stripped (default)
// or server-<seed>-no-<list joined by '-'>.
// Like tools/refgen.mjs, but generates a "noise only" reference world: a data pack empties every biome's
// carvers and features, and generate-structures=false (so no beardifier). What remains is the noise fill +
// material rules (surface blocks, bedrock, deepslate, ore veins), which don't change solid/fluid/air classes.
// Output: tools/server-<seed>-stripped/world/dimensions/minecraft/overworld/region
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path';
import { TOOLS, jdkJava, serverJar, packFormat, packVersion } from './tools-dir.mjs';
const tools = TOOLS;
// the seed stays a string: a 64-bit seed loses digits as a Number
const seed = process.argv[2], [cx0, cz0, cx1, cz1] = process.argv.slice(3, 7).map(Number);
const strip = (process.argv[7] ?? 'carvers,features,structures').split(',');
const dir = path.join(tools, process.argv[7] ? `server-${seed}-no-${strip.join('-')}` : `server-${seed}-stripped`);
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');   // accepted by the user for local reference generation
fs.writeFileSync(path.join(dir, 'server.properties'), [`level-seed=${seed}`, 'online-mode=false', `server-port=${process.env.SERVER_PORT ?? 25598}`, 'enable-rcon=false', 'view-distance=3', 'simulation-distance=3',
  'spawn-protection=0', 'max-players=1', `generate-structures=${!strip.includes('structures')}`, 'enable-query=false', 'region-file-compression=deflate', 'pause-when-empty-seconds=-1', 'difficulty=peaceful', 'max-tick-time=-1'].join('\n') + '\n');
const pack = path.join(dir, 'world/datapacks/strip');
const biomeSrc = path.join(tools, 'vanilla/data/minecraft/worldgen/biome'), biomeDst = path.join(pack, 'data/minecraft/worldgen/biome');
fs.mkdirSync(biomeDst, { recursive: true });
fs.writeFileSync(path.join(pack, 'pack.mcmeta'), JSON.stringify({ pack: { description: 'strip carvers+features', ...packVersion() } }));
for (const f of fs.readdirSync(biomeSrc).filter(f => f.endsWith('.json'))) {
  const b = JSON.parse(fs.readFileSync(path.join(biomeSrc, f), 'utf8'));
  if (strip.includes('carvers')) b.carvers = Array.isArray(b.carvers) ? [] : {};   // before 1.21.2: {air: [...], liquid: [...]}
  if (strip.includes('features')) b.features = [];
  fs.writeFileSync(path.join(biomeDst, f), JSON.stringify(b));
}
const p = spawn(jdkJava(), ['-Xmx2G', '-jar', serverJar(), '--nogui'], { cwd: dir });
let buf = '', stage = 0; const t0 = Date.now();
const send = c => { p.stdin.write(c + '\n'); };
p.stdout.on('data', d => {
  buf += d; const s = d.toString(); if (/ERROR|Exception|datapack|data pack/i.test(s)) process.stdout.write(s);
  if (stage === 0 && /Done \(/.test(buf)) {
    stage = 1; console.log('server up after', ((Date.now() - t0) / 1000).toFixed(0), 's; generating chunks…');
    send('datapack list');
    for (let x = cx0; x <= cx1; x += 16) for (let z = cz0; z <= cz1; z += 16) send(`forceload add ${x * 16} ${z * 16} ${Math.min(cx1, x + 15) * 16 + 15} ${Math.min(cz1, z + 15) * 16 + 15}`);
    send('save-all flush');
  }
  if (stage === 1 && /Saved the game/.test(s)) { stage = 2; console.log('saved after', ((Date.now() - t0) / 1000).toFixed(0), 's'); send('stop'); }
});
p.stderr.on('data', d => process.stdout.write(d.toString()));
p.on('exit', c => console.log('server exited', c));
