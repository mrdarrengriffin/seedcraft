// Shared helpers for the Nether / End tests: where reference worlds live and how to open a dimension's region folder.
//   TOOLS_DIR=<dir>  reference worlds (server-<seed>-<name>/) live there instead of tools/ (e.g. another checkout's tools/)
import path from 'node:path';
const here = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')), '..');
export const toolsDir = () => process.env.TOOLS_DIR ? path.resolve(process.env.TOOLS_DIR) : here;
export const DIM_KEY = { overworld: 'overworld', nether: 'the_nether', the_nether: 'the_nether', end: 'the_end', the_end: 'the_end' };
export const DIM_SHORT = { overworld: 'overworld', the_nether: 'nether', nether: 'nether', the_end: 'end', end: 'end' };
export const regionDir = (seed, world, dim) => path.join(toolsDir(), `server-${seed}-${world}`, 'world/dimensions/minecraft', DIM_KEY[dim], 'region');
export function parseRects(args, def) {
  return (args.length ? args : def).map(r => r.split(',').map(Number));
}
