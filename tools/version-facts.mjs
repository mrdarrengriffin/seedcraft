// node tools/version-facts.mjs <version> [root] — set up an older (or newer) game version for the exactness tools, and
// list what of its world generation the port doesn't know yet.
//
//   root defaults to $SEEDCRAFT_VERSIONS, else ~/seedcraft-mc-data (outside it: jars, data and
//   reference worlds are Mojang's and are never committed). Everything goes into <root>/mc-<version>/, laid out like tools/
//   (see tools/vtest/tools-dir.mjs), so the same tests run with TOOLS_DIR=<root>/mc-<version>:
//     server-<version>.jar, client-<version>.jar  the official jars, from Mojang's own version manifest (sha1 checked)
//     inner/server-inner.jar                      the server's own classes (the jar bundled inside the server jar)
//     vanilla/data/                               the client jar's data/ (worldgen JSON, tags, templates)
//     datagen/gen/reports/                        the game's data generator reports (biome tables, blocks, …)
//     facts.json                                  the version's data and pack formats, and the worldgen types its data
//                                                 uses that the port doesn't place (density functions, features, carvers…)
//   Steps that already ran (the file is there) are skipped. Java: JAVA=<java.exe>, else a jdk-25* in tools/ or root.
//
// The biome tables then go into the repo (numbers only) with `node tools/vtest/gen-biome-params.mjs`.
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib'; import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process'; import os from 'node:os'; import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), repo = path.resolve(here, '..');
const MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const args = process.argv.slice(2).filter(a => !a.startsWith('--')), noDatagen = process.argv.includes('--no-datagen');   // --no-datagen: skip the Java step
const version = args[0];
if (!version) { console.error('usage: node tools/version-facts.mjs <version> [root]'); process.exit(1); }
const root = path.resolve(args[1] || process.env.SEEDCRAFT_VERSIONS || path.join(os.homedir(), 'seedcraft-mc-data'));
const dir = path.join(root, 'mc-' + version); fs.mkdirSync(dir, { recursive: true });
const log = (...a) => console.log('[' + version + ']', ...a);

// ---- zip (central directory) reading of a local file
function zipEntries(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength); let e = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('not a zip');
  const n = dv.getUint16(e + 10, true), out = new Map(), dec = new TextDecoder(); let p = dv.getUint32(e + 16, true);
  for (let k = 0; k < n; k++) {
    const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nl));
    out.set(name, { method: dv.getUint16(p + 10, true), csize: dv.getUint32(p + 20, true), off: dv.getUint32(p + 42, true) });
    p += 46 + nl + xl + cl;
  }
  const read = name => { const x = out.get(name); if (!x) return null; const s = x.off + 30 + dv.getUint16(x.off + 26, true) + dv.getUint16(x.off + 28, true);
    const raw = buf.subarray(s, s + x.csize); return x.method === 8 ? zlib.inflateRawSync(raw) : Buffer.from(raw); };
  return { names: [...out.keys()], read };
}
const sha1 = b => crypto.createHash('sha1').update(b).digest('hex');
async function download(url, file, hash) {
  if (fs.existsSync(file) && (!hash || sha1(fs.readFileSync(file)) === hash)) return fs.readFileSync(file);
  const r = await fetch(url); if (!r.ok) throw new Error(url + ': ' + r.status);
  const b = Buffer.from(await r.arrayBuffer()); if (hash && sha1(b) !== hash) throw new Error('sha1 mismatch for ' + url);
  fs.writeFileSync(file, b); log('downloaded', path.basename(file), (b.length / 1e6).toFixed(1), 'MB'); return b;
}
function java() {
  if (process.env.JAVA) return process.env.JAVA;
  for (const d of [path.join(repo, 'tools'), root, path.join(repo, '..', '..', '..', 'tools')]) {
    const j = fs.existsSync(d) && fs.readdirSync(d).find(n => n.startsWith('jdk-25')); if (j) return path.join(d, j, 'bin', 'java.exe');
  }
  return 'java';
}

// ---- 1. jars from Mojang's manifest
const manifest = await (await fetch(MANIFEST)).json();
const entry = manifest.versions.find(v => v.id === version); if (!entry) throw new Error('no version ' + version + ' in the manifest');
const meta = await (await fetch(entry.url)).json();
const serverFile = path.join(dir, `server-${version}.jar`), clientFile = path.join(dir, `client-${version}.jar`);
const server = await download(meta.downloads.server.url, serverFile, meta.downloads.server.sha1);
const client = await download(meta.downloads.client.url, clientFile, meta.downloads.client.sha1);

