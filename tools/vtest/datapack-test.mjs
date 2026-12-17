// node datapack-test.mjs <pack.zip|dir>… — demo/datapack.js (what the page will use) against the test loader (loader.mjs
// DATA_OVERLAY, which the exactness numbers were made with): reads each pack (zip or folder), checks it, merges them over the
// game's data in the order given, and compares every file the packs touch with what fileLoader gives for the same packs.
import fs from 'node:fs'; import path from 'node:path';
import { readPack, mergePacks, checkPack } from '../../demo/datapack.js';
import { toolsPath } from './tools-dir.mjs';

const args = process.argv.slice(2), version = process.env.VERSION ?? '26.3';
if (!args.length) { console.log('usage: node datapack-test.mjs <pack.zip|dir>…'); process.exit(2); }
const folder = d => { const m = new Map(); for (const f of fs.readdirSync(d, { recursive: true })) { const p = path.join(d, f); if (fs.statSync(p).isFile()) m.set(f.split(path.sep).join('/'), fs.readFileSync(p)); } return m; };
const packs = [], dirs = [];
for (const a of args) {
  const p = fs.statSync(a).isDirectory() ? await readPack(folder(a), path.basename(a)) : await readPack(new Blob([fs.readFileSync(a)]), path.basename(a));
  console.log(`${p.name}: ${p.files.size} files`);
  for (const i of checkPack(p, version)) console.log(`  ${i.level}: ${i.text}`);
  packs.push(p);
  if (fs.statSync(a).isDirectory()) dirs.push(a);
}
// the game's data/ (worldgen and tags) as jar.js would hand it over
const base = new Map(), vd = toolsPath('vanilla/data');
for (const ns of fs.readdirSync(vd)) for (const sub of ['worldgen', 'tags', 'dimension']) {
  const d = path.join(vd, ns, sub); if (!fs.existsSync(d)) continue;
  for (const f of fs.readdirSync(d, { recursive: true })) { const p = path.join(d, f); if (f.endsWith('.json') && fs.statSync(p).isFile()) base.set(`data/${ns}/${sub}/${f.split(path.sep).join('/')}`, fs.readFileSync(p)); }
}
const merged = mergePacks(base, packs, version);
if (dirs.length !== args.length) { console.log('(zips: compared with the loader only when every pack is a folder)'); process.exit(0); }
process.env.DATA_OVERLAY = dirs.join(';');
const { fileLoader } = await import('./loader.mjs');
const L = fileLoader(), dec = new TextDecoder();
let same = 0, differ = 0;
const touched = new Set(packs.flatMap(p => [...p.files.keys()].filter(n => /^data\/[^/]+\/(worldgen|tags|dimension)\/.+\.json$/.test(n))));
for (const n of touched) {
  const ours = JSON.parse(dec.decode(merged.get(n))), theirs = L.json(n.slice(5));
  const a = JSON.stringify(n.includes('/tags/') ? ours.values : ours), b = JSON.stringify(n.includes('/tags/') ? theirs.values : theirs);
  if (a === b) same++; else { differ++; if (differ <= 5) console.log('DIFFER', n); }
}
console.log(`datapack.js vs test loader: ${same} files agree, ${differ} differ (of ${touched.size} the packs touch); merged ${merged.size} files`);
process.exit(differ ? 1 : 0);
