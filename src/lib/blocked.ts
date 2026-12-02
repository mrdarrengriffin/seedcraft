// src/lib/blocked.ts — Mojang's server blocklist check, as the game does it (no DOM; unit-tested in test/).
//
// sessionserver.mojang.com/blockedservers is a list of SHA-1 hashes (hex). The game lower-cases the address, drops trailing
// dots, and checks the hash of:
//   - the address itself;
//   - for a host name: "*.<host>", then "*.<host minus its first label>", and so on down to "*.<tld>";
//   - for an IPv4 address: "a.b.c.*", "a.b.*", "a.*".
// So one hash such as "*.example.net" blocks example.net's every subdomain.

const IPV4 = /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;

/** The strings the game hashes for `address` (host or IP, no port), in the order it checks them. */
export function blockCandidates(address: string): string[] {
    let s = address.trim().toLowerCase();
    while (s.endsWith('.')) s = s.slice(0, -1);
    if (!s) return [];
    const out = [s], parts = s.split('.'), ip = IPV4.test(s);
    if (!ip) out.push('*.' + s);
    while (parts.length > 1) {
        if (ip) { parts.pop(); out.push(parts.join('.') + '.*'); }
        else { parts.shift(); out.push('*.' + parts.join('.')); }
    }
    return out;
}

/** SHA-1 of `text` (the game hashes ISO-8859-1 bytes; every address character is ASCII) as lower-case hex. */
export async function sha1Hex(text: string): Promise<string> {
    const bytes = new Uint8Array([...text].map(c => c.charCodeAt(0) & 0xff));
    const d = new Uint8Array(await crypto.subtle.digest('SHA-1', bytes));
    return [...d].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** Each candidate with its hash and whether the list has it. */
export async function checkBlocked(address: string, hashes: Set<string>) {
    const rows = await Promise.all(blockCandidates(address).map(async c => { const h = await sha1Hex(c); return {pattern: c, hash: h, blocked: hashes.has(h)}; }));
    return {blocked: rows.some(r => r.blocked), rows};
}
