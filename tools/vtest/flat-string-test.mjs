// node flat-string-test.mjs [count] — demo/flat-string.js's reading of Superflat strings against the game's own
// (PresetFlatWorldScreen.fromString, run by probe/FlatStringProbe.java from the 26.4 client jar on top of the 26.4 server's
// classes): every flat_level_generator_preset's string, hand-written edge cases and [count] (default 3000) random strings.
// For each: whether the game falls back to its default world, the layers it keeps, the biome, and the string its box shows
// for the result (flatString); then each superflat reference world's save round trip (below). Needs TOOLS_DIR/mc-26.4 (server-inner.jar, libraries via vtest/probe/classpath.txt, datagen
// reports) and TOOLS_DIR/decompiled-client-26.4/client-26.4.jar.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseFlatString, flatString, flatLinkSettings, OTHER_BIOMES, EXAMPLE } from '../../demo/flat-string.js';
import { flatParams, flatSpecOf } from '../../demo/exact.js';
import { flatSettings } from '../../demo/vanilla/flat.js';
import { readSave } from '../../demo/save.js';
import { TOOLS, jdkJava } from './tools-dir.mjs';
import { fileLoader } from './loader.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const v4 = path.join(TOOLS, 'mc-26.4'), clientJar = path.join(TOOLS, 'decompiled-client-26.4/client-26.4.jar');
const reports = path.join(v4, 'datagen/gen/reports');
const blocks = new Set(Object.keys(JSON.parse(fs.readFileSync(path.join(reports, 'blocks.json'), 'utf8'))));
const biomeReg = JSON.parse(fs.readFileSync(path.join(reports, 'registries.json'), 'utf8'))['minecraft:worldgen/biome'];
const biomes = biomeReg ? new Set(Object.keys(biomeReg.entries)) : new Set(fs.readdirSync(path.join(v4, 'vanilla/data/minecraft/worldgen/biome')).map(f => 'minecraft:' + f.replace('.json', '')));
const overworld = new Set([...biomes].filter(b => !OTHER_BIOMES.includes(b)));

// ---- the strings
const presetDir = path.join(v4, 'vanilla/data/minecraft/worldgen/flat_level_generator_preset');
const presets = fs.readdirSync(presetDir).map(f => { const s = JSON.parse(fs.readFileSync(path.join(presetDir, f), 'utf8')).settings; return [f.replace('.json', ''), flatString({ layers: s.layers, biome: s.biome ?? 'minecraft:plains' })]; });
const cases = [EXAMPLE, ...presets.map(p => p[1]),
  'minecraft:bedrock,2*minecraft:dirt,minecraft:grass_block', 'bedrock,2*dirt,grass_block;plains', 'bedrock,3*stone;desert;village', 'bedrock;minecraft:nether_wastes',
  'bedrock,2*dirt,grass_block;', 'bedrock,2*dirt,grass_block;nope', 'bedrock,2*dirt,grass_block;Plains', 'bedrock,,dirt', ',bedrock', 'bedrock,dirt,,,',
  'bedrock,dirt,', 'bedrock,2*', '*dirt', '2*3*dirt', '+2*dirt', '-3*dirt,stone', '0*dirt,stone', '007*stone', ' 2*dirt', '2 *dirt', '2* dirt', 'Stone', 'minecraft:Stone',
  'nope:stone', ':stone', 'minecraft:', 'minecraft:stone:x', '3;7,2*3,2;1;village', '7,2*3,2;1', '2147483647*stone', '2147483648*stone', '-2147483648*stone',
  '4000*stone,100*dirt,grass_block', '4064*stone,dirt', '4063*stone,5*dirt,grass_block', '1*stone,2147483647*dirt,sand', '384*stone,dirt', 'air', '0*stone',
  'bedrock,2*dirt,grass_block;the_void', 'water;minecraft:ocean', 'bedrock\t,dirt', 'bedrock,§dirt', 'a'.repeat(1300), 'stone,'.repeat(250) + 'dirt;desert',
  'item_frame', 'minecraft:air;minecraft:the_end', 'bedrock;;', 'bedrock;plains;', 'bedrock;minecraft:plains;x;y', ';plains', ';', 'stone;minecraft:..', '..:stone'];
