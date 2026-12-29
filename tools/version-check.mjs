// Is a new game version generated exactly? Used by .github/workflows/new-version.yml every day, and by hand.
//
//   node tools/version-check.mjs --list                 releases from 26.3 on that src/data/versions.ts doesn't list yet (JSON)
//   node tools/version-check.mjs <version> [root]       sets the version up (tools/version-facts.mjs), makes its reference worlds
//                                                       with the official server, compares them, and prints a report
//       --apply             on a pass, add the version to src/data/versions.ts
//       --servers=N         servers at once (default 2; each takes about 2 GB and most of 2 cores)
//       --jobs=N            comparisons at once (default: CPUs - 1, at most 8)
//       --report=<file>     write the report (Markdown) there too
//
// Exit code: 0 every check passed; 1 the world doesn't match (the generator needs work); 2 the check itself couldn't run.
// Everything of Mojang's stays in <root>/mc-<version>/ (default ~/seedcraft-mc-data), outside the repo: never commit, upload
// or cache it. Worlds that finished are kept, so a run that stopped carries on. Java: JAVA=<java>, else a jdk-25* in tools/.
//
// A check passes only if it compared at least `min` things: an empty comparison is a failure, not 100%.
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os';
import {spawn} from 'node:child_process'; import {fileURLToPath} from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), VERSIONS = path.join(repo, 'src/data/versions.ts');
const argv = process.argv.slice(2), opt = Object.fromEntries(argv.filter(a => a.startsWith('--')).map(a => { const [k, v = 'true'] = a.slice(2).split('='); return [k, v]; }));
const [version, rootArg] = argv.filter(a => !a.startsWith('--'));
const listed = () => [.../EXACT_VERSIONS = \[([^\]]*)\]/.exec(fs.readFileSync(VERSIONS, 'utf8'))[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
const die = msg => { console.error(msg); process.exit(2); };
process.on('unhandledRejection', e => die(e?.stack ?? String(e)));

if (opt.list) {
    const r = await fetch('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json'); if (!r.ok) die('version manifest: HTTP ' + r.status);
    const all = (await r.json()).versions, since = all.find(v => v.id === '26.3')?.releaseTime, have = new Set(listed());
    if (!since) die('26.3 is not in the manifest');
    console.log(JSON.stringify(all.filter(v => v.type === 'release' && v.releaseTime >= since && !have.has(v.id)).map(v => v.id)));
    process.exit(0);
}
if (!version || !/^[\w.-]+$/.test(version)) die('usage: node tools/version-check.mjs --list | <version> [root] [--apply] [--servers=N] [--jobs=N] [--report=file]');

const root = path.resolve(rootArg || process.env.SEEDCRAFT_VERSIONS || path.join(os.homedir(), 'seedcraft-mc-data')), dir = path.join(root, 'mc-' + version), logs = path.join(dir, 'logs');
fs.mkdirSync(logs, {recursive: true});
const localJdk = fs.readdirSync(path.join(repo, 'tools')).find(n => n.startsWith('jdk-25'));
const java = process.env.JAVA || (localJdk ? path.join(repo, 'tools', localJdk, 'bin', process.platform === 'win32' ? 'java.exe' : 'java') : 'java');
const env = {...process.env, TOOLS_DIR: dir, JAVA: java, VERSION: version};
const servers = Math.max(1, +(opt.servers ?? 2)), jobs = Math.max(1, +(opt.jobs ?? Math.min(8, os.availableParallelism() - 1)));

/** Runs a script; resolves to {code, out}. Its output is kept in logs/<name>.txt. */
const run = (name, args, extra = {}, minutes = 20) => new Promise(res => {
    let out = '', late = false; const p = spawn(process.execPath, args, {cwd: repo, env: {...env, ...extra}});
    const timer = setTimeout(() => { late = true; p.kill(); }, minutes * 60000);
    p.stdout.on('data', d => out += d); p.stderr.on('data', d => out += d);
    p.on('close', code => { clearTimeout(timer); if (late) out += `\nstopped after ${minutes} minutes`; fs.writeFileSync(path.join(logs, name + '.txt'), out); res({code: late ? 1 : code, out}); });
});
const pool = async (n, tasks) => { const q = [...tasks]; await Promise.all(Array.from({length: Math.min(n, q.length)}, async () => { while (q.length) await q.shift()(); })); };

// ---- 1. the version's own files
console.log(`${version}: setting up`);
{ const r = await run('setup', ['tools/version-facts.mjs', version, root]); if (r.code) die('set-up failed:\n' + r.out.slice(-1500)); }

// ---- 2. reference worlds, made by the official server
const SEED = '20261130', V = 'tools/vtest/', LOOT_AREAS = path.join(repo, 'tools/loot/areas-20261130.json');
const AREAS = [...fs.readFileSync(path.join(repo, V, 'areas.txt'), 'utf8').trim().split(/\s+/), '-137,135,-132,140'];   // NOTES.md "Determinism"
const STRUCT = ['-28,-12,-17,6', '8,0,27,8'];   // villages, trial chambers, mineshafts, a camp, a ruined portal, treasure
const DIMS = ['the_nether:-8,-8,7,7', 'the_end:-7,-7,7,7', 'the_end:62,-8,77,7'], full = /not yet full: 0\b/;
const feat = (name, strip, rects) => ({name, args: [V + 'refgen-features.mjs', SEED, name, strip, ...rects], ok: o => full.test(o)});
const WORLDS = [
    feat('det1', 'none', AREAS), feat('det2', 'none', AREAS), feat('det3', 'none', AREAS), feat('struct', 'none', STRUCT),
    feat('no-features-structures', 'features,structures', ['-8,-8,7,7']),
    {name: 'dims-nfs', args: [V + 'refgen-dims.mjs', SEED, 'dims-nfs', 'features,structures', ...DIMS], ok: o => full.test(o)},
    {name: 'dims-feat', args: [V + 'refgen-dims.mjs', SEED, 'dims-feat', 'structures', ...DIMS], ok: o => full.test(o)},
    {name: 'loot', args: ['tools/loot/ref.mjs', SEED, LOOT_AREAS], ok: () => { const f = path.join(dir, `server-loot-${SEED}`, 'loot-ref.json'); return fs.existsSync(f) && JSON.parse(fs.readFileSync(f, 'utf8')).length > 0; }},
];
let port = 25640;
await pool(servers, WORLDS.map(w => async () => {
    const done = path.join(logs, `world-${w.name}.done`); if (fs.existsSync(done)) return;
    const t0 = Date.now(), r = await run('world-' + w.name, w.args, {SERVER_PORT: String(port++)}, 30);
    if (r.code || !w.ok(r.out)) die(`the ${w.name} world wasn't made:\n${r.out.slice(-1500)}`);
    fs.writeFileSync(done, ''); console.log(`world ${w.name} made (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
}));

// ---- 3. compare. `ratio`: a regex for "<matching>/<all>" in the output; `at`: the least share that passes; `min`: the least to compare
const BLOCKS = /^blocks: (\d+)\/(\d+)/gm, BIOMES = /^biomes: (\d+)\/(\d+)/gm;
const CHECKS = [
    // baselines: 26.3 and 26.4 (tools/vtest/NOTES.md). Below 100% only where the server's own runs differ (fluids, decoration order)
    {name: 'Overworld terrain, caves and surface', args: [V + 'surface-diff.mjs'], tests: [{re: BLOCKS, at: 0.99999, min: 2e7}, {what: 'biomes', re: BIOMES, at: 1, min: 3e5}]},
    {name: 'Overworld, everything (three server runs)', args: [V + 'parallel-diff.mjs', SEED, 'det1', '--also=det2,det3', '--structures', `--jobs=${jobs}`, ...AREAS], alone: true,
        tests: [{what: 'blocks every run agrees on', re: /^fixed blocks: (\d+)\/(\d+)/gm, at: 0.9995, min: 2.5e7}], bad: /FAILED/},
    {name: 'Structure starts', args: [V + 'starts-diff.mjs', SEED, 'struct', ...STRUCT], tests: [{re: /server (\d+), port (\d+), both (\d+)/g, starts: true, at: 1, min: 10}]},
    {name: 'Nether terrain', args: [V + 'dim-diff.mjs', 'nether', SEED, 'dims-nfs', 'carvers', '-8,-8,7,7'], tests: [{re: BLOCKS, at: 1, min: 1e7}, {what: 'biomes', re: BIOMES, at: 1, min: 2e5}]},
    {name: 'End terrain', args: [V + 'dim-diff.mjs', 'end', SEED, 'dims-nfs', 'carvers', '-7,-7,7,7', '62,-8,77,7'], tests: [{re: BLOCKS, at: 1, min: 1e7}, {what: 'biomes', re: BIOMES, at: 1, min: 2e5}]},
    {name: 'Nether features', args: [V + 'dim-feature-diff.mjs', 'nether', SEED, 'dims-feat', '-7,-7,6,6'], tests: [{re: BLOCKS, at: 0.997, min: 1e7}]},   // crimson and warped forests depend on decoration order
    {name: 'End features', args: [V + 'dim-feature-diff.mjs', 'end', SEED, 'dims-feat', '-6,-6,6,6', '63,-7,76,6'], tests: [{re: BLOCKS, at: 1, min: 2e7}]},
    {name: 'Chest contents', args: ['tools/loot/verify.mjs', SEED], tests: [{what: 'chests that don\'t depend on decoration order', re: /order-independent ones (\d+)\/(\d+)/g, at: 1, min: 250}]},
    {name: 'Feature types known', args: [V + 'feature-types-test.mjs'], need: /lists agree .*unknown: none/},
];
const rows = [];
const judge = (c, r) => {
    const row = (what, ok, result) => rows.push({name: c.name + (what ? `: ${what}` : ''), ok, result});
    if (r.code || c.bad?.test(r.out)) return row('', false, 'the comparison failed: ' + r.out.trim().split('\n').at(-1).slice(0, 200));
    if (c.need) return row('', c.need.test(r.out), r.out.trim().split('\n').at(-1).slice(0, 200));
    for (const t of c.tests) {
        const m = [...r.out.matchAll(t.re)].at(-1); let a = +(m?.[1] ?? 0), b = +(m?.[2] ?? 0);
        if (t.starts) { const both = +(m?.[3] ?? 0); b = Math.max(a, b); a = both; }   // a start only one side has counts against us
        const share = b ? a / b : 0, few = b < t.min;
        row(t.what, !few && share >= t.at, few ? `only ${b.toLocaleString('en-GB')} compared (at least ${t.min.toLocaleString('en-GB')} expected)`
            : `${a.toLocaleString('en-GB')} of ${b.toLocaleString('en-GB')} (${(100 * share).toFixed(5)}%, needs ${+(100 * t.at).toFixed(3)}%)`);
    }
};
const slug = c => 'check-' + c.name.toLowerCase().replace(/[^a-z]+/g, '-'), go = c => async () => judge(c, await run(slug(c), c.args));
await pool(jobs, CHECKS.filter(c => !c.alone).map(go));
for (const c of CHECKS.filter(c => c.alone)) await go(c)();   // uses every job itself
rows.sort((x, y) => CHECKS.findIndex(c => x.name.startsWith(c.name)) - CHECKS.findIndex(c => y.name.startsWith(c.name)));

const pass = rows.every(r => r.ok);
const report = [`**${version}: ${pass ? 'every check passed' : `${rows.filter(r => !r.ok).length} of ${rows.length} checks failed`}**, against worlds made by the official ${version} server (seed ${SEED}).`, '',
    '| Check | Result | |', '|---|---|---|', ...rows.map(r => `| ${r.name} | ${r.result.replace(/\|/g, '\\|')} | ${r.ok ? 'pass' : '**FAIL**'} |`)].join('\n') + '\n';
console.log('\n' + report); if (opt.report) fs.writeFileSync(opt.report, report);

if (pass && opt.apply && !listed().includes(version)) {
    // after the default (first), newest first
    const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 4; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0); return false; };
    const next = listed().slice(1).find(v => newer(version, v)), src = fs.readFileSync(VERSIONS, 'utf8');
    fs.writeFileSync(VERSIONS, src.replace(/EXACT_VERSIONS = \[[^\]]*\]/, list => list.replace(`, '${next}'`, `, '${version}', '${next}'`)));
    if (!listed().includes(version)) die('src/data/versions.ts could not be updated');
    console.log('added to src/data/versions.ts');
}
process.exitCode = pass ? 0 : 1;
