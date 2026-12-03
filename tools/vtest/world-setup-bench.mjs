// node world-setup-bench.mjs [seed] — how long a worker's ExactWorld takes to set up (cold, in a fresh process), by stage
import fs from 'node:fs'; import path from 'node:path';
import { toolsPath } from './tools-dir.mjs';
const t0 = performance.now();
const { packWorldgen, ExactWorld } = await import('../../demo/exact.js');
const t1 = performance.now();
const root = toolsPath('vanilla'), files = new Map();
(function walk(d) { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { const p = d + '/' + e.name; if (e.isDirectory()) walk(p); else files.set(p, new Uint8Array(fs.readFileSync(path.join(root, p)))); } })('data');
const pack = packWorldgen(files);
const t2 = performance.now();
const w = new ExactWorld(process.argv[2] ?? '20261130', pack, { keys: [], renderProps: {} }, { features: true, structures: true, persist: false });
const t3 = performance.now();
const w2 = new ExactWorld(process.argv[2] ?? '20261130', pack, { keys: [], renderProps: {} }, { features: true, structures: true, persist: false });
const t4 = performance.now();
console.log(`import ${(t1 - t0).toFixed(0)} ms · pack ${(t2 - t1).toFixed(0)} ms · ExactWorld ${(t3 - t2).toFixed(0)} ms · again ${(t4 - t3).toFixed(0)} ms`);
