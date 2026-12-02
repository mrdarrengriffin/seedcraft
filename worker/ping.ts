// worker/ping.ts — the Java Edition server list ping over TCP (cloudflare:sockets): handshake (next state 1), status request,
// status response (JSON), then ping/pong for the latency. Packets are VarInt-length framed: [length][packet id][fields].
// The encoding functions are pure and unit-tested in test/ping.test.ts.

const enc = new TextEncoder(), dec = new TextDecoder();

/** A VarInt: 7 bits per byte, low bits first, high bit = more follows. Negative numbers take 5 bytes (two's complement). */
export function writeVarInt(n: number): number[] {
    const out: number[] = [];
    let v = n >>> 0;
    do { let b = v & 0x7f; v >>>= 7; if (v) b |= 0x80; out.push(b); } while (v);
    return out;
}

/** Read a VarInt at `off`: [value, next offset], or null when the bytes so far end mid-number. Throws past 5 bytes. */
export function readVarInt(buf: Uint8Array, off = 0): [number, number] | null {
    let v = 0;
    for (let i = 0; i < 5; i++) {
        if (off + i >= buf.length) return null;
        const b = buf[off + i];
        v |= (b & 0x7f) << (7 * i);
        if (!(b & 0x80)) return [v, off + i + 1];
    }
    throw new Error('VarInt too long');
}

/** A protocol String: VarInt byte length, then UTF-8. */
export const writeString = (s: string) => { const b = enc.encode(s); return [...writeVarInt(b.length), ...b]; };

/** A framed packet: VarInt length of (id + body), the VarInt id, the body. */
export function packet(id: number, body: number[] = []): Uint8Array {
    const inner = [...writeVarInt(id), ...body];
    return new Uint8Array([...writeVarInt(inner.length), ...inner]);
}

/** Handshake (id 0x00): protocol version, server address, port (unsigned short), next state (1 = status). */
export const handshake = (host: string, port: number, protocol = -1) =>
    packet(0x00, [...writeVarInt(protocol), ...writeString(host), (port >> 8) & 0xff, port & 0xff, ...writeVarInt(1)]);
export const statusRequest = () => packet(0x00);
/** Ping (id 0x01) with an 8-byte payload the server echoes back. */
export function pingPacket(payload: bigint): Uint8Array {
    const b: number[] = [];
    for (let i = 7; i >= 0; i--) b.push(Number((payload >> BigInt(i * 8)) & 0xffn));
    return packet(0x01, b);
}

/** Split complete packets off the front of `buf`: {packets: [{id, data}], rest}. */
export function takePackets(buf: Uint8Array): {packets: {id: number; data: Uint8Array}[]; rest: Uint8Array} {
    const packets: {id: number; data: Uint8Array}[] = [];
    let off = 0;
    for (;;) {
        const len = readVarInt(buf, off);
        if (!len) break;
        const [n, at] = len;
        if (n < 1 || n > 4 * 1024 * 1024) throw new Error('bad packet length');
        if (at + n > buf.length) break;
        const body = buf.subarray(at, at + n), id = readVarInt(body, 0);
        if (!id) throw new Error('bad packet');
        packets.push({id: id[0], data: body.subarray(id[1])});
        off = at + n;
    }
    return {packets, rest: buf.subarray(off)};
}

/** The status response's String field. */
export function readString(data: Uint8Array): string {
    const len = readVarInt(data, 0);
    if (!len || len[1] + len[0] > data.length) throw new Error('truncated string');
    return dec.decode(data.subarray(len[1], len[1] + len[0]));
}

export interface PingResult { status: Record<string, unknown>; latency: number | null }

/** Ping `ip`:`port`, telling the server it was reached as `host`. Rejects on timeout or a bad answer. */
export async function javaPing(ip: string, port: number, host: string, timeoutMs = 6000): Promise<PingResult> {
    const {connect} = await import('cloudflare:sockets');
    const socket = connect({hostname: ip, port}, {allowHalfOpen: false});
    let status: Record<string, unknown> | null = null, statusMs: number | null = null;
    // on timeout, a server that answered the status but never the ping still counts (latency from the status answer)
    const timer = new Promise<PingResult>((ok, no) => setTimeout(() => status ? ok({status, latency: statusMs}) : no(new Error('timed out')), timeoutMs));
    const work = (async (): Promise<PingResult> => {
        await socket.opened;
        const writer = socket.writable.getWriter(), reader = socket.readable.getReader();
        const t0 = Date.now();
        await writer.write(new Uint8Array([...handshake(host, port), ...statusRequest()]));
        let buf = new Uint8Array(0), latency: number | null = null, sentAt = 0;
        while (latency === null) {
            const {value, done} = await reader.read();
            if (done) break;
            const merged = new Uint8Array(buf.length + value.length); merged.set(buf); merged.set(value, buf.length);
            if (merged.length > 4 * 1024 * 1024) throw new Error('answer too large');
            const {packets, rest} = takePackets(merged);
            buf = new Uint8Array(rest);
            for (const p of packets) {
                if (!status && p.id === 0x00) {
                    status = JSON.parse(readString(p.data));
                    sentAt = Date.now(); statusMs = sentAt - t0;
                    await writer.write(pingPacket(BigInt(sentAt)));
                } else if (status && p.id === 0x01) latency = Date.now() - sentAt;
            }
        }
        if (!status) throw new Error('no status answer');
        return {status, latency: latency ?? statusMs};
    })();
    try { return await Promise.race([work, timer]); }
    finally { socket.close().catch(() => {}); }
}
