// worker/names.ts — a player's past names, from Crafty.gg's public API (api.crafty.gg/api/v2/players/<uuid>). Mojang removed
// its own name history in September 2022; Crafty keeps one from what it has seen, so changes before it started tracking an
// account can be missing. Names the player has hidden on Crafty are never passed on. With the CRAFTY_TOKEN secret (wrangler
// secret put CRAFTY_TOKEN, or .dev.vars locally) requests carry it; without it Crafty allows 150 a minute per address.
// parseCraftyNames is unit-tested in test/names.test.ts.
import {HttpError, dash, undash} from './mojang.ts';

export interface PastName { name: string; since: string | null }   // since: when the account took this name (null: its first)

/** Crafty's player answer → the visible names, newest first; null if it isn't the player asked for. */
export function parseCraftyNames(body: unknown, uuid: string): PastName[] | null {
    const d = (body as {data?: {uuid?: string; usernames?: {username?: string; changed_at?: string | null; hidden?: boolean}[]}} | null)?.data;
    if (!d || typeof d.uuid !== 'string' || undash(d.uuid) !== undash(uuid) || !Array.isArray(d.usernames)) return null;
    const names = d.usernames
        .filter(u => !u.hidden && typeof u.username === 'string' && /^[A-Za-z0-9_]{1,16}$/.test(u.username))
        .map(u => ({name: u.username!, since: typeof u.changed_at === 'string' && !Number.isNaN(Date.parse(u.changed_at)) ? new Date(u.changed_at).toISOString() : null}));
    // newest first; the first name (no date) last
    return names.sort((a, b) => (b.since ? Date.parse(b.since) : -Infinity) - (a.since ? Date.parse(a.since) : -Infinity));
}

/** The past names of a player (by UUID), or null when Crafty doesn't know them. Throws HttpError(502) if Crafty fails. */
export async function craftyNames(uuid: string, token?: string): Promise<PastName[] | null> {
    const headers: Record<string, string> = {'user-agent': 'Seedcraft (+https://seedcraft.app)', accept: 'application/json'};
    if (token) headers.authorization = `Bearer ${token}`;
    const r = await fetch(`https://api.crafty.gg/api/v2/players/${dash(uuid)}`, {headers, signal: AbortSignal.timeout(6000)});
    if (r.status === 404) return null;
    if (!r.ok) throw new HttpError(502, `Crafty answered ${r.status}`);
    return parseCraftyNames(await r.json(), uuid);
}
