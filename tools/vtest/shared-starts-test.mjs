// node shared-starts-test.mjs [seed...] — jigsaw starts shared between workers (structures/index.js jigsawStartsIn /
// addSharedStarts) must be the starts a worker makes itself. One world makes the starts of an area and wires them; a second
// world takes them (through a structured clone, as postMessage does) instead of making its own. Checked against a third
// world that makes everything itself:
//   - every start: its NBT tag (pieces, boxes, junctions, pool elements) and its pieces' fields, identical
//   - decorated chunks around some of the starts (the beardifier's terrain and the placed pieces): blocks and heightmaps identical
// Needs TOOLS_DIR's vanilla/data (packed once into PACK_CACHE, default %TEMP%/sc-pack.bin). R (chunks, default 48): the area.
import fs from 'node:fs'; import path from 'node:path';
import { toolsPath } from './tools-dir.mjs';
import { packWorldgen, ExactWorld } from '../../demo/exact.js';

const seeds = process.argv.slice(2).length ? process.argv.slice(2) : ['20261130', '1', '-4172144997902289642'];
const R = Number(process.env.R ?? 48), DECO = Number(process.env.DECO ?? 3);
const PC = process.env.PACK_CACHE ?? path.join(process.env.TEMP ?? '/tmp', 'sc-pack.bin');
let pack;
if (fs.existsSync(PC)) { const j = JSON.parse(fs.readFileSync(PC + '.json', 'utf8')); pack = { names: j.names, offs: Uint32Array.from(j.offs), bytes: new Uint8Array(fs.readFileSync(PC)) }; }
else {
  const root = toolsPath('vanilla'), files = new Map();
  (function walk(d) { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { const p = d + '/' + e.name; if (e.isDirectory()) walk(p); else files.set(p, new Uint8Array(fs.readFileSync(path.join(root, p)))); } })('data');
  pack = packWorldgen(files);
  fs.writeFileSync(PC, pack.bytes); fs.writeFileSync(PC + '.json', JSON.stringify({ names: pack.names, offs: [...pack.offs] }));
}
pack.templates = 2;
console.warn = () => {};
const world = async seed => { const w = new ExactWorld(seed, pack, { keys: [], renderProps: {} }, { features: true, structures: true, persist: false }); await w.ready(); return w; };
const pieceFields = p => JSON.stringify({ ...p.tag(), proj: p.element.projection, loc: p.element.location ?? null, gld: p.groundLevelDelta, liquid: p.liquid, rot: p.rot, o: p.o, rotation: p.rotation, mirror: p.mirror });
let fails = 0;
for (const seed of seeds) {
  const maker = await world(seed), taker = await world(seed), ref = await world(seed);
  let t = performance.now();
  const list = maker.sg.jigsawStartsIn(-R, -R, 2 * R + 1);
  const makeMs = performance.now() - t;
  const starts = list.filter(e => e.start), wired = structuredClone(list);
  taker.sg.addSharedStarts(wired);
  // every start, as the taker now has it vs as the reference makes it
  let bad = 0;
  for (const e of list) {
    const a = ref.sg.startsInChunk(e.cx, e.cz).find(s => s.set === e.set) ?? null, b = taker.sg.startsInChunk(e.cx, e.cz).find(s => s.set === e.set) ?? null;
    const same = !a === !b && (!a || (JSON.stringify(ref.sg.startTag(a)) === JSON.stringify(taker.sg.startTag(b)) && a.pieces.length === b.pieces.length
      && a.pieces.every((p, i) => pieceFields(p) === pieceFields(b.pieces[i])) && JSON.stringify(a.bb) === JSON.stringify(b.bb) && JSON.stringify(a.def) === JSON.stringify(b.def)));
    if (!same) { bad++; if (bad <= 3) console.log('  start differs:', e.set, e.cx, e.cz); }
  }
  // decorated chunks around the first few starts: the taker's (shared starts) vs the reference's
  let chunks = 0, blockDiff = 0;
  for (const e of starts.slice(0, DECO)) {
    const c = e.start.bb, x0 = c[0] >> 4, z0 = c[2] >> 4, x1 = c[3] >> 4, z1 = c[5] >> 4;
    const mx = (x0 + x1) >> 1, mz = (z0 + z1) >> 1;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const a = ref.deco.decorateChunk(mx + dx, mz + dz), b = taker.deco.decorateChunk(mx + dx, mz + dz);
      chunks++;
      let d = 0; for (let i = 0; i < a.blocks.length; i++) if (a.blocks[i] !== b.blocks[i]) d++;
      for (const k of Object.keys(a.heightmaps)) if (String(a.heightmaps[k]) !== String(b.heightmaps[k])) d++;
      blockDiff += d;
    }
  }
  const ok = bad === 0 && blockDiff === 0 && starts.length > 0;
  if (!ok) fails++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} seed ${seed}: ${list.length} jigsaw structure chunks, ${starts.length} starts (${new Set(starts.map(e => e.start.structure)).size} kinds) made in ${makeMs.toFixed(0)} ms,`
    + ` ${bad} differ; ${chunks} decorated chunks, ${blockDiff} blocks/heightmaps differ`);
}
process.exit(fails ? 1 : 0);
