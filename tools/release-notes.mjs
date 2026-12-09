// tools/release-notes.mjs — a release's notes for GitHub, from src/data/releases.ts (Node 24: it imports the .ts directly).
//   node tools/release-notes.mjs [version]      prints Markdown (the latest release when no version is given)
//   gh release create v2026.12.09 --target main --title "…" --notes "$(node tools/release-notes.mjs v2026.12.09)"
import {RELEASES} from '../src/data/releases.ts';
import {TOOLS, SITE, REPO} from '../src/data/tools.ts';

const want = process.argv[2], r = want ? RELEASES.find(x => x.version === want) : RELEASES[0];
if (!r) { console.error(`no release ${want} in src/data/releases.ts`); process.exit(1); }
const name = slug => TOOLS.find(t => t.slug === slug)?.name;
const line = c => `- ${c.tool && name(c.tool) ? `**${name(c.tool)}:** ` : ''}${c.text}${c.refs?.length ? ' (' + c.refs.map(n => `#${n}`).join(', ') + ')' : ''}`;
const added = r.changes.filter(c => !c.fix), fixes = r.changes.filter(c => c.fix);
console.log([
    ...(added.length ? ['## New', ...added.map(line), ''] : []),
    ...(fixes.length ? ['## Fixes', ...fixes.map(line), ''] : []),
    `Live at ${SITE}. Every release: ${SITE}/whats-new/ · All changes: ${REPO}/pulls?q=is%3Apr+is%3Amerged`,
].join('\n'));
