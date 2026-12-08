// node tree-probe-test.mjs [seeds] [densities] [feature…]
// Tree features one at a time on a synthetic world, the port against the game: probe/TreeProbe.java places each feature
// with the game's own classes (registries and tags from the vanilla data pack, a Proxy level over a map); this script builds
// the same world for the port and compares, per seed, whether the tree was placed, how many random numbers it drew
// (WorldgenRandom.getCount) and every block written (state and position). No neighbours, so no decoration order: any
// difference is the port's. Default: 200 seeds, densities 0 (flat grass), 40 and -12 (hashed obstacles: stone, short grass,
// persistent leaves, vines, logs, jungle leaves; negative = without stone and vines), the jungle's trees and a few others.
// Needs the probe classes (probe/build.sh; with TOOLS_DIR, in TOOLS_DIR/vtest/probe; PROBE_DIR=<dir> overrides) and a JDK 25.
import { execFileSync } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path';
import { createChunkGenerator } from '../../demo/vanilla/chunkgen.js';
import { createFeatureContext } from '../../demo/vanilla/features/index.js';
import { DecoRandom } from '../../demo/vanilla/features/rand.js';
import { STATES } from '../../demo/vanilla/surface.js';
import { fileLoader } from './loader.mjs';
import { TOOLS, jdkJava } from './tools-dir.mjs';

const args = process.argv.slice(2);
const seeds = +(args[0] ?? 200);
const densities = (args[1] ?? '0,40,-12').split(',').map(Number);
const features = args.length > 2 ? args.slice(2).map(f => f.includes(':') ? f : 'minecraft:' + f)
  : ['jungle_tree', 'mega_jungle_tree', 'jungle_bush', 'jungle_tree_no_vine', 'fancy_oak', 'birch_bees_0002'].map(f => 'minecraft:' + f);

// the game's side
const probeDir = process.env.PROBE_DIR ? path.resolve(process.env.PROBE_DIR) : process.env.TOOLS_DIR ? path.join(TOOLS, 'vtest/probe') : path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')), 'probe');
const cp = path.join(probeDir, 'classes') + path.delimiter + fs.readFileSync(path.join(probeDir, 'classpath.txt'), 'utf8').trim();
const javaOut = execFileSync(jdkJava(), ['-Xmx1200m', '-cp', cp, 'TreeProbe', String(seeds), densities.join(','), ...features],
  { cwd: probeDir, maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'ignore'] }).toString().replace(/\r/g, '').split('\n');
if (!javaOut[0].startsWith('==')) { console.log(javaOut.slice(0, 20).join('\n')); process.exit(1); }

// the port's side: the same world
const loader = fileLoader();
const cg = createChunkGenerator('1', loader);
const K = createFeatureContext(loader, cg.biomes, { seaLevel: 63, worldSeed: 1n });
const B = K.B;
class CountingRandom extends DecoRandom { next(bits) { this.count++; return super.next(bits); } }
const grass = B.state('minecraft:grass_block'), dirt = B.state('minecraft:dirt');
const obstacles = [B.state('minecraft:stone'), B.state('minecraft:short_grass'), B.with(B.state('minecraft:oak_leaves'), 'persistent', 'true'),
  B.state('minecraft:vine'), B.state('minecraft:oak_log'), B.state('minecraft:jungle_leaves')];
function obstacle(x, y, z, seed, density) {
  let h = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791) ^ Math.imul(seed, 0x9E3779B1 | 0);
  h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
  const o = (h >>> 0) % Math.abs(density);
  return density < 0 && (o === 0 || o === 3) ? 99 : o;
}
const portOut = [];
for (const id of features) {
  const f = K.compileFeature(id);
  for (const density of densities) {
    portOut.push(`== ${id} ${density}`);
    for (let seed = 1; seed <= seeds; seed++) {
      const written = new Map();
      const key = (x, y, z) => `${x} ${y} ${z}`;
      const get = (x, y, z) => {
        const s = written.get(key(x, y, z));
        if (s !== undefined) return s;
        if (y < 63) return dirt;
        if (y === 63) return grass;
        if (density !== 0 && y < 100 && (x !== 0 || z !== 0 || y > 70)) {
          const o = obstacle(x, y, z, seed, density);
          if (o < obstacles.length && (o !== 1 || y === 64)) return obstacles[o];
        }
        return 0;
      };
      const L = {
        cx: 0, cz: 0, minY: -64, maxY: 320, height: 384, B,
        getBlock: get,
        setBlock(x, y, z, s) { written.set(key(x, y, z), s); return true; },
        isOutsideBuildHeight: y => y < -64 || y >= 320,
        isInsideBuildHeight: y => y >= -64 && y < 320,
      };
      const r = new CountingRandom(); r.setSeed(BigInt(seed)); r.count = 0;
      const ok = f(L, r, 0, 64, 0);
      const lines = [...written].map(([k, s]) => `${k} ${STATES.names[s]}`).sort();
      portOut.push(`seed ${seed} ok ${ok} draws ${r.count} blocks ${lines.length}`, ...lines.map(l => '  ' + l));
    }
  }
}

// compare per tree
const split = lines => { const m = new Map(); let k = null, cur = null; for (const l of lines) { if (!l) continue; if (l.startsWith('==')) { k = l; continue; } if (l.startsWith('seed')) m.set(`${k} ${l.split(' ')[1]}`, cur = [l]); else cur.push(l); } return m; };
const J = split(javaOut), P = split(portOut);
let same = 0, placed = 0;
const bad = [];
for (const [k, jl] of J) {
  const pl = P.get(k) ?? [];
  if (jl.join('\n') === pl.join('\n')) same++; else bad.push(`${k}: game "${jl[0]}" port "${pl[0] ?? 'missing'}"`);
  if (jl[0].includes('ok true')) placed++;
}
for (const b of bad.slice(0, 10)) console.log(b);
console.log(`trees: ${same}/${J.size} identical (placed, random draws, blocks; ${placed} placed)`);
process.exitCode = same === J.size ? 0 : 1;
