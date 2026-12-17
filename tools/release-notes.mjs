// tools/release-notes.mjs — a release's notes for GitHub, from src/data/releases.ts (Node 24: it imports the .ts directly), laid
// out like the What's new page: the summary and a one-line list of what's in it; then each new thing with a picture (from
// seedcraft.app, so publish after the deploy; clicking it opens the feature), what it does, how to use it (a tip box) and a link
// to try it; the smaller ones as one list; then the fixes, and the technical list folded away.
//   node tools/release-notes.mjs [version]      prints Markdown (the latest release when no version is given)
//   gh release create v2026.12.09 --target main --title "…" --notes "$(node tools/release-notes.mjs v2026.12.09)"
import {RELEASES} from '../src/data/releases.ts';
import {TOOLS, SITE} from '../src/data/tools.ts';

const want = process.argv[2], r = want ? RELEASES.find(x => x.version === want) : RELEASES[0];
if (!r) { console.error(`no release ${want} in src/data/releases.ts`); process.exit(1); }
const tool = slug => TOOLS.find(t => t.slug === slug);
const url = (u, slug) => SITE + (u ?? (slug ? `/${slug}/` : '/'));
const refs = n => n?.length ? n.map(x => `#${x}`).join(', ') : '';
const attr = s => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const featured = r.highlights.filter(h => h.image), rest = r.highlights.filter(h => !h.image);

const out = [`> ${r.summary}`, '', '**In this release**', '',
    ...r.highlights.map(h => `- ${h.title}`), ...(r.fixes.length ? [`- ${r.fixes.length} fix${r.fixes.length === 1 ? '' : 'es'}`] : []), ''];
for (const h of featured) {
    const t = tool(h.tool), go = t && url(h.tryUrl, t.slug);
    const img = `<img src="${SITE}${h.image.src}" alt="${attr(h.image.alt)}" width="720">`;
    out.push(`### ${h.title}`, '', go ? `<a href="${attr(go)}">${img}</a>` : img, '', h.text);
    if (h.steps?.length) out.push('', '> [!TIP]', '> **How to use it**', '>', ...h.steps.map((s, i) => `> ${i + 1}. ${s}`));
    const links = [go && `[Try it in the ${t.name}](${go})`, h.refs?.length && refs(h.refs)].filter(Boolean);
    if (links.length) out.push('', links.join(' · '));
    out.push('');
}
if (rest.length) out.push('### Also new', '', ...rest.map(h => {
    const t = tool(h.tool), links = [t && `[Try it](${url(h.tryUrl, t.slug)})`, h.refs?.length && refs(h.refs)].filter(Boolean);
    return `- **${h.title}**${t ? ` (${t.name})` : ''}: ${h.text}${links.length ? ' ' + links.join(' · ') : ''}`;
}), '');
if (r.fixes.length) out.push('### Also fixed', '', ...r.fixes.map(f => `- ${f.text}`), '');
out.push('<details><summary>All changes (technical)</summary>', '', ...r.technical.map(c => `- ${c.text}${c.refs?.length ? ` (${refs(c.refs)})` : ''}`), '', '</details>', '',
    `This release on the What's new page, with every release before it: ${SITE}/whats-new/#${r.version}`);
console.log(out.join('\n'));
