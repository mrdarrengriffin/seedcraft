// worker/mojang.ts — player lookups: name or UUID → profile (UUID, name, skin, model, cape), from Mojang, falling back to
// PlayerDB, then Crafthead, when Mojang refuses or rate-limits Cloudflare's shared addresses (429/403: its session server
// answers this Worker 403 every time). decodeTextures is unit-tested in test/.

export interface Player {
    id: string;          // dashed UUID
    rawId: string;       // undashed
    name: string;
    skin: {url: string; model: 'classic' | 'slim'} | null;   // null: the player uses a default skin
    cape: {url: string} | null;
    source: 'mojang' | 'playerdb' | 'crafthead';
}

export class HttpError extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status; } }

export const NAME = /^[A-Za-z0-9_]{1,16}$/;
export const UUID = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;
export const undash = (u: string) => u.replace(/-/g, '').toLowerCase();
export const dash = (u: string) => { const s = undash(u); return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`; };
/** Mojang sends texture links as http://textures.minecraft.net/…; the page needs https (and CORS, which it sends). */
const https = (u: string) => u.replace(/^http:\/\//, 'https://');

/** Base64 → UTF-8 text (atob gives Latin-1 bytes). */
function b64text(b64: string): string {
    const bin = atob(b64.replace(/-/g, '+').replace(/_/g, '/'));
    return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
}

/** The "textures" profile property (base64 JSON) → skin URL and model, cape URL. */
export function decodeTextures(value: string): {skin: Player['skin']; cape: Player['cape']} {
    const j = JSON.parse(b64text(value)) as {textures?: {SKIN?: {url?: string; metadata?: {model?: string}}; CAPE?: {url?: string}}};
    const t = j.textures ?? {};
    return {
        skin: t.SKIN?.url ? {url: https(t.SKIN.url), model: t.SKIN.metadata?.model === 'slim' ? 'slim' : 'classic'} : null,
        cape: t.CAPE?.url ? {url: https(t.CAPE.url)} : null,
    };
}

const UA = {'user-agent': 'Seedcraft (+https://seedcraft.app)', accept: 'application/json'};
const get = (url: string) => fetch(url, {headers: UA, signal: AbortSignal.timeout(5000)});
const limited = (s: number) => s === 429 || s === 403;

/** Name → {id, name} from Mojang (two endpoints). Null if no such player. Throws HttpError(429) when rate-limited. */
export async function mojangUuid(name: string): Promise<{id: string; name: string} | null> {
    let r = await get(`https://api.minecraftservices.com/minecraft/profile/lookup/name/${encodeURIComponent(name)}`).catch(() => null);
    if (!r || limited(r.status) || r.status >= 500) r = await get(`https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(name)}`);
    if (r.status === 404 || r.status === 204) return null;
    if (limited(r.status)) throw new HttpError(429, 'Mojang is rate-limiting lookups');
    if (!r.ok) throw new HttpError(502, `Mojang answered ${r.status}`);
    const j = await r.json() as {id?: string; name?: string};
    return j.id && j.name ? {id: undash(j.id), name: j.name} : null;
}

/** UUID → its session profile (name and textures). Null if no such player. */
export async function mojangProfile(uuid: string): Promise<Player | null> {
    const r = await get(`https://sessionserver.mojang.com/session/minecraft/profile/${undash(uuid)}?unsigned=true`);
    if (r.status === 404 || r.status === 204) return null;
    if (limited(r.status)) throw new HttpError(429, 'Mojang is rate-limiting lookups');
    if (!r.ok) throw new HttpError(502, `Mojang answered ${r.status}`);
    const j = await r.json() as {id: string; name: string; properties?: {name: string; value: string}[]};
    return toPlayer(j.id, j.name, j.properties, 'mojang');
}

/** PlayerDB (playerdb.co): name or UUID → the same profile. */
export async function playerDb(q: string): Promise<Player | null> {
    const r = await get(`https://playerdb.co/api/player/minecraft/${encodeURIComponent(q)}`);
    const j = await r.json().catch(() => null) as {success?: boolean; code?: string; data?: {player?: {id: string; username: string; properties?: {name: string; value: string}[]}}} | null;
    if (j?.code === 'player.found' && j.data?.player) { const p = j.data.player; return toPlayer(p.id, p.username, p.properties, 'playerdb'); }
    if (r.status === 400 || r.status === 404 || j?.code?.includes('not_found') || j?.code === 'minecraft.invalid_username') return null;
    throw new HttpError(502, `PlayerDB answered ${r.status}`);
}

/** Crafthead (crafthead.net): name or UUID → Mojang's own profile (id, name, properties), passed through from its cache. */
export async function crafthead(q: string): Promise<Player | null> {
    const r = await get(`https://crafthead.net/profile/${encodeURIComponent(q)}`);
    if (r.status === 404) return null;
    if (!r.ok) throw new HttpError(502, `Crafthead answered ${r.status}`);
    const j = await r.json() as {id?: string; name?: string; properties?: {name: string; value: string}[]};
    return j.id && j.name ? toPlayer(j.id, j.name, j.properties, 'crafthead') : null;
}

function toPlayer(id: string, name: string, props: {name: string; value: string}[] | undefined, source: Player['source']): Player {
    const tex = props?.find(p => p.name === 'textures');
    const {skin, cape} = tex ? decodeTextures(tex.value) : {skin: null, cape: null};
    return {id: dash(id), rawId: undash(id), name, skin, cape, source};
}
