// worker/net.ts — addresses: parsing host[:port], refusing private/loopback/link-local targets, and DNS over HTTPS
// (A, AAAA, SRV) from the Worker. Pure functions are unit-tested in test/net.test.ts.

export interface Target { host: string; port: number | null }

/** "host", "host:port", "[v6]:port" or a bare IPv6 → {host, port}. Null if it isn't an address at all. */
export function parseTarget(raw: string): Target | null {
    let s = decodeURIComponent(raw).trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/\/.*$/, '');
    let port: number | null = null;
    const v6 = s.match(/^\[([0-9a-f:.]+)\](?::(\d+))?$/);
    if (v6) { s = v6[1]; if (v6[2]) port = Number(v6[2]); }
    else if ((s.match(/:/g) ?? []).length === 1) { const [h, p] = s.split(':'); if (!/^\d{1,5}$/.test(p)) return null; s = h; port = Number(p); }
    while (s.endsWith('.')) s = s.slice(0, -1);
    if (!s || s.length > 253) return null;
    if (parseIPv6(s)) return {host: s, port};
    if (!/^[a-z0-9_]([a-z0-9_-]{0,62})(\.[a-z0-9_]([a-z0-9_-]{0,62}))*$/.test(s)) return null;
    return {host: s, port};
}

/** Ports a lookup may reach: 1024–65535. */
export const portAllowed = (p: number) => Number.isInteger(p) && p >= 1024 && p <= 65535;

export function parseIPv4(s: string): number[] | null {
    const m = s.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (!m) return null;
    const b = m.slice(1).map(Number);
    return b.every(x => x <= 255) ? b : null;
}

/** IPv6 text → 8 sixteen-bit groups (accepts :: and a trailing dotted IPv4). */
export function parseIPv6(s: string): number[] | null {
    if (!s.includes(':') || !/^[0-9a-f:.]+$/i.test(s)) return null;
    const lastColon = s.lastIndexOf(':');
    if (s.slice(lastColon + 1).includes('.')) {   // a trailing dotted IPv4 is the last two groups
        const v4 = parseIPv4(s.slice(lastColon + 1)); if (!v4) return null;
        s = s.slice(0, lastColon + 1) + ((v4[0] << 8) | v4[1]).toString(16) + ':' + ((v4[2] << 8) | v4[3]).toString(16);
    }
    const halves = s.split('::');
    if (halves.length > 2) return null;
    const grp = (h: string) => h ? h.split(':').map(x => /^[0-9a-f]{1,4}$/i.test(x) ? parseInt(x, 16) : NaN) : [];
    const a = grp(halves[0]), b = halves.length === 2 ? grp(halves[1]) : [];
    if ([...a, ...b].some(Number.isNaN)) return null;
    if (halves.length === 1) return a.length === 8 ? a : null;
    if (a.length + b.length > 7) return null;
    return [...a, ...new Array(8 - a.length - b.length).fill(0), ...b];
}

const inV4 = (b: number[], net: number[], bits: number) => {
    const ip = ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0, n = ((net[0] << 24) | (net[1] << 16) | (net[2] << 8) | net[3]) >>> 0;
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    return (ip & mask) === (n & mask);
};
const V4_BLOCKED: [number[], number][] = [
    [[0, 0, 0, 0], 8], [[10, 0, 0, 0], 8], [[100, 64, 0, 0], 10], [[127, 0, 0, 0], 8], [[169, 254, 0, 0], 16], [[172, 16, 0, 0], 12],
    [[192, 0, 0, 0], 24], [[192, 0, 2, 0], 24], [[192, 88, 99, 0], 24], [[192, 168, 0, 0], 16], [[198, 18, 0, 0], 15], [[198, 51, 100, 0], 24],
    [[203, 0, 113, 0], 24], [[224, 0, 0, 0], 4], [[240, 0, 0, 0], 4],
];

