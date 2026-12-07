// src/lib/noteblock-community.ts — the note block music maker's "Community songs": the .nbs files of flytegg/nbs-songs on
// GitHub, listed and fetched at run time through jsDelivr (CORS-enabled), pinned to one commit so the list can't change
// under a shared link (#nbs=<file name>). None of those songs, nor their list, is stored in this repository: they are made
// by players, mostly covers of other people's music, and only ever loaded from GitHub when a visitor picks one.
export const COMMUNITY_REPO = 'https://github.com/flytegg/nbs-songs';
export const COMMUNITY_COMMIT = '218e4f53002b6aa9a5a393c74057ede7d202688b';
const LIST = `https://data.jsdelivr.com/v1/packages/gh/flytegg/nbs-songs@${COMMUNITY_COMMIT}?structure=flat`;
const FILE = `https://cdn.jsdelivr.net/gh/flytegg/nbs-songs@${COMMUNITY_COMMIT}/`;

/** A file's display name: "Artist - Title.nbs" → "Artist – Title" (underscores, as in "A _ B", become "&"). */
export const communityTitle = (file: string) => {
    let t = file.replace(/^\//, '').replace(/\.nbs$/i, '').replace(/ _ /g, ' & ').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
    // all-lowercase names ("angels we have heard on high") get capitals
    if (t === t.toLowerCase()) t = t.replace(/(^|\s)(\p{L})/gu, (_, a, b) => a + b.toUpperCase());
    return t.replace(/ - /, ' – ');
};

/** A file's artist and title: "Artist - Title.nbs" (artist '' when the name has no " - "). */
export function communityParts(file: string): {artist: string; title: string} {
    const t = communityTitle(file), i = t.indexOf(' – ');
    return i < 0 ? {artist: '', title: t} : {artist: t.slice(0, i).trim(), title: t.slice(i + 3).trim()};
}

/** Only plain .nbs file names at the top of the repository (what a #nbs= link may name). */
export const isCommunityName = (file: string) => /^[^/\\]{1,120}\.nbs$/i.test(file) && !file.includes('..');

/** From jsDelivr's flat listing ({files: [{name: "/A.nbs"}, …]}): the .nbs file names, sorted. */
export function parseListing(json: unknown): string[] {
    const files = (json as {files?: {name?: unknown}[]})?.files ?? [];
    return files.map(f => typeof f.name === 'string' ? f.name.replace(/^\//, '') : '').filter(isCommunityName)
        .sort((a, b) => communityTitle(a).localeCompare(communityTitle(b), 'en', {sensitivity: 'base'}));
}

let list: Promise<string[]> | null = null;
export function communityList(): Promise<string[]> {
    return list ??= fetch(LIST).then(r => { if (!r.ok) throw new Error(`GitHub answered ${r.status}`); return r.json(); }).then(parseListing)
        .catch(e => { list = null; throw e; });
}

export async function communityFile(file: string): Promise<Uint8Array> {
    if (!isCommunityName(file)) throw new Error('that isn\'t a song from the collection');
    const r = await fetch(FILE + encodeURIComponent(file));
    if (!r.ok) throw new Error(r.status === 404 ? 'it isn\'t in the collection' : `GitHub answered ${r.status}`);
    return new Uint8Array(await r.arrayBuffer());
}
