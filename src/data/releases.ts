// src/data/releases.ts — what's new in Seedcraft, newest first. The one source for the What's new page (/whats-new/), the
// "What's new" button in every top bar (with a "New" badge until the visitor has seen the latest release), the version in footers
// and the Explorer's About, the "New" / "Updated" tags on tool cards and Explorer panel sections, and the notes of each GitHub
// release (`node tools/release-notes.mjs <version>` prints them).
//
// Versions are dates (calendar versioning): v<year>.<month>.<day>, with .2, .3… for a second release on the same day. A release
// is a batch of changes visitors would notice, published when it's worth telling people about (not one per merge).
// Write it for players: what they can do now, how, and a picture; the technical list goes last, for the curious.
// To make one: add an entry at the top, with its pictures in public/whats-new/<version>/, merge it with the work it describes,
// then tag main and publish the GitHub release (CLAUDE.md, "Releases").

/** Something new: a heading, a picture, a few plain sentences and how to use it. */
export interface Highlight {
    title: string;
    /** One or two plain sentences, British English: what you can do now and why it's handy. */
    text: string;
    /** "How to use it": short steps, each one action. */
    steps?: string[];
    /** A screenshot (public/whats-new/<version>/…, about 1200 × 675, WebP) and what it shows. */
    image?: {src: string; alt: string};
    /** The tool it's in (a slug from src/data/tools.ts): its "Try it" button, and its card's tag while the release is new. */
    tool?: string;
    /** Where "Try it" goes (default: the tool's page), e.g. an Explorer link to a seed and place that shows it off. */
    tryUrl?: string;
    /** A brand-new tool: its card says "New" rather than "Updated". */
    newTool?: boolean;
    /** The Explorer panel section it's in ('structs', 'biomes'…: demo/ui.js section ids): tagged "New" there while new. */
    section?: string;
    /** Its pull request(s) and issue(s) on GitHub, for the curious: a small link beside the tool's name. */
    refs?: number[];
}
/** A fix, in a sentence a player would understand. */
export interface Fix { text: string; tool?: string }
/** One line of the technical list: a pull request or issue and what it did. */
export interface TechnicalChange { text: string; refs?: number[] }
export interface Release {
    version: string;
    date: string;
    title: string;
    /** One sentence for the top of the release (and the GitHub release). */
    summary: string;
    highlights: Highlight[];
    fixes: Fix[];
    technical: TechnicalChange[];
}

/** How long a release's tools and sections are tagged "New" / "Updated", in days. */
export const NEW_DAYS = 30;

