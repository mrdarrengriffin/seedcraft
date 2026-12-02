// The seed finder's Searcher in Node, over the extracted game data (TOOLS_DIR/vanilla/data, see tools/vtest/tools-dir.mjs).
import fs from 'node:fs'; import zlib from 'node:zlib';
import { Searcher } from '../../demo/seedfinder/search.js';
import { parseNBT } from '../../demo/nbt.js';
import { fileLoader } from '../vtest/loader.mjs';
import { toolsUrl } from '../vtest/tools-dir.mjs';
export function nodeSearcher(root = process.env.VANILLA_DATA ? new URL('file:///' + process.env.VANILLA_DATA.replace(/\\/g, '/').replace(/\/?$/, '/')) : toolsUrl('vanilla/data/')) {
  const loader = fileLoader(root);
  const templates = id => { const [ns, p] = id.includes(':') ? id.split(':') : ['minecraft', id]; const f = new URL(`${ns}/structure/${p}.nbt`, root); return fs.existsSync(f) ? parseNBT(zlib.gunzipSync(fs.readFileSync(f))) : null; };
  return new Searcher(loader, templates);
}
