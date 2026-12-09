// tools/release-notes.mjs — a release's notes for GitHub, from src/data/releases.ts (Node 24: it imports the .ts directly), laid
// out like the What's new page: the summary, then each new thing with its picture (from seedcraft.app, so publish after the
// deploy), what it does, how to use it and a link to try it; then the fixes, and the technical list folded away.
//   node tools/release-notes.mjs [version]      prints Markdown (the latest release when no version is given)
//   gh release create v2026.12.09 --target main --title "…" --notes "$(node tools/release-notes.mjs v2026.12.09)"
import {RELEASES} from '../src/data/releases.ts';
import {TOOLS, SITE} from '../src/data/tools.ts';

const want = process.argv[2], r = want ? RELEASES.find(x => x.version === want) : RELEASES[0];
if (!r) { console.error(`no release ${want} in src/data/releases.ts`); process.exit(1); }
const tool = slug => TOOLS.find(t => t.slug === slug);
const url = (u, slug) => SITE + (u ?? (slug ? `/${slug}/` : '/'));
const refs = n => n?.length ? n.map(x => `#${x}`).join(', ') : '';
const out = [`> ${r.summary}`, ''];
for (const h of r.highlights) {
    const t = tool(h.tool);
    out.push(`### ${h.title}`);
    if (h.image) out.push('', `<img src="${SITE}${h.image.src}" alt="${h.image.alt.replace(/"/g, '&quot;')}" width="720">`);
    out.push('', h.text);
    if (h.steps?.length) out.push('', '**How to use it**', '', ...h.steps.map((s, i) => `${i + 1}. ${s}`));
    const links = [t && `[Try it in the ${t.name}](${url(h.tryUrl, t.slug)})`, h.refs?.length && refs(h.refs)].filter(Boolean);
    if (links.length) out.push('', links.join(' · '));
    out.push('');
}
if (r.fixes.length) out.push('### Also fixed', '', ...r.fixes.map(f => `- ${f.text}`), '');
out.push('<details><summary>All changes (technical)</summary>', '', ...r.technical.map(c => `- ${c.text}${c.refs?.length ? ` (${refs(c.refs)})` : ''}`), '', '</details>', '',
    `Every release, with pictures: ${SITE}/whats-new/`);
console.log(out.join('\n'));