export const RELEASES: Release[] = [
    {version: 'v2026.12.09', date: '2026-12-09', title: 'Your own world, and stepping through structures and biomes',
        summary: 'Open your own world in the Explorer and see it as you built it, and find things faster: step from one structure or biome to the next, with every marker where /locate would take you.',
        highlights: [
            {title: 'Step through structures one by one', tool: 'explorer', section: 'structs', refs: [17, 11],
                tryUrl: '/explorer/#seed=12345&x=0&z=0&dist=900',
                image: {src: '/whats-new/v2026.12.09/structures.webp', alt: 'The Explorer\'s Structures list with previous and next buttons beside Village, and a village ringed on the map'},
                text: 'Looking for a village with a blacksmith, or the trial chambers with the best layout? Go to the nearest one, then keep going: each step finds the next nearest you haven\'t seen yet, and you can go back to any you passed. Suggested by a player on GitHub.',
                steps: ['Open Structures in the Explorer\'s panel.', 'Press the pin next to a structure to go to the nearest one.', 'Press › for the next nearest, and ‹ to go back.']},
            {title: 'See your own world in the Explorer', tool: 'explorer', section: 'data', refs: [3],
                tryUrl: '/explorer/',
                image: {src: '/whats-new/v2026.12.09/your-world.webp', alt: "A server town in the Explorer's 3D view: houses on a hill, market stalls, a farm and paths from the save, with the seed's own land around them"},
                text: "Open your own save and the Explorer shows the world as you've built it: your builds, farms and paths in 3D and on the map, with the rest of the seed generated around them. It's all read in your browser; nothing is uploaded.",
                steps: ["Open Game data in the Explorer's panel.", "Under Open your world, choose your world's folder (or a .zip of it).", 'Press Go to beside your name to jump to where you are.']},
            {title: 'Step through biomes too', tool: 'explorer', section: 'biomes', refs: [19],
                tryUrl: '/explorer/#seed=12345&x=0&z=0&dist=2400',
                image: {src: '/whats-new/v2026.12.09/biomes.webp', alt: 'A cherry grove patch highlighted on the Explorer\'s map, with its marker in the middle'},
                text: 'Biomes work the same way. Each step lands in the middle of a different patch, never another corner of one you\'ve already seen, so you can compare every cherry grove or mushroom island nearby.',
                steps: ['Open Biomes and pick one, such as Cherry Grove.', 'Press › to go to the next patch, and ‹ to go back.']},
            {title: 'Markers where /locate takes you', tool: 'explorer', section: 'structs', refs: [21],
                text: 'Structure markers, "go there" and the /tp commands you copy now use exactly the spot the game\'s /locate reports. Copy the /tp, paste it in the game, and you arrive on the marker.'},
            {title: 'Easier to read the nearest list', tool: 'explorer', section: 'structs', refs: [17],
                image: {src: '/whats-new/v2026.12.09/nearest.webp', alt: 'The map dimmed behind ten numbered village pins'},
                text: 'With a structure\'s nearest list open, the map dims so the numbered pins stand out. Click a pin to go straight to it.',
                steps: ['Press a structure\'s name in Structures to open its nearest ten.', 'Click a numbered pin on the map.']},
            {title: 'Skins sit right', tool: 'skin',
                text: 'In the 3D skin viewer the arms now sit at shoulder height, and elytra hang down the back as they do in the game.'},
        ],
        fixes: [
            {text: 'The "Loading 3D" banner shows as soon as you head into 3D, even with a message on screen.', tool: 'explorer'},
            {text: 'Zooming in while 3D is still loading no longer slides the map sideways.', tool: 'explorer'},
            {text: 'Cherry, azalea and pale oak leaves keep their own colours instead of the biome\'s.', tool: 'explorer'},
            {text: 'Worlds saved by 26.x versions now show their own blocks too.', tool: 'explorer'},
        ],
        technical: [
            {text: 'Explorer: "Go to the nearest" steps through new structures, with previous and next; map pin and chevron icons; the map dims while a structure\'s results are open; numbered pins zoom to and select their result; outlines only when "Structure outlines" is ticked', refs: [11, 17]},
            {text: 'Explorer: step through biome patches (flood-filled on the /locate search grid) with previous and next; markers at the patch\'s middle', refs: [18, 19]},
            {text: 'Explorer: structure markers, jumps, coordinates and /tp at the /locate position', refs: [20, 21]},
            {text: 'Explorer: the Loading 3D banner shows from the click and alongside messages; zooming in while 3D loads no longer slides the map', refs: [17]},
            {text: 'Explorer: "Show my world\'s blocks" on by default; 26.x saves\' lower-case chunk status read', refs: [3]},
            {text: 'Explorer: cherry, azalea and pale oak leaves untinted'},
            {text: 'Skin viewer: arms at shoulder height; elytra placed and angled as in the game'},
            {text: 'Site: What\'s new page, dated releases, "What\'s new" button and New tags', refs: [22]},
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
        for (const h of r.highlights) {
            if (h.tool) {
                const had = tools.get(h.tool), tag = h.newTool || had?.tag === 'New' ? 'New' : 'Updated';
                tools.set(h.tool, {tag, until: had && had.until > until ? had.until : until});
            }
            if (h.section && !(sections.get(h.section)! > until)) sections.set(h.section, until);
        }
    }
    return {tools, sections};
}
