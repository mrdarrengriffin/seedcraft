// node suite.mjs [quick] — run the whole worldgen exactness suite and print one summary line per test.
// Every test compares against the game (probe dumps / region files). `quick` skips the slow region-file sweeps.
import { execFileSync } from 'node:child_process';

const quick = process.argv[2] === 'quick';
const T = [
  ['rng', ['rng-test.mjs'], /rng: .*/],
  ['noise', ['noise-test.mjs'], /[a-zA-Z]+: \d+\/\d+ exact/g],
  ['density fns', ['df-test.mjs'], /density functions: .*/],
  ['feature types', ['feature-types-test.mjs'], /feature types: .*/],
  ['chunk fill 20261130', ['chunk-test.mjs', '20261130'], /density exact .*/],
  ['chunk fill 1', ['chunk-test.mjs', '1'], /density exact .*/],
  ['chunk fill -417…', ['chunk-test.mjs', '-4172144997902289642'], /density exact .*/],
  ['biome point path', ['biome-point-test.mjs'], /point path: .*/],
  ['biomes stored', ['biome-test.mjs'], /chunk path: [^;]*/],
  ['terrain vs stripped', ['terrain-diff.mjs'], /agreement [^(]*|fillChunk .*/g],
  ['blocks 256ch carvers', ['surface-diff.mjs'], /blocks: .*|generateChunkNoFeatures: .*/g],
  ['blocks areas carvers', ['surface-diff.mjs', '20261130', 'areas-no-features-structures', 'carvers', '@areas.txt'], /blocks: .*/],
  ['blocks seed -417…', ['surface-diff.mjs', '-4172144997902289642', 'no-features-structures', 'carvers', '-5,-5,3,3'], /blocks: .*/],
  ['blocks stripped surface', ['surface-diff.mjs', '20261130', 'stripped', 'surface'], /blocks: .*/],
  ['features 196ch', ['feature-diff.mjs'], /blocks: .*|feature blocks.*|time: [^(]*/g],
  ['features+structures', ['feature-diff.mjs', '20261130', 'full', '-4,-4,3,3', '--structures'], /blocks: .*|time: [^(]*/g],
  ['terrain heights', ['terrain-height-test.mjs'], /terrain heights.*/],
  ['my-seed vs server', ['my-seed-server-test.mjs'], /my-seed vs server: .*/],
].filter(t => !quick || !/^(terrain|blocks areas|blocks stripped)/.test(t[0]));

const failed = [];
for (const [name, args, re] of T) {
  const t0 = performance.now();
  let out, fail = false;
  try { out = execFileSync(process.execPath, args, { cwd: new URL('.', import.meta.url), maxBuffer: 1 << 28 }).toString(); }
  catch (e) { out = String(e.stdout ?? '') + String(e.stderr ?? ''); fail = true; }
  const m = re.global ? [...out.matchAll(re)].map(x => x[0]) : [out.match(re)?.[0] ?? '??'];
  console.log(`${fail ? 'FAIL' : 'ok  '} ${name.padEnd(24)} ${m.join(' | ')}  (${((performance.now() - t0) / 1000).toFixed(0)} s)`);
  if (fail) failed.push(name);
}
if (failed.length) { console.log(`
${failed.length} failed: ${failed.join(', ')}`); process.exitCode = 1; }
