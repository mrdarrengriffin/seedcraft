// Shared helpers for the Nether / End tests: where reference worlds live and how to open a dimension's region folder.
//   TOOLS_DIR=<dir>  reference worlds (server-<seed>-<name>/) live there instead of tools/ (e.g. another checkout's tools/)
import fs from 'node:fs'; import path from 'node:path';
import { TOOLS } from './tools-dir.mjs';

export const toolsDir = () => TOOLS;
export const DIM_KEY = { overworld: 'overworld', nether: 'the_nether', the_nether: 'the_nether', end: 'the_end', the_end: 'the_end' };
export const DIM_SHORT = { overworld: 'overworld', the_nether: 'nether', nether: 'nether', the_end: 'end', end: 'end' };
const OLD_DIM = { the_nether: 'DIM-1', the_end: 'DIM1', overworld: '' };
export const regionDir = (seed, world, dim) => {
  const p = path.join(toolsDir(), `server-${seed}-${world}`, 'world/dimensions/minecraft', DIM_KEY[dim], 'region');
  return fs.existsSync(p) ? p : path.join(toolsDir(), `server-${seed}-${world}`, 'world', OLD_DIM[DIM_KEY[dim]], 'region');   // before 26.1
};
export function parseRects(args, def) {
  return (args.length ? args : def).map(r => r.split(',').map(Number));
}