/** True for an address no lookup may reach: private, loopback, link-local, carrier NAT, multicast, reserved, documentation. */
export function isBlockedIP(ip: string): boolean {
    const v4 = parseIPv4(ip);
    if (v4) return V4_BLOCKED.some(([n, bits]) => inV4(v4, n, bits));
    const g = parseIPv6(ip);
    if (!g) return true;   // not an address: refuse
    const embedded = (hi: number, lo: number) => isBlockedIP(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
    if (g.slice(0, 7).every(x => x === 0)) return true;                                   // :: and ::1
    if (g.slice(0, 5).every(x => x === 0) && g[5] === 0xffff) return embedded(g[6], g[7]); // ::ffff:a.b.c.d (mapped)
    if (g.slice(0, 6).every(x => x === 0)) return true;                                   // ::a.b.c.d (deprecated compatible)
    if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every(x => x === 0)) return embedded(g[6], g[7]);   // NAT64
    if (g[0] === 0x2002) return embedded(g[1], g[2]);                                      // 6to4
    if ((g[0] & 0xfe00) === 0xfc00) return true;   // fc00::/7 unique local
    if ((g[0] & 0xffc0) === 0xfe80) return true;   // fe80::/10 link-local
    if ((g[0] & 0xffc0) === 0xfec0) return true;   // fec0::/10 site-local (deprecated)
    if ((g[0] & 0xff00) === 0xff00) return true;   // multicast
    if (g[0] === 0x2001 && g[1] === 0x0db8) return true;   // documentation
    if (g[0] === 0x0100 && g.slice(1, 4).every(x => x === 0)) return true;   // discard-only
    return false;
}

/** Host names that are never public. */
export function isBlockedName(host: string): boolean {
    if (parseIPv4(host) || parseIPv6(host)) return isBlockedIP(host);
    if (!host.includes('.')) return true;
    return /(^|\.)(localhost|local|internal|intranet|lan|home|corp|private|home\.arpa|in-addr\.arpa|ip6\.arpa|test|invalid|example)$/.test(host);
}

// ---- DNS over HTTPS ----
const DOH = 'https://cloudflare-dns.com/dns-query';
interface DohAnswer { name: string; type: number; TTL: number; data: string }

async function doh(name: string, type: 'A' | 'AAAA' | 'SRV'): Promise<DohAnswer[]> {
    const r = await fetch(`${DOH}?name=${encodeURIComponent(name)}&type=${type}`, {headers: {accept: 'application/dns-json'}, signal: AbortSignal.timeout(3000)});
    if (!r.ok) throw new Error(`DNS lookup failed (${r.status})`);
    const j = await r.json() as {Status: number; Answer?: DohAnswer[]};
    return j.Status === 0 ? j.Answer ?? [] : [];
}

/** _minecraft._tcp.<host> → {host, port} of the best record (lowest priority, then highest weight), or null. */
export async function resolveSrv(host: string): Promise<{host: string; port: number} | null> {
    const ans = (await doh(`_minecraft._tcp.${host}`, 'SRV').catch(() => [])).filter(a => a.type === 33);
    const recs = ans.map(a => a.data.trim().split(/\s+/)).filter(p => p.length === 4)
        .map(([pr, w, port, t]) => ({pr: +pr, w: +w, port: +port, host: t.replace(/\.$/, '').toLowerCase()}))
        .filter(r => r.host && r.port > 0).sort((a, b) => a.pr - b.pr || b.w - a.w);
    return recs[0] ? {host: recs[0].host, port: recs[0].port} : null;
}

/** Every address `host` resolves to (A, then AAAA). An IP literal resolves to itself. */
export async function resolveAddresses(host: string): Promise<string[]> {
    if (parseIPv4(host) || parseIPv6(host)) return [host];
    const [a, aaaa] = await Promise.all([doh(host, 'A'), doh(host, 'AAAA').catch(() => [])]);
    return [...a.filter(x => x.type === 1), ...aaaa.filter(x => x.type === 28)].map(x => x.data);
}
