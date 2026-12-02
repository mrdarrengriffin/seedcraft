// node feature-types-test.mjs — version.js SUPPORTED_FEATURE_TYPES (the page's data check) lists exactly the feature types
// features/index.js places, and every configured feature in the game data (TOOLS_DIR) has one of them.
import fs from 'node:fs'; import path from 'node:path';
import { FEATURE_TYPES } from '../../demo/vanilla/features/index.js';
import { SUPPORTED_FEATURE_TYPES, NON_WORLDGEN_FEATURE_TYPES } from '../../demo/vanilla/version.js';
import { toolsPath } from './tools-dir.mjs';
const a = [...FEATURE_TYPES].sort().join(','), b = [...SUPPORTED_FEATURE_TYPES].sort().join(',');
const dir = toolsPath('vanilla/data/minecraft/worldgen/feature');
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
const unknown = new Set(walk(dir).map(f => JSON.parse(fs.readFileSync(f, 'utf8')).type.replace('minecraft:', '')).filter(t => !SUPPORTED_FEATURE_TYPES.has(t) && !NON_WORLDGEN_FEATURE_TYPES.has(t)));
console.log(`feature types: ${a === b ? 'lists agree' : 'LISTS DIFFER'} (${FEATURE_TYPES.length}); data types unknown: ${unknown.size ? [...unknown].join(' ') : 'none'}`);
process.exitCode = a === b && !unknown.size ? 0 : 1;