// ---- 2. the server's own classes (bundler, 1.18+) and the client jar's data/
const sz = zipEntries(server), inner = path.join(dir, 'inner', 'server-inner.jar');
if (!fs.existsSync(inner)) {
  const list = sz.read('META-INF/versions.list')?.toString().trim().split('\n').map(l => l.split('\t')[2]);
  const name = list ? 'META-INF/versions/' + list[0].trim() : null;
  fs.mkdirSync(path.dirname(inner), { recursive: true });
  fs.writeFileSync(inner, name ? sz.read(name) : server); log('inner jar', name || '(not bundled)');
}
const dataDir = path.join(dir, 'vanilla');
if (!fs.existsSync(path.join(dataDir, 'data', 'minecraft'))) {
  const cz = zipEntries(client); let n = 0;
  for (const name of cz.names) if (name.startsWith('data/') && !name.endsWith('/')) {
    // before 1.21 the folders were plural: written under their 1.21 names, as demo/jar.js reads them (modernName)
    const modern = name.replace(/^data\/minecraft\/structures\//, 'data/minecraft/structure/').replace(/^data\/minecraft\/tags\/(block|fluid)s\//, 'data/minecraft/tags/$1/');
    const f = path.join(dataDir, modern); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, cz.read(name)); n++;
  }
  log('extracted', n, 'data files');
}
const vjson = JSON.parse(zipEntries(client).read('version.json')?.toString() || sz.read('version.json').toString());

// ---- 3. data generator reports
const reports = path.join(dir, 'datagen', 'gen', 'reports');
if (!noDatagen && !fs.existsSync(reports)) {
  fs.mkdirSync(path.join(dir, 'datagen'), { recursive: true });
  log('running the data generator (--reports)…');
  execFileSync(java(), ['-DbundlerMainClass=net.minecraft.data.Main', '-jar', serverFile, '--reports', '--output', 'gen'],
    { cwd: path.join(dir, 'datagen'), stdio: ['ignore', 'ignore', 'inherit'] });
}

// ---- 4. facts: formats, and the worldgen types the data uses that the port doesn't know
const wg = path.join(dataDir, 'data', 'minecraft', 'worldgen');
const walk = d => fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]) : [];
// the `type` of every object (with `withKey`: only of objects that also have that key, e.g. a feature's `config`)
const types = (sub, withKey = null) => { const s = new Map();
  for (const f of walk(path.join(wg, sub))) { const visit = o => { if (Array.isArray(o)) return o.forEach(visit); if (!o || typeof o !== 'object') return;
      if (typeof o.type === 'string' && (!withKey || withKey in o)) s.set(o.type, (s.get(o.type) || 0) + 1); for (const v of Object.values(o)) visit(v); };
    visit(JSON.parse(fs.readFileSync(f, 'utf8'))); }
  return Object.fromEntries([...s].sort()); };
const strip = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k.replace(/^minecraft:/, ''), v]));
const { SUPPORTED_FEATURE_TYPES, NON_WORLDGEN_FEATURE_TYPES } = await import(new URL('../demo/vanilla/version.js', import.meta.url));
// configured features (26.3 renamed the folder `feature`), placed features' inline ones too
const featureDir = fs.existsSync(path.join(wg, 'configured_feature')) ? 'configured_feature' : 'feature';
const featureTypes = strip({ ...types(featureDir, 'config'), ...types('placed_feature', 'config') });
const ns = JSON.parse(fs.readFileSync(path.join(wg, 'noise_settings', 'overworld.json'), 'utf8'));
const facts = {
  version, java: meta.javaVersion?.majorVersion, world_version: vjson.world_version, data_pack: vjson.pack_version?.data_major ?? vjson.pack_version?.data ?? vjson.pack_version,
  noise_settings_keys: Object.keys(ns), noise_router: ns.noise_router ? Object.keys(ns.noise_router) : null,
  final_density_file: fs.existsSync(path.join(wg, 'density_function', 'overworld', 'final_density.json')),
  density_function_types: strip({ ...types('density_function'), ...types('noise_settings') }),
  feature_types: featureTypes,
  feature_types_unsupported: Object.keys(featureTypes).filter(t => !SUPPORTED_FEATURE_TYPES.has(t) && !NON_WORLDGEN_FEATURE_TYPES.has(t)),
  carver_types: strip(types(fs.existsSync(path.join(wg, 'configured_carver')) ? 'configured_carver' : 'carver', 'config')),
  structure_types: strip(types('structure')),
  biomes: walk(path.join(wg, 'biome')).length,
};
fs.writeFileSync(path.join(dir, 'facts.json'), JSON.stringify(facts, null, 1));
log('facts.json:', JSON.stringify({ ...facts, density_function_types: Object.keys(facts.density_function_types), feature_types: undefined, structure_types: undefined }));
