// node tools/vtest/triangulate-test.mjs — the /spawn/ tool's eye of ender triangulation (src/lib/triangulate.ts) on synthetic
// throws: eyes thrown from random spots towards known strongholds, their headings rounded as F3 shows them (0.1°) and with
// aiming error added. Checks the estimate lands near the target, that the stated uncertainty is honest (about 95% of targets
// inside r95), and the F3+C parser.
import {triangulate, parseThrows, yawTo, nearestTo} from '../../src/lib/triangulate.ts';
let seed = 12345;
const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296);
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
let fails = 0;
const check = (ok, msg) => { if (!ok) { fails++; console.log('FAIL', msg); } };

// 1. exact headings: the meeting point is the target to well under a block
for (let k = 0; k < 200; k++) {
    const tx = (rnd() - 0.5) * 6000, tz = (rnd() - 0.5) * 6000;
    const throws = [0, 1, 2].map(() => { const x = tx + (rnd() - 0.5) * 3000, z = tz + (rnd() - 0.5) * 3000; return {x, z, yaw: yawTo(x, z, tx, tz)}; });
    const e = triangulate(throws);
    check(e && Math.hypot(e.x - tx, e.z - tz) < 0.01 && e.ahead, `exact ${k}: ${e?.x},${e?.z} vs ${tx},${tz}`);
}
// 2. noisy headings (sigma 0.3°, then rounded to 0.1° like F3+C's yaw): the target is inside r95 about 95% of the time
for (const sigma of [0.1, 0.3, 1]) {
    let inside = 0, n = 2000, errSum = 0;
    for (let k = 0; k < n; k++) {
        const tx = (rnd() - 0.5) * 4000, tz = (rnd() - 0.5) * 4000, a = rnd() * 2 * Math.PI;
        // two throws ~ 200-800 blocks apart, ~ 500-1500 blocks from the target (a typical first and second throw)
        const throws = [0, 1].map(i => { const r = 500 + rnd() * 1000, b = a + (i ? 0.2 + rnd() * 0.6 : 0); const x = tx + r * Math.cos(b), z = tz + r * Math.sin(b);
            return {x, z, yaw: Math.round((yawTo(x, z, tx, tz) + gauss() * sigma) * 10) / 10}; });
        const e = triangulate(throws, Math.max(sigma, 0.03));
        if (!e) continue;
        const d = Math.hypot(e.x - tx, e.z - tz); errSum += d;
        if (d <= e.r95) inside++;
    }
    const frac = inside / n;
    console.log(`sigma ${sigma}°: target inside r95 ${(frac * 100).toFixed(1)}% of ${n}; mean error ${(errSum / n).toFixed(1)} blocks`);
    check(frac > 0.9 && frac < 0.995, `coverage at sigma ${sigma}: ${frac}`);
}
// 3. parallel throws: no answer; a throw pointing away is flagged
check(triangulate([{x: 0, z: 0, yaw: 0}, {x: 100, z: 0, yaw: 0}]) === null, 'parallel lines give null');
const away = triangulate([{x: 0, z: 0, yaw: 0}, {x: 100, z: 0, yaw: -45}]);
check(away && !away.ahead, 'lines meeting behind a throw are flagged');
// 4. parser: F3+C and plain numbers
const p = parseThrows(`/execute in minecraft:overworld run tp @s 123.45 64.00 -456.78 -45.30 -32.10
  hello
-200, 300, 12.5
10 64 20 -170`);
check(p.length === 3 && p[0].x === 123.45 && p[0].z === -456.78 && p[0].yaw === -45.3 && p[1].yaw === 12.5 && p[2].z === 20 && p[2].yaw === -170, 'parser ' + JSON.stringify(p));
// 5. headings: yaw 0 = south (+z), 90 = west (−x), −90 = east (+x)
check(Math.abs(yawTo(0, 0, 0, 10)) < 1e-9 && Math.abs(yawTo(0, 0, -10, 0) - 90) < 1e-9 && Math.abs(yawTo(0, 0, 10, 0) + 90) < 1e-9, 'yaw convention');
check(nearestTo([{x: 0, z: 0}, {x: 100, z: 0}], 70, 0)?.p.x === 100, 'nearest');
console.log(fails ? `${fails} failure(s)` : 'all passed');
process.exitCode = fails ? 1 : 0;
