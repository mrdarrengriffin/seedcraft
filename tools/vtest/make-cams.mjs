// node make-cams.mjs > ../client/cams.json — camera positions (app fly convention) for the client/app comparison shots
import { createChunkGenerator } from '../../demo/vanilla/chunkgen.js';
import { fileLoader } from './loader.mjs';
const cg = createChunkGenerator('20261130', fileLoader());
const chunks = new Map();
const ch = (cx, cz) => { const k = cx + ',' + cz; let c = chunks.get(k); if (!c) chunks.set(k, c = cg.generateChunkNoFeatures(cx, cz)); return c; };
const height = (x, z) => ch(Math.floor(x / 16), Math.floor(z / 16)).heightmap[(z & 15) * 16 + (x & 15)];
const block = (x, y, z) => ch(Math.floor(x / 16), Math.floor(z / 16)).blockAt(x & 15, y, z & 15);
const look = (name, tx, tz, back = 36, up = 30, extra = {}) => {
  const h = Math.max(63, height(tx, tz)), d = back * Math.SQRT2;
  return { name, x: tx - back + 0.5, y: h + up, z: tz + back + 0.5, yaw: Math.PI / 4, pitch: -Math.atan2(up, d), ...extra };
};
const cams = [
  { name: 'user-location', x: -2490822 + 0.5, y: 140, z: 11496765 + 0.5, yaw: 0, pitch: -0.6 },
  look('village', 168, 28),
  look('shipwreck', 232, 632, 28, 22),
  look('desert-pyramid', -2822, -1238),
  look('mountain-jagged-peaks', 360, -280, 140, 60),
];
// cave: an open air pocket under the dripstone_caves locate result (0, 47, -32): the most air in a 9x5x9 box
let best = null;
for (let x = -24; x <= 24; x += 3) for (let z = -56; z <= -8; z += 3) for (let y = 10; y <= 50; y += 3) {
  if (!/air/.test(block(x, y, z))) continue;
  let n = 0; for (let dx = -4; dx <= 4; dx += 2) for (let dy = -2; dy <= 2; dy += 2) for (let dz = -4; dz <= 4; dz += 2) if (/air/.test(block(x + dx, y + dy, z + dz))) n++;
  if (!best || n > best.n) best = { x, y, z, n };
}
cams.push({ name: 'cave-dripstone', x: best.x + 0.5, y: best.y + 0.5, z: best.z + 0.5, yaw: Math.PI / 4, pitch: -0.15 });
for (const c of cams) c.hash = `seed=20261130&fov=70&fly=${c.x},${c.y.toFixed(2)},${c.z},${c.yaw.toFixed(4)},${c.pitch.toFixed(4)}`;
console.log(JSON.stringify(cams, null, 1));
