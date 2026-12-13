import { SPRITE_CAP, starReachBound } from './pointScale.ts';
import { dot, type Vec3 } from '../astro/vec.ts';

// The atlas is sampled bilinearly in scene.wgsl. Each workgroup owns 8 × 8
// texels. A further 32 groups gather the exact 64 × 32 samples of adapt.wgsl.
export const SKY_SIZE = [512, 256] as const;
export const TILE_COUNT = 64 * 32;
const METER_GROUPS = 32;
const tileCaps = Array.from({ length: TILE_COUNT }, (_, id) => {
  const az = (id % 64 + 0.5) * Math.PI / 32;
  const s = 1 - (Math.floor(id / 64) + 0.5) / 16;
  const el = Math.sign(s) * s * s * Math.PI / 2;
  const dir: Vec3 = [Math.sin(az) * Math.cos(el), Math.cos(az) * Math.cos(el), Math.sin(el)];
  // Include the full filter footprint plus numerical margin. Move first
  // along the central parallel, then along the meridian to the furthest row.
  const ds = 5 / 128;
  const radius = Math.cos(el) * 5 * Math.PI / 256 + Math.PI * ds * (Math.abs(s) + ds / 2);
  return { dir, radius };
});

export interface Camera {
  forward: Vec3; right: Vec3; up: Vec3;
  width: number; height: number; pixelAngle: number; k: number; margin: number;
}

/** Upper bound on the sprite extent in points.wgsl: a star's reach (pointScale.ts starReachBound) or a planet's
 * disc. Use the outermost possible centre for the projection stretch, before tightening the margin.
 * For 1 ≤ k ≤ 2 both dθ/dρ and sin(θ)/ρ are at least 1/(1+ρ²). */
export function spriteMargin(width: number, height: number, pixelAngle: number, seeing: number, radius: number) {
  const disc = radius / pixelAngle;
  const outer = SPRITE_CAP + disc;
  const rho = pixelAngle * Math.hypot(width / 2 + outer, height / 2 + outer);
  return Math.ceil(Math.min(outer, Math.max(starReachBound(pixelAngle, seeing), disc * (1 + rho * rho) + 1))) + 1;
}

/** Conservative intersection of the camera with the spherical atlas. Includes
 * the same sprite margin as points.wgsl (the background under a star matters).
 * Uses no longitude intervals, including at north and either pole. */
export function visibleTiles(v: Camera, out: Uint32Array) {
  const x = (v.width / 2 + v.margin) * v.pixelAngle;
  const y = (v.height / 2 + v.margin) * v.pixelAngle;
  const corner = v.k * Math.atan(Math.hypot(x, y) / v.k);
  const cos = Math.cos(corner), sin = Math.sin(corner);
  // For 1 <= k <= 2, sin(theta) / rho <= (1 + cos(theta)) / 2.
  // Thus each edge is bounded by a plane even for views wider than 180°.
  const a = x / 2, b = y / 2;
  const dx = Math.hypot(1, a), dy = Math.hypot(1, b);
  let n = 0;
  for (let id = 0; id < TILE_COUNT; id++) {
    const { dir, radius } = tileCaps[id]!;
    const c = dot(dir, v.forward);
    // cos(corner + radius) >= cos(corner) - radius*sin(corner) - radius²/2.
    if (c < cos - radius * (sin + radius / 2)) continue;
    if (Math.abs(dot(dir, v.right)) > a * (1 + c) + dx * radius) continue;
    if (Math.abs(dot(dir, v.up)) > b * (1 + c) + dy * radius) continue;
    out[n++] = id;
  }
  return n;
}

/** Tracks one instant. The camera can change while another instant is being built. */
export class SkyCoverage {
  readonly work = new Uint32Array(TILE_COUNT + METER_GROUPS);
  private readonly ready = new Uint8Array(TILE_COUNT);
  private meter = false;

  reset() {
    this.ready.fill(0);
    this.meter = false;
  }

  collect(tiles: Uint32Array, count: number, limit = TILE_COUNT) {
    let n = 0;
    for (let i = 0; i < count && n < limit; i++) {
      const id = tiles[i]!;
      if (this.ready[id]) continue;
      this.ready[id] = 1;
      this.work[n++] = id;
    }
    if (!this.meter) {
      for (let i = 0; i < METER_GROUPS; i++) this.work[n++] = TILE_COUNT + i;
      this.meter = true;
    }
    return n;
  }
}
