// src/lib/slime-seeds.worker.ts — the slime page's seed search: seeds from `start` upwards with at least `min` slime chunks in a
// size × size square of chunks at the origin (3: chunks −1..1; 4: chunks −2..1). Only a seed's low 48 bits decide its slime
// chunks, and each chunk's part of the sum is the same for every seed (demo/slime.js chunkTerm), so a seed costs a few
// additions and Java Random steps per chunk. Reports {found: [[seed, n]…]} and {rate, done, at} about every 250 ms.
type Slime = {chunkTerm(cx: number, cz: number): [number, number]; slimeHL(sHi: number, sLo: number, tHi: number, tLo: number): boolean};

self.onmessage = async ({data: {start, size, min}}: MessageEvent<{start: string; size: number; min: number}>) => {
    const S: Slime = await import(/* @vite-ignore */ '/demo/slime.js');
    const lo0 = size === 3 ? -1 : -2, terms: [number, number][] = [];
    for (let cz = lo0; cz < lo0 + size; cz++) for (let cx = lo0; cx < lo0 + size; cx++) terms.push(S.chunkTerm(cx, cz));
    const T = terms.length, T24 = 16777216;
    let seed = BigInt(start), done = 0, t0 = performance.now(), last = t0;
    const s48 = BigInt.asUintN(48, seed);
    let hi = Number(s48 >> 24n), lo = Number(s48 & 0xffffffn);
    for (;;) {
        const found: [string, number][] = [];
        const batchStart = seed;
        for (let k = 0; k < 20000; k++) {
            // count, giving up once `min` can't be reached
            let n = 0;
            for (let i = 0; i < T && n + (T - i) >= min; i++) if (S.slimeHL(hi, lo, terms[i][0], terms[i][1])) n++;
            if (n >= min) found.push([BigInt.asIntN(64, batchStart + BigInt(k)).toString(), n]);
            if (++lo === T24) { lo = 0; if (++hi === T24) hi = 0; }
        }
        seed += 20000n; done += 20000;
        const now = performance.now();
        if (found.length || now - last > 250) { postMessage({found, rate: done / ((now - t0) / 1000), done, at: BigInt.asIntN(64, seed).toString()}); last = now; }
        await new Promise(r => setTimeout(r, 0));
    }
};
