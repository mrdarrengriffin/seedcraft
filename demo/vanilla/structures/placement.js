// Structure-set placement (26.3): random_spread (linear/triangular), frequency reducers, exclusion zones, concentric rings.
import { Legacy } from '../random.js';
import { largeFeatureRandom, largeFeatureWithSalt, i64 } from './util.js';

const f32 = Math.fround;

// AbstractSpreadingStructurePlacement.FrequencyReductionMethod
function shouldGenerate(method, seed, salt, x, z, p) {
  switch (method) {
    case 'legacy_type_1': {   // pillager outposts
      const r = Legacy.fromSeed(BigInt(x >> 4 ^ (z >> 4) << 4) ^ BigInt(seed));
      r.nextInt();
      return r.nextIntBound(Math.trunc(f32(1 / p))) === 0;
    }
    case 'legacy_type_2': return largeFeatureWithSalt(seed, x, z, 10387320).nextFloat() < p;
    case 'legacy_type_3': return largeFeatureRandom(seed, x, z).nextDouble() < p;
    default: return largeFeatureWithSalt(seed, salt, x, z).nextFloat() < p;   // (seed, salt, x, z) argument order is the game's
  }
}

export class StructurePlacement {
  constructor(json, sets) {
    this.type = json.type.replace('minecraft:', '');
    this.salt = json.salt ?? 0;
    this.frequency = f32(json.frequency ?? 1);
    this.method = json.frequency_reduction_method ?? 'default';
    this.locateOffset = json.locate_offset ?? [0, 0, 0];
    this.exclusion = json.exclusion_zone ? { set: json.exclusion_zone.other_set, chunkCount: json.exclusion_zone.chunk_count } : null;
    this.sets = sets;
    if (this.type === 'random_spread') {
      this.spacing = json.spacing; this.separation = json.separation; this.triangular = json.spread_type === 'triangular';
    } else if (this.type === 'concentric_rings') {
      this.distance = json.distance; this.spread = json.spread; this.count = json.count; this.preferredBiomes = json.preferred_biomes;
    }
  }
  // RandomSpreadStructurePlacement.getPotentialStructureChunk
  potentialChunk(seed, x, z) {
    const gx = Math.floor(x / this.spacing), gz = Math.floor(z / this.spacing);
    const r = largeFeatureWithSalt(seed, gx, gz, this.salt), lim = this.spacing - this.separation;
    const sx = this.triangular ? (r.nextIntBound(lim) + r.nextIntBound(lim)) / 2 | 0 : r.nextIntBound(lim);
    const sz = this.triangular ? (r.nextIntBound(lim) + r.nextIntBound(lim)) / 2 | 0 : r.nextIntBound(lim);
    return [gx * this.spacing + sx, gz * this.spacing + sz];
  }
  isPlacementChunk(state, x, z) {
    if (this.type === 'random_spread') { const [px, pz] = this.potentialChunk(state.seed, x, z); return px === x && pz === z; }
    if (this.type === 'concentric_rings') { for (const g of state.ringPositions(this)) if (Math.abs(g.ix - x) <= 8 && Math.abs(g.iz - z) <= 8) { const [rx, rz] = g.resolve(); if (rx === x && rz === z) return true; } return false; }
    return false;
  }
  isStructureChunk(state, x, z) {
    if (!this.isPlacementChunk(state, x, z)) return false;
    if (this.frequency < 1 && !shouldGenerate(this.method, state.seed, this.salt, x, z, this.frequency)) return false;
    if (this.exclusion) {
      const other = this.sets.get(this.exclusion.set).placement, n = this.exclusion.chunkCount;
      for (let tx = x - n; tx <= x + n; tx++) for (let tz = z - n; tz <= z + n; tz++) if (other.isStructureChunk(state, tx, tz)) return false;
    }
    return true;
  }
}

// ChunkGeneratorStructureState.generateRingPositions; biomes: {getNoiseBiome(qx,qy,qz)}, preferred: Set of biome ids.
// The main random sequence doesn't depend on the biome searches (each gets its own fork), so rings are returned unresolved:
// ring.resolve() runs the 112-block biome search on demand (the game runs all 128 up front).
export function generateRingPositions(seed, p, biomes, preferred) {
  const out = [];
  if (p.count === 0) return out;
  const random = Legacy.fromSeed(seed);
  let angle = random.nextDouble() * Math.PI * 2.0, pos = 0, circle = 0, spread = p.spread;
  for (let i = 0; i < p.count; i++) {
    const dist = 4 * p.distance + p.distance * circle * 6 + (random.nextDouble() - 0.5) * (p.distance * 2.5);
    const ix = Math.round(Math.cos(angle) * dist), iz = Math.round(Math.sin(angle) * dist);   // (int)Math.round(double)
    const search = random.fork();
    const ring = { ix, iz, pos: null, resolve() {
      if (!this.pos) {
        const found = findBiomeHorizontal((ix << 4) + 8, 0, (iz << 4) + 8, 112, 1, id => preferred.has(id), search, biomes);
        this.pos = found ? [found[0] >> 4, found[2] >> 4] : [ix, iz];
      }
      return this.pos;
    } };
    out.push(ring);
    angle += Math.PI * 2 / spread;
    if (++pos === spread) {
      circle++; pos = 0;
      spread += 2 * spread / (circle + 1) | 0;
      spread = Math.min(spread, p.count - i);
      angle += random.nextDouble() * Math.PI * 2.0;
    }
  }
  return out;
}

// BiomeSource.findBiomeHorizontal (findClosest = false)
export function findBiomeHorizontal(x, y, z, radius, skip, allowed, random, biomes) {
  // FixedBiomeSource (biomes.fixed: a superflat world's): anywhere in the square if its biome is allowed, else nothing
  if (biomes.fixed) {
    if (!allowed(biomes.fixed)) return null;
    const dx = random.nextIntBound(radius * 2 + 1), dz = random.nextIntBound(radius * 2 + 1);
    return [x - radius + dx, y, z - radius + dz];
  }
  const qcx = x >> 2, qcz = z >> 2, qr = radius >> 2, qy = y >> 2;
  let result = null, found = 0;
  for (let cur = qr; cur <= qr; cur += skip) {
    for (let dz = -cur; dz <= cur; dz += skip) for (let dx = -cur; dx <= cur; dx += skip) {
      const nx = qcx + dx, nz = qcz + dz;
      if (allowed(biomes.getNoiseBiome(nx, qy, nz))) {
        if (result === null || random.nextIntBound(found + 1) === 0) result = [nx << 2, y, nz << 2];
        found++;
      }
    }
  }
  return result;
}
export { i64 };
