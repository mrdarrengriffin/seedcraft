// Biome temperature (Biome.getHeightAdjustedTemperature / coldEnoughToSnow) with the legacy SimplexNoise instances it uses.
import { Legacy } from '../random.js';

const GRAD = [[1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0], [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1], [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1]];
const SQRT_3 = Math.sqrt(3.0), F2 = 0.5 * (SQRT_3 - 1.0), G2 = (3.0 - SQRT_3) / 6.0;

export class SimplexNoise {
  constructor(random, discardOffset = true) {
    const s = discardOffset ? 0.0 : 256.0;
    this.ox = random.nextDouble() * s; this.oy = random.nextDouble() * s; this.oz = random.nextDouble() * s;
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 0; i < 256; i++) { const o = random.nextIntBound(256 - i); const t = p[i]; p[i] = p[o + i]; p[o + i] = t; }
    this.p = p;
  }
  perm(x) { return this.p[x & 255]; }
  corner(i, x, y, base) { let t = base - x * x - y * y; if (t < 0) return 0; t *= t; return t * t * (GRAD[i][0] * x + GRAD[i][1] * y); }
  get2(xin0, yin0) {   // SimplexNoise.get(double, double) → float
    const xin = xin0 + this.ox, yin = yin0 + this.oy;
    const s = (xin + yin) * F2, i = Math.floor(xin + s), j = Math.floor(yin + s);
    const t = (i + j) * G2, x0 = xin - (i - t), y0 = yin - (j - t);
    const [i1, j1] = x0 > y0 ? [1, 0] : [0, 1];
    const x1 = x0 - i1 + G2, y1 = y0 - j1 + G2, x2 = x0 - 1.0 + 2.0 * G2, y2 = y0 - 1.0 + 2.0 * G2;
    const ii = i & 255, jj = j & 255;
    const g0 = this.perm(ii + this.perm(jj)) % 12, g1 = this.perm(ii + i1 + this.perm(jj + j1)) % 12, g2 = this.perm(ii + 1 + this.perm(jj + 1)) % 12;
    return Math.fround(70.0 * (this.corner(g0, x0, y0, 0.5) + this.corner(g1, x1, y1, 0.5) + this.corner(g2, x2, y2, 0.5)));
  }
}

let TEMPERATURE_NOISE, FROZEN, BIOME_INFO;
function init() {
  if (TEMPERATURE_NOISE) return;
  TEMPERATURE_NOISE = new SimplexNoise(Legacy.fromSeed(1234n));
  const r = Legacy.fromSeed(3456n);
  // NoiseStack of 3 simplex layers (frequency, amplitude): float accumulation
  const layers = [[new SimplexNoise(r), 1.0, Math.fround(0.14285715)], [new SimplexNoise(r), 0.5, Math.fround(0.2857143)], [new SimplexNoise(r), 0.25, Math.fround(0.5714286)]];
  FROZEN = { get2: (x, z) => { let v = 0; for (const [n, f, a] of layers) v = Math.fround(v + Math.fround(a * n.get2(x * f, z * f))); return v; } };
  BIOME_INFO = new SimplexNoise(Legacy.fromSeed(2345n));
}

const f32 = Math.fround;
export function heightAdjustedTemperature(loader, biomeId, [x, y, z], seaLevel) {
  init();
  const [ns, p] = biomeId.split(':');
  const b = loader.json(`${ns}/worldgen/biome/${p}.json`);
  let t = f32(b.temperature);
  if (b.temperature_modifier === 'frozen') {
    const large = FROZEN.get2(x * 0.05, z * 0.05) * 7.0;   // NOTE: NoiseStack.get semantics approximated (layer-sum in float)
    const edge = BIOME_INFO.get2(x * 0.2, z * 0.2);
    if (large + edge < 0.3 && BIOME_INFO.get2(x * 0.09, z * 0.09) < 0.8) t = f32(0.2);
  }
  const snow = seaLevel + 17;
  if (y > snow) {
    const v = f32(TEMPERATURE_NOISE.get2(f32(x / 8), f32(z / 8)) * 8);
    return f32(t - f32(f32(f32(f32(v + y) - snow) * f32(0.05)) / 40));
  }
  return t;
}
export const coldEnoughToSnow = (loader, biomeId, pos, seaLevel) => !(heightAdjustedTemperature(loader, biomeId, pos, seaLevel) >= f32(0.15));
