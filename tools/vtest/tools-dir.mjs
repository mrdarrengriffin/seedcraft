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
// 26.x saves every dimension under world/dimensions/minecraft/<dim>/; older versions keep the overworld in world/region and
// the others in world/DIM-1, world/DIM1
const OLD_DIMS = { overworld: "region", the_nether: "DIM-1/region", the_end: "DIM1/region" };
export const regionPath = (world, dim = "overworld") => {
  const p = path.join(TOOLS, world, "world/dimensions/minecraft", dim, "region");
  const old = path.join(TOOLS, world, "world", OLD_DIMS[dim] ?? "region");
  return !fs.existsSync(p) && fs.existsSync(old) ? old : p;
};
export function serverJar() {
  if (process.env.SERVER_JAR) return path.resolve(process.env.SERVER_JAR);
  const jars = fs.readdirSync(TOOLS).filter(n => /^server-.+\.jar$/.test(n));
  return path.join(TOOLS, jars.includes('server-26.3.jar') ? 'server-26.3.jar' : jars.sort().at(-1));
}
export function jdkJava() {
  if (process.env.JAVA) return process.env.JAVA;   // a java.exe of your choice (a TOOLS_DIR outside the checkout has no jdk-25*)
  // TOOLS, this checkout's tools/, or TOOLS' parent (TOOLS_DIR=tools/mc-26.4 uses tools/'s JDK)
  for (const d of [TOOLS, path.resolve(here, '..'), path.dirname(TOOLS)]) { const j = fs.existsSync(d) && fs.readdirSync(d).find(n => n.startsWith('jdk-25')); if (j) return path.join(d, j, 'bin/java.exe'); }
  throw new Error('no jdk-25* in ' + TOOLS);
}
/** pack.mcmeta's version fields for a data pack the server jar accepts: min_format / max_format from 1.21.9 (format 88);
 *  pack_format before that. */
export function packVersion() {
  const n = packFormat();
  return n < 88 ? { pack_format: n } : { min_format: n, max_format: n };
}
/** Data pack format (major) of the server jar's version, for the stripping data packs refgen writes. */
export function packFormat() {
  if (process.env.PACK_FORMAT) return +process.env.PACK_FORMAT;
  // a version set up by tools/version-facts.mjs: its facts.json holds the jar's data pack format
  const facts = path.join(TOOLS, 'facts.json');
  if (fs.existsSync(facts)) { const f = JSON.parse(fs.readFileSync(facts, 'utf8')); if (f.data_pack) return +f.data_pack; }
  // the jar's version.json data_major: 26.3 = 121, 26.4-pre-2 = 128, 26.4 (release) = 129
  const v = /^server-(26\.\d+)(-.+)?\.jar$/.exec(path.basename(serverJar()));
  return v?.[1] === '26.4' ? (v[2] ? 128 : 129) : 121;
}