// random strings from pieces likely to matter
const PIECES = ['bedrock', 'minecraft:dirt', 'stone', 'grass_block', 'snow', 'water', 'air', 'Stone', 'nope', 'item_frame', 'sand', 'minecraft:', ':', '*', ',', ',', ',', ';', ';', '2', '0', '-1', '+3', '384', '5000', '99999999999', ' ', 'plains', 'desert', 'nether_wastes', 'x', '.', '/'];
let rs = 20261210; const rnd = k => { rs = (rs * 1103515245 + 12345) >>> 0; return rs % k; };
const count = +(process.argv[2] ?? 3000);
// half of them free-form, half shaped like the format (layers of [count*]block, then a biome), with the odd slip
const NAMES = ['bedrock', 'minecraft:stone', 'dirt', 'grass_block', 'snow', 'water', 'lava', 'air', 'sand', 'glass', 'oak_leaves', 'Stone', 'nope', 'item_frame', 'minecraft:', ''];
const COUNTS = ['', '', '', '1*', '2*', '0*', '-4*', '+3*', '60*', '384*', '400*', '3000*', '4064*', '99999999999*', '2 *', '*'];
const BIOMES = ['', ';plains', ';minecraft:desert', ';snowy_plains', ';nether_wastes', ';the_void', ';nope', ';Desert', ';', ';plains;village'];
for (let i = 0; i < count; i++) {
  let s = '';
  if (i % 2) { const n = 1 + rnd(9); for (let j = 0; j < n; j++) s += PIECES[rnd(PIECES.length)]; }
  else { const n = 1 + rnd(6); s = Array.from({ length: n }, () => COUNTS[rnd(COUNTS.length)] + NAMES[rnd(NAMES.length) % (rnd(4) ? 11 : NAMES.length)]).join(',') + BIOMES[rnd(BIOMES.length)]; }
  cases.push(s);
}

// ---- the game's reading
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'flat-string-probe-'));
const cp = fs.readFileSync(path.join(v4, 'vtest/probe/classpath.txt'), 'utf8').trim();
const javac = jdkJava().replace(/java\.exe$/, 'javac.exe');
let r = spawnSync(javac, ['-nowarn', '-cp', cp, '-d', out, path.join(here, 'probe/FlatStringProbe.java')], { encoding: 'utf8' });
if (r.status !== 0) { console.error(r.stderr); process.exit(1); }
r = spawnSync(jdkJava(), ['-Xmx1500m', '-cp', out + ';' + cp, 'FlatStringProbe', clientJar], { cwd: out, input: cases.map(s => JSON.stringify(s)).join('\n') + '\n', encoding: 'utf8', maxBuffer: 1 << 28 });
const lines = r.stdout.trim().split('\n').filter(l => l.startsWith('{'));
if (lines.length !== cases.length) { console.error(r.stdout.slice(0, 3000), r.stderr.slice(0, 3000)); process.exit(1); }

