// node beard-test.mjs [seed] — JS beardifier vs the game's Beardifier (probe/runs.sh beard <seed> cx cz out …, files in ref/beard/<cx>_<cz>.bin)
import fs from 'node:fs'; import zlib from 'node:zlib';
import { createGenerator } from '../../demo/vanilla/terrain.js';
import { createBiomeSource } from '../../demo/vanilla/biomes.js';
import { createStructureGenerator } from '../../demo/vanilla/structures/index.js';
import { makeVolume } from '../../demo/vanilla/density.js';
import { parseNBT } from '../../demo/nbt.js';
import { fileLoader } from './loader.mjs';

const seed = process.argv[2] ?? '20261130';
const loader = fileLoader();
const templates = id => { const [ns, p] = id.split(':'); return parseNBT(zlib.gunzipSync(fs.readFileSync(new URL(`../vanilla/data/${ns}/structure/${p}.nbt`, import.meta.url)))); };
const generator = createGenerator(BigInt(seed), loader);
const sg = createStructureGenerator({ seed, loader, generator, biomeSource: createBiomeSource(generator), templates });
let total = 0, exact = 0, nonzero = 0, maxErr = 0;
for (const f of fs.readdirSync(new URL('ref/beard/', import.meta.url))) {
  const [cx, cz] = f.replace('.bin', '').split('_').map(Number);
  const buf = fs.readFileSync(new URL('ref/beard/' + f, import.meta.url));
  const ref = new Float32Array(buf.buffer, buf.byteOffset, buf.length / 4);
  const vol = makeVolume(16, 384, 16, cx * 16, -64, cz * 16);
  const out = new Float32Array(vol.size);
  const b = sg.beardifier(cx, cz);
  if (b) b.sampleVolume(null, out, vol);
  let ok = 0, nz = 0;
  for (let i = 0; i < vol.size; i++) { if (ref[i] !== 0) nz++; if (Object.is(out[i], ref[i]) || out[i] === ref[i]) ok++; else maxErr = Math.max(maxErr, Math.abs(out[i] - ref[i])); }
  console.log(`chunk ${cx},${cz}: ${ok}/${vol.size} exact (${nz} nonzero), rigids ${b?.rigids.length ?? 0} junctions ${b?.junctions.length ?? 0}`);
  total += vol.size; exact += ok; nonzero += nz;
}
console.log(`beardifier: ${exact}/${total} values bit-exact (${nonzero} nonzero in the game), max |err| ${maxErr}`);
