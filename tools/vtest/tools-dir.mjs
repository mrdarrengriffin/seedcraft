// Where the local (gitignored) game files live, so the same tests run against any game version.
//   TOOLS_DIR=<dir>  a tools folder laid out like tools/: vanilla/data (the client jar's data/), inner/server-inner.jar,
//                    datagen/gen/reports, server-*.jar, server-<seed>-<name>/ reference worlds, vtest/ref/ probe dumps.
//                    Default: this checkout's tools/. tools/mc-26.4/ holds 26.4 (see NOTES.md "Game versions").
//   SERVER_JAR=<file> the server jar refgen*.mjs run (default: the only server-*.jar in TOOLS_DIR, server-26.3.jar if several).
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath, pathToFileURL } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
export const TOOLS = process.env.TOOLS_DIR ? path.resolve(process.env.TOOLS_DIR) : path.resolve(here, '..');
/** file URL of a path inside TOOLS (a trailing '/' is kept, for directory URLs). */
export const toolsUrl = rel => { const u = pathToFileURL(path.join(TOOLS, rel)); return rel.endsWith('/') && !u.href.endsWith('/') ? new URL(u.href + '/') : u; };
export const toolsPath = rel => path.join(TOOLS, rel);
/** probe dumps (rng/noise/df/chunks/starts…): TOOLS/vtest/ref */
export const refUrl = rel => toolsUrl('vtest/ref/' + rel);
export const regionPath = (world, dim = 'overworld') => path.join(TOOLS, world, 'world/dimensions/minecraft', dim, 'region');
export function serverJar() {
  if (process.env.SERVER_JAR) return path.resolve(process.env.SERVER_JAR);
  const jars = fs.readdirSync(TOOLS).filter(n => /^server-.+\.jar$/.test(n));
  return path.join(TOOLS, jars.includes('server-26.3.jar') ? 'server-26.3.jar' : jars.sort().at(-1));
}
export function jdkJava() {
  // TOOLS, this checkout's tools/, or TOOLS' parent (TOOLS_DIR=tools/mc-26.4 uses tools/'s JDK)
  for (const d of [TOOLS, path.resolve(here, '..'), path.dirname(TOOLS)]) { const j = fs.existsSync(d) && fs.readdirSync(d).find(n => n.startsWith('jdk-25')); if (j) return path.join(d, j, 'bin/java.exe'); }
  throw new Error('no jdk-25* in ' + TOOLS);
}
/** Data pack format (major) of the server jar's version, for the stripping data packs refgen writes. */
export function packFormat() {
  if (process.env.PACK_FORMAT) return +process.env.PACK_FORMAT;
  // the jar's version.json data_major: 26.3 = 121, 26.4-pre-2 = 128, 26.4 (release) = 129
  const v = /^server-(26\.\d+)(-.+)?\.jar$/.exec(path.basename(serverJar()));
  return v?.[1] === '26.4' ? (v[2] ? 128 : 129) : 121;
}