// ---- compare
let same = 0, sameStr = 0, fails = 0, gameDefaults = 0, links = 0, linksOk = 0;
cases.forEach((s, i) => {
  const g = JSON.parse(lines[i]), p = parseFlatString(s, { blocks, biomes, overworld, box: false });
  const ours = p.gameDefault ? null : { layers: p.layers.map(l => [l.height, l.block]), biome: p.biome };
  const theirs = g.def ? null : { layers: g.layers, biome: g.biome };
  if (g.def) gameDefaults++;
  const ok = JSON.stringify(ours) === JSON.stringify(theirs);
  if (ok) same++;
  else if (fails++ < 20) console.log('DIFFER', JSON.stringify(s).slice(0, 120), '\n  game:', JSON.stringify(theirs)?.slice(0, 200), '\n  port:', JSON.stringify(ours)?.slice(0, 200), p.problems.map(q => q.text).join(' | ').slice(0, 300));
  // the string written back for the result
  if (!g.def && ours && flatString(p) === g.str) sameStr++;
  // the link round trip: the parsed settings → #layers=…&biome=… → read back → the same blocks from the bottom up
  if (ours && p.show) {
    links++;
    const spec = flatSpecOf(new URLSearchParams(flatParams({ settings: flatLinkSettings(p, null) }).slice(1)));
    const col = ls => { const a = []; for (const l of ls) for (let k = 0; k < l.height && a.length < 384; k++) a.push(l.block); return a.join(); };
    if (spec?.settings && col(spec.settings.layers) === col(p.layers.length && p.layers.some(l => l.height) ? p.layers : [{ block: 'minecraft:air', height: 1 }]) && spec.settings.biome === p.biome) linksOk++;
    else if (fails++ < 20) console.log('LINK', JSON.stringify(s).slice(0, 120), flatParams({ settings: flatLinkSettings(p, null) }).slice(0, 200));
  }
});
const read = cases.length - gameDefaults;
console.log(`strings: ${cases.length} (${presets.length} presets' own, ${cases.length - count - presets.length - 1} hand-written, ${count} random)`);
console.log(`same reading as the game: ${same}/${cases.length} (the game falls back to its default world for ${gameDefaults})`);
console.log(`string written back the same as the game's box: ${sameStr}/${read}`);
console.log(`link round trip (same blocks bottom up, same biome): ${linksOk}/${links}`);
for (const [n, s] of presets) console.log(`  ${n}: ${s}`);
fs.rmSync(out, { recursive: true, force: true });

// ---- saves: the server's superflat worlds (server-<seed>-flat-*) read as Open your world reads them (save.js), their
// string, the link save-open.js makes, the world after the reload (flat.js), and "Use string" with the save's own string on
// that world: nothing changes
const loader = fileLoader();
const norm = l => flatParams(flatSpecOf(new URLSearchParams(String(l).slice(1))));
let saves = 0, savesOk = 0;
for (const d of fs.readdirSync(TOOLS).filter(d => /^server-\d+-flat-/.test(d))) {
  const root = path.join(TOOLS, d, 'world'), files = [];
  for (const rel of ['level.dat', 'data/minecraft/world_gen_settings.dat']) {
    const f = path.join(root, rel);
    if (fs.existsSync(f)) files.push({ name: 'world/' + rel, size: fs.statSync(f).size, bytes: async () => new Uint8Array(fs.readFileSync(f)) });
  }
  const s = await readSave(files);
  if (s.worldType !== 'flat') continue;
  saves++;
  const text = flatString(s.flat), props = fs.readFileSync(path.join(TOOLS, d, 'server.properties'), 'utf8');
  const link = flatParams({ settings: flatLinkSettings(s.flat, { ...s.flat, structures: s.flat.structure_overrides }) });   // save-open.js
  const now = flatSettings(loader, flatSpecOf(new URLSearchParams(link.slice(1))));   // after the reload
  const p = parseFlatString(text, { blocks, biomes, overworld }), again = flatLinkSettings(p, now);
  const ok = !p.gameDefault && p.show && flatString(again) === flatString(now) && norm(flatParams({ settings: again })) === norm(link)
    && JSON.stringify(now.layers) === JSON.stringify(flatLinkSettings(s.flat, null).layers) && now.biome === s.flat.biome;
  if (ok) savesOk++;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${d}: ${text}${/generator-settings=\S/.test(props) ? '' : ' (the world type\'s own)'}`);
}
console.log(`saves round trip (string → link → world → string → no change): ${savesOk}/${saves}`);
process.exit(same === cases.length && sameStr === read && linksOk === links && savesOk === saves ? 0 : 1);
