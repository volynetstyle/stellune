import { dot, mul, transpose, type Mat3, type Vec3 } from '../astro/vec.ts';

// Spatial index only. The catalogue stays in its original order for names,
// proper motions and the random seed of each star's scintillation.
const SIDE = 16;
const cell = (v: number) => Math.max(0, Math.min(SIDE - 1, Math.floor((v + 1) * SIDE / 2)));
const centre = (i: number) => (2 * i + 1) / SIDE - 1;
const slack = 0.01;

interface Clip { right: Vec3; up: Vec3; x: number; y: number }
interface Cell { centre: Vec3; start: number; end: number }

export class StarCells {
  readonly indices: Uint32Array<ArrayBuffer>;
  readonly groups: Uint32Array<ArrayBuffer>;
  private readonly cells: Cell[] = [];
  private readonly radius: number;
  private last?: { look: Vec3; up: Vec3; cone: number; horizon: number; clip?: Clip };
  count = 0;

  constructor(records: Float32Array) {
    const buckets: number[][] = Array.from({ length: SIDE ** 3 }, () => []);
    let shift = 0;
    for (let o = 0; o < records.length; o += 9) {
      const id = cell(records[o]!) + SIDE * (cell(records[o + 1]!) + SIDE * cell(records[o + 2]!));
      buckets[id]!.push(o / 9);
      // L1 bounds the motion over 1900–2100, plus parallax at up to 2 AU.
      const motion = Math.abs(records[o + 3]!) + Math.abs(records[o + 4]!) + Math.abs(records[o + 5]!);
      shift = Math.max(shift, 101 * motion + 2 * Math.abs(records[o + 6]!));
    }
    // Normalization can at most double the shift. Include aberration,
    // light deflection, rounding and the rotation allowed between updates.
    this.radius = Math.sqrt(3) / SIDE + 2 * shift + 0.001 + slack;
    this.indices = new Uint32Array(records.length / 9);
    let start = 0, groups = 0;
    buckets.forEach((bucket, id) => {
      if (!bucket.length) return;
      const x = id % SIDE, y = Math.floor(id / SIDE) % SIDE, z = Math.floor(id / SIDE ** 2);
      this.indices.set(bucket, start);
      const end = start + bucket.length;
      this.cells.push({ centre: [centre(x), centre(y), centre(z)], start, end });
      groups += Math.ceil(bucket.length / 64);
      start = end;
    });
    this.groups = new Uint32Array(groups);
  }

  /** Rebuild the work list only when the tracking margin is exhausted.
   * Final per-star refraction, projection and horizon tests remain on the GPU. */
  select(rotation: Mat3, forward: Vec3, cone: number, horizon: number, screen?: Clip) {
    const inverse = transpose(rotation);
    const look = mul(inverse, forward), up = rotation[2];
    const clip = screen && { right: mul(inverse, screen.right), up: mul(inverse, screen.up), x: screen.x, y: screen.y };
    const old = this.last;
    if (old && old.clip?.x === clip?.x && old.clip?.y === clip?.y &&
        (!clip || (dot(clip.right,old.clip!.right) >= 1 - slack * slack / 2 && dot(clip.up,old.clip!.up) >= 1 - slack * slack / 2)) &&
        cone === old.cone && horizon === old.horizon &&
        dot(look, old.look) >= 1 - slack * slack / 2 && dot(up, old.up) >= 1 - slack * slack / 2) return false;
    this.last = { look, up, cone, horizon, clip };
    const reach = 2 * Math.sin(Math.min(Math.PI, cone) / 2) + this.radius;
    let n = 0;
    for (const { centre: c, start, end } of this.cells) {
      if (dot(c, up) < horizon - this.radius) continue;
      if ((c[0] - look[0]) ** 2 + (c[1] - look[1]) ** 2 + (c[2] - look[2]) ** 2 > reach * reach) continue;
      if (clip && (Math.abs(dot(c,clip.right)) > clip.x + this.radius || Math.abs(dot(c,clip.up)) > clip.y + this.radius)) continue;
      // Low 24 bits: first index. High 8 bits: active lanes in this workgroup.
      for (let i = start; i < end; i += 64) this.groups[n++] = i | (Math.min(64, end - i) << 24);
    }
    this.count = n;
    return true;
  }
}
