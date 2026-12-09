// src/data/releases.ts — what's new in Seedcraft, newest first. The one source for the What's new page (/whats-new/), the
// version in every footer, the "New" and "Updated" tags on the tool cards and in the Explorer's panels, and the notes of each
// GitHub release (`node tools/release-notes.mjs <version>` prints them).
//
// Versions are dates (calendar versioning): v<year>.<month>.<day>, with .2, .3… for a second release on the same day. A release
// is a batch of changes visitors would notice, published when it's worth telling people about (not one per merge).
// To make one: add an entry at the top, merge it with the work it describes, then tag main and publish the GitHub release
// (CLAUDE.md, "Releases").

export interface Change {
    /** One plain sentence for visitors, British English: what they can do now, not how it was built. */
    text: string;
    /** The tool it's in (a slug from src/data/tools.ts): linked on the page, and tagged on its card while the release is new. */
    tool?: string;
    /** A brand-new tool: its card says "New" rather than "Updated". */
    newTool?: boolean;
    /** The Explorer panel section it's in ('structs', 'biomes', 'view'…: demo/ui.js section ids): tagged there while new. */
    section?: string;
    /** A fix rather than something new: listed under "Fixes", and no tags. */
    fix?: boolean;
    /** The pull request(s) or issue(s) on GitHub. */
    refs?: number[];
}
export interface Release { version: string; date: string; title: string; changes: Change[] }

/** How long a release's changes are tagged "New" / "Updated", in days. */
export const NEW_DAYS = 30;

export const RELEASES: Release[] = [
    {version: 'v2026.12.09', date: '2026-12-09', title: 'Step through structures and biomes', changes: [
        {text: 'Step through structures one by one: the pin goes to the nearest, then › goes to the next nearest you haven\'t visited and ‹ goes back. Suggested by a visitor on GitHub.', tool: 'explorer', section: 'structs', refs: [11, 17]},
        {text: 'Biomes step the same way, patch by patch, and the marker sits in the middle of each patch.', tool: 'explorer', section: 'biomes', refs: [18, 19]},
        {text: 'Structure markers, "go to" and copied /tp commands now use exactly what /locate reports, so a /tp in the game lands on the marker.', tool: 'explorer', section: 'structs', refs: [20, 21]},
        {text: 'With a structure\'s nearest list open, the map dims so its numbered pins stand out, and clicking a pin goes to it.', tool: 'explorer', section: 'structs', refs: [17]},
        {text: 'Opening your own world shows the blocks you\'ve built straight away.', tool: 'explorer', refs: [3]},
        {text: 'Arms sit at shoulder height, and the elytra hangs as it does in the game.', tool: 'skin'},
        {text: 'The "Loading 3D" banner shows as soon as you head into 3D, even with a message on screen.', tool: 'explorer', fix: true, refs: [17]},
        {text: 'Zooming in while 3D is loading no longer slides the map sideways.', tool: 'explorer', fix: true, refs: [17]},
        {text: 'Cherry, azalea and pale oak leaves keep their own colours instead of the biome\'s.', tool: 'explorer', fix: true},
        {text: 'Worlds saved by 26.x versions now show their own blocks too.', tool: 'explorer', fix: true, refs: [3]},
    ]},
];

export const LATEST = RELEASES[0];

const DAY = 864e5;
/** The day after which a release stops being new (YYYY-MM-DD). */
export const newUntil = (r: Release) => new Date(Date.parse(r.date) + NEW_DAYS * DAY).toISOString().slice(0, 10);

/** Tags for the last NEW_DAYS of releases, as of `now` (the build; pages hide tags that expire later, see Site.astro):
 *  per tool {tag: 'New' | 'Updated', until}, and the Explorer's sections with their dates. */
export function newTags(now = Date.now()) {
    const tools = new Map<string, {tag: 'New' | 'Updated'; until: string}>(), sections = new Map<string, string>();
    for (const r of RELEASES) {
        const until = newUntil(r);
        if (Date.parse(until) < now) continue;
        for (const c of r.changes) {
            if (c.fix) continue;
            if (c.tool) {
                const had = tools.get(c.tool), tag = c.newTool || had?.tag === 'New' ? 'New' : 'Updated';
                tools.set(c.tool, {tag, until: had && had.until > until ? had.until : until});
            }
            if (c.section && !(sections.get(c.section)! > until)) sections.set(c.section, until);
        }
    }
    return {tools, sections};
}
