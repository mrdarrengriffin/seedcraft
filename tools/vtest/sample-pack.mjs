// node sample-pack.mjs <dir> — writes Seedcraft's sample data pack (demo/sample-pack.js) as a folder, ready for a server's
// world/datapacks/ (refgen-features.mjs EXTRA_PACK=<dir>) and for the port's tests (loader.mjs DATA_OVERLAY=<dir>).
import fs from 'node:fs'; import path from 'node:path';
import { samplePackFiles } from '../../demo/sample-pack.js';

const dir = process.argv[2];
if (!dir) { console.log('usage: node sample-pack.mjs <dir>'); process.exit(2); }
for (const [n, b] of samplePackFiles()) { const f = path.join(dir, n); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, b); }
console.log(`sample pack written to ${dir}`);
