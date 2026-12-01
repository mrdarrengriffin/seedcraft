// node build.mjs — assemble perlin.wat and embed it (base64) in demo/vanilla/noise.js (PERLIN_WASM).
// Needs the `wabt` npm package (npm install wabt@1.0.36 in any folder on NODE_PATH, or here).
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const wabt = await require('wabt')();
const src = fs.readFileSync(new URL('perlin.wat', import.meta.url), 'utf8');
const m = wabt.parseWat('perlin.wat', src); m.validate();
const b64 = Buffer.from(m.toBinary({}).buffer).toString('base64');
const f = new URL('../../../demo/vanilla/noise.js', import.meta.url);
const js = fs.readFileSync(f, 'utf8').replace(/const PERLIN_WASM = '[^']*';/, `const PERLIN_WASM = '${b64}';`);
fs.writeFileSync(f, js);
console.log('perlin.wasm', b64.length * 3 / 4, 'bytes embedded');
