// node tools/locate-ref.mjs <seed> <out.txt> [queries.txt]
// Ask the official dedicated server what /locate answers: starts the server for <seed> (a fresh world under
// $TOOLS/server-locate-<seed>), runs each query line as `execute positioned <x> <y> <z> run locate <what>` from the console,
// and writes one line per query: "<x> <y> <z> <what> => <the server's answer>". Default queries: every overworld structure set
// and a set of biomes from three origins; DIM=nether|end: that dimension's structures and biomes. TOOLS = the folder with server-26.3.jar and jdk-25* (default: this folder).
// You supply the server jar and accept Mojang's EULA yourself; nothing it writes is committed (tools/server*/ is ignored).
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path';

const [seed, outFile, qFile] = process.argv.slice(2);
if (!seed || !outFile) { console.log('usage: node locate-ref.mjs <seed> <out.txt> [queries.txt]'); process.exit(2); }
const TOOLS = path.resolve(process.env.TOOLS_DIR ?? process.env.TOOLS ?? path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')));
const ORIGINS = [[0, 64, 0], [5000, 70, -3000], [-21000, 64, 12500]];
const WHAT = ['structure #minecraft:village', 'structure minecraft:village_plains', 'structure minecraft:village_snowy', 'structure minecraft:pillager_outpost',
  'structure minecraft:mansion', 'structure minecraft:monument', 'structure minecraft:stronghold', 'structure minecraft:ancient_city', 'structure minecraft:trial_chambers',
  'structure minecraft:buried_treasure', 'structure #minecraft:mineshaft', 'structure minecraft:mineshaft_mesa', 'structure minecraft:desert_pyramid', 'structure minecraft:jungle_pyramid',
  'structure minecraft:swamp_hut', 'structure minecraft:igloo', 'structure #minecraft:shipwreck', 'structure minecraft:shipwreck_beached', 'structure minecraft:ocean_ruin_warm',
  'structure #minecraft:ruined_portal', 'structure minecraft:ruined_portal_mountain', 'structure minecraft:trail_ruins', 'structure minecraft:abandoned_camp_forest',
  'biome minecraft:plains', 'biome minecraft:mushroom_fields', 'biome minecraft:ice_spikes', 'biome minecraft:deep_dark', 'biome minecraft:lush_caves', 'biome minecraft:cherry_grove',
  'biome minecraft:badlands', 'biome minecraft:pale_garden', 'biome minecraft:dripstone_caves', 'biome minecraft:jungle'];
// DIM=nether|end: ask in that dimension (`execute in minecraft:the_nether …`), with its own default queries
const DIM = process.env.DIM ?? 'overworld', IN = {overworld: 'minecraft:overworld', nether: 'minecraft:the_nether', end: 'minecraft:the_end'}[DIM];
if (!IN) { console.log('DIM: overworld | nether | end'); process.exit(2); }
const BY_DIM = {
  overworld: [ORIGINS, WHAT],
  nether: [[[0, 64, 0], [700, 64, -400], [-2600, 64, 1500]], ['structure minecraft:fortress', 'structure minecraft:bastion_remnant', 'structure minecraft:nether_fossil',
    'structure minecraft:ruined_portal_nether', 'structure #minecraft:ruined_portal', 'biome minecraft:crimson_forest', 'biome minecraft:warped_forest', 'biome minecraft:soul_sand_valley',
    'biome minecraft:basalt_deltas', 'biome minecraft:nether_wastes']],
  end: [[[0, 64, 0], [1500, 64, 800], [-4000, 64, -2500]], ['structure minecraft:end_city', 'biome minecraft:end_highlands', 'biome minecraft:end_midlands',
    'biome minecraft:small_end_islands', 'biome minecraft:end_barrens']],
};
// an older version's data (TOOLS/vanilla/data) may not have every structure or biome asked about: those are left out
const has = w => { const [kind, id] = w.split(' '), tag = id.startsWith('#'), [, name] = id.replace('#', '').split(':');
  const f = tag ? `tags/worldgen/${kind}/${name}.json` : `worldgen/${kind}/${name}.json`, root = path.join(TOOLS, 'vanilla/data/minecraft');
  return !fs.existsSync(root) || fs.existsSync(path.join(root, f)); };
const queries = qFile ? fs.readFileSync(qFile, 'utf8').split('\n').map(l => l.trim()).filter(Boolean)
  : BY_DIM[DIM][0].flatMap(([x, y, z]) => BY_DIM[DIM][1].filter(has).map(w => `${x} ${y} ${z} ${w}`));

// LEVEL_TYPE=flat (large_biomes, amplified…): a world of that type, in its own folder (server-locate-<seed>-<type>)
const LEVEL_TYPE = process.env.LEVEL_TYPE ?? null;
const dir = path.join(TOOLS, `server-locate-${seed}${LEVEL_TYPE ? '-' + LEVEL_TYPE : ''}`);
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');   // accepted by the user for local reference generation
fs.writeFileSync(path.join(dir, 'server.properties'), [`level-seed=${seed}`, 'online-mode=false', `server-port=${process.env.SERVER_PORT ?? 25598}`, 'enable-rcon=false', 'view-distance=2', 'simulation-distance=2',
  'spawn-protection=0', 'max-players=1', 'generate-structures=true', 'enable-query=false', 'pause-when-empty-seconds=-1', 'difficulty=peaceful', 'max-tick-time=-1',
  ...(LEVEL_TYPE ? [`level-type=minecraft\\:${LEVEL_TYPE}`] : [])].join('\n') + '\n');
// the Java and server jar as the vtest tools find them (JAVA=, SERVER_JAR=; an older version's folder has its own server jar)
const { jdkJava, serverJar } = await import('./vtest/tools-dir.mjs');
const p = spawn(jdkJava(), ['-Xmx2G', '-jar', serverJar(), '--nogui'], { cwd: dir });
const out = [], t0 = Date.now();
let buf = '', qi = -1, waiting = false, timer = null;
const send = c => p.stdin.write(c + '\n');
function next() {
  clearTimeout(timer);
  if (++qi >= queries.length) { fs.writeFileSync(outFile, out.join('\n') + '\n'); console.log(`${out.length} answers in ${((Date.now() - t0) / 1000).toFixed(0)} s → ${outFile}`); send('stop'); return; }
  const [x, y, z, ...w] = queries[qi].split(' ');
  waiting = true; send(`execute in ${IN} positioned ${x} ${y} ${z} run locate ${w.join(' ')}`);
  timer = setTimeout(() => { out.push(`${queries[qi]} => TIMEOUT`); next(); }, 300000);
}
p.stdout.on('data', d => {
  buf += d;
  let nl;
  while ((nl = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
    if (qi < 0 && /Done \(/.test(line)) { console.log('server up after', ((Date.now() - t0) / 1000).toFixed(0), 's'); next(); continue; }
    if (!waiting) continue;
    const m = line.match(/\]: (?:System chat: )?(The nearest .*|Could not find .*|Unknown .*|Incorrect .*)$/);
    if (m && !/^Locating element/.test(m[1])) { waiting = false; out.push(`${queries[qi]} => ${m[1]}`); console.log(out.at(-1)); next(); }
  }
});
p.stderr.on('data', d => process.stdout.write(d.toString()));
p.on('exit', c => { clearTimeout(timer); console.log('server exited', c); });
