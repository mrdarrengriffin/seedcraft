// [LEVEL_TYPE=large_biomes|amplified] node refgen-features.mjs <seed> <name> <strip> <cx0,cz0,cx1,cz1>… — like refgen-areas.mjs, but freezes ticking (tick freeze, random tick speed 0)
// as soon as the server is up, so saved chunks show generation results (no random ticks / fluid flow / growth) as far as possible.
// carvers,features,structures ('none' = full world). Output: tools/server-<seed>-<name>/world/dimensions/minecraft/overworld/region.
// Waits until every requested chunk is saved at status minecraft:full (re-saving periodically), then stops the server.
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path';
import { readChunk } from '../anvil.mjs';
import { parseFlatString } from '../../demo/flat-string.js';
import { TOOLS, jdkJava, serverJar, packFormat, packVersion } from './tools-dir.mjs';
const tools = TOOLS;
const [seed, name, stripArg, ...rectArgs] = process.argv.slice(2);
const strip = stripArg === 'none' ? [] : stripArg.split(',');
const rects = rectArgs.map(r => r.split(',').map(Number));
const dir = path.join(tools, `server-${seed}-${name}`);
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');   // accepted by the user for local reference generation
fs.writeFileSync(path.join(dir, 'server.properties'), [`level-seed=${seed}`, 'online-mode=false', `server-port=${process.env.SERVER_PORT ?? 25598}`, 'enable-rcon=false', 'view-distance=3', 'simulation-distance=3',
  'spawn-protection=0', 'max-players=1', `generate-structures=${!strip.includes('structures')}`, 'enable-query=false', 'region-file-compression=deflate', 'pause-when-empty-seconds=-1', 'difficulty=peaceful', 'max-tick-time=-1',
  // LEVEL_TYPE=large_biomes | amplified: the world type (world preset) the server makes the world with
  ...(process.env.LEVEL_TYPE ? [`level-type=minecraft\\:${process.env.LEVEL_TYPE}`] : []),
  // FLAT_PRESET=snowy_kingdom (with LEVEL_TYPE=flat): that flat_level_generator_preset's settings as the server's generator-settings
  ...(process.env.FLAT_PRESET ? [`generator-settings=${JSON.stringify(JSON.parse(fs.readFileSync(path.join(tools, `vanilla/data/minecraft/worldgen/flat_level_generator_preset/${process.env.FLAT_PRESET}.json`), 'utf8')).settings)}`] : []),
  // FLAT_STRING=<the game's Superflat string> (with LEVEL_TYPE=flat): the settings the game's Presets screen makes from it in a
  // new Superflat world: its layers (as the game keeps them, uncut) and biome, the world type's own structures, no features
  ...(process.env.FLAT_STRING ? [`generator-settings=${flatStringJson(process.env.FLAT_STRING)}`] : [])].join('\n') + '\n');
function flatStringJson(text) {
  const p = parseFlatString(text), own = JSON.parse(fs.readFileSync(path.join(tools, 'vanilla/data/minecraft/worldgen/world_preset/flat.json'), 'utf8')).dimensions['minecraft:overworld'].generator.settings;
  if (p.gameDefault) throw new Error('the game ignores this string: ' + p.problems.map(q => q.text).join(' '));
  return JSON.stringify({ ...own, layers: p.layers, biome: p.biome });
}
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
// EXTRA_PACK=<dir>[;<dir>…]: data packs, in load order (named extra-1, extra-2… so the server adds them in that order; see
// loader.mjs DATA_OVERLAY, which takes the same list)
(process.env.EXTRA_PACK ?? '').split(';').filter(Boolean).forEach((p, i) => fs.cpSync(p, path.join(dir, `world/datapacks/extra-${i + 1}`), { recursive: true }));
// 26.x saves the overworld in world/dimensions/minecraft/overworld; older versions in world/region
const region26 = path.join(dir, 'world/dimensions/minecraft/overworld/region'), regionOld = path.join(dir, 'world/region');
const regionNow = () => (!fs.existsSync(region26) && fs.existsSync(regionOld) ? regionOld : region26);
const missing = () => { let n = 0; const region = regionNow(); for (const [x0, z0, x1, z1] of rects) for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) { const c = fs.existsSync(region) ? readChunk(region, x, z) : null; if (!c || c.status !== 'minecraft:full') n++; } return n; };
const p = spawn(jdkJava(), ['-Xmx2G', '-jar', serverJar(), '--nogui'], { cwd: dir });
let buf = '', stage = 0; const t0 = Date.now();
const send = c => { p.stdin.write(c + '\n'); };
p.stdout.on('data', d => {
  buf += d; const s = d.toString(); if (/ERROR|Exception|[Gg]ame ?rule|frozen|Unknown/i.test(s)) process.stdout.write(s);
  if (stage === 0 && /Done \(/.test(buf)) {
    send('tick freeze'); send('gamerule randomTickSpeed 0'); send('gamerule random_tick_speed 0');
    stage = 1; console.log('server up after', ((Date.now() - t0) / 1000).toFixed(0), 's; generating chunks…');
    for (const [x0, z0, x1, z1] of rects) send(`forceload add ${x0 * 16} ${z0 * 16} ${x1 * 16 + 15} ${z1 * 16 + 15}`);
    send('save-all flush');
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
