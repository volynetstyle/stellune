// The survey's stars on the GPU (src/astro/survey.ts). Each tile a view needs is uploaded once, as it is, to a range
// of one pool buffer; the cull pass is dispatched over 64-star groups of the tiles that intersect the view.
// Fainter levels join as the view narrows, as the eye or a telescope would reach them: their stars are too faint to
// matter in a wide view, and too many to draw in one.
//
// Missing tiles are fetched a few at a time, brightest level first and nearest the view centre first, so the stars
// that matter arrive first; a tile the view has left is dropped from the queue and its fetch cancelled.
import type { StarSurvey, StarTile } from '../astro/survey.ts';
import { DEG, dot, mulTransposeInto, type Mat3, type Vec3 } from '../astro/vec.ts';

/** Largest view cone (rad, centre to corner) at which each survey level is drawn. */
export const LEVEL_CONES = [Math.PI, Math.PI, Math.PI, 25 * DEG, 9 * DEG];
/** Stars the pool holds. */
export const POOL = 1 << 18;
/** Rotation allowed between selections. */
const slack = 0.01;
/** Aberration, light deflection and rounding beyond the tiles' own bound. */
const margin = 0.001 + slack;
const RETRY_MS = 30000;
/** Tile fetches in flight at once. */
const CONCURRENT = 8;

interface Clip {
  right: Vec3;
  up: Vec3;
  x: number;
  y: number;
}
interface Range {
  start: number;
  size: number;
}

export class StarTiles {
  readonly buffer: GPUBuffer;
  /** Low 24 bits: first pool slot; high 8 bits: stars in the 64-lane workgroup. */
  readonly groups = new Uint32Array(POOL / 64 + 8192);
  count = 0;
  /** Tiles the view needs that have not arrived. */
  pending = 0;
  private readonly slots = new Map<StarTile, Range>();
  private free: Range[] = [{ start: 0, size: POOL }];
  private drawn: StarTile[] = [];
  private readonly failed = new Map<StarTile, number>();
  /** Fetches in flight, and the tiles waiting for one, in priority order. */
  private readonly loading = new Map<StarTile, AbortController>();
  private queue: StarTile[] = [];
  private last?: { look: Vec3; up: Vec3; cone: number; horizon: number; clip?: Clip; revision: number };
  /** The view in ICRS this frame, before it is known to differ from the last: no allocation unless it does. */
  private readonly look: Vec3 = [0, 0, 1];
  private readonly clip: Clip = { right: [1, 0, 0], up: [0, 1, 0], x: 0, y: 0 };
  private revision = 0;

  private readonly device: GPUDevice;
  readonly survey: StarSurvey;

  constructor(device: GPUDevice, survey: StarSurvey) {
    this.device = device;
    this.survey = survey;
    this.buffer = device.createBuffer({
      label: 'stars',
      size: POOL * 36,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
  }

  /** Every star in the dispatched groups, for picking exactly what the GPU drew: its record row and survey id. */
  visit(fn: (records: Float32Array, row: number, id: number) => void) {
    for (const tile of this.drawn) {
      const records = tile.records;
      if (records) for (let row = 0; row < tile.count; row++) fn(records, row, tile.first + row);
    }
  }

  /** Starts queued fetches up to the limit. */
  private pump() {
    while (this.loading.size < CONCURRENT && this.queue.length) {
      const tile = this.queue.shift()!;
      if (tile.records || this.loading.has(tile)) continue;
      const abort = new AbortController();
      this.loading.set(tile, abort);
      this.survey.fetch(tile, abort.signal).then(
        () => this.settle(tile),
        () => {
          if (!abort.signal.aborted) this.failed.set(tile, performance.now() + RETRY_MS);
          this.settle(tile);
        },
      );
    }
  }
  private settle(tile: StarTile) {
    this.loading.delete(tile);
    this.revision++;
    this.pump();
  }

  /** Queues the missing tiles in this order, and cancels the fetches of tiles no longer wanted. */
  private request(missing: StarTile[]) {
    const wanted = new Set(missing);
    for (const [tile, abort] of this.loading)
      if (!wanted.has(tile)) {
        this.loading.delete(tile);
        abort.abort();
      }
    this.queue = missing.filter((tile) => !this.loading.has(tile));
    this.pump();
  }

  private allocate(size: number): number | undefined {
    for (let k = 0; k < this.free.length; k++) {
      const r = this.free[k]!;
      if (r.size < size) continue;
      const start = r.start;
      r.start += size;
      r.size -= size;
      if (!r.size) this.free.splice(k, 1);
      return start;
    }
    return undefined;
  }
  private release(tile: StarTile) {
    const range = this.slots.get(tile)!;
    this.slots.delete(tile);
    tile.pins--;
    this.free.push({ ...range });
    this.free.sort((a, b) => a.start - b.start);
    const merged: Range[] = [];
    for (const r of this.free) {
      const end = merged[merged.length - 1];
      if (end && end.start + end.size === r.start) end.size += r.size;
      else merged.push(r);
    }
    this.free = merged;
  }

  /** A pool range holding the tile, uploading it if needed; tiles outside `keep` make room, oldest first. */
  private place(tile: StarTile, keep: Set<StarTile>) {
    if (this.slots.has(tile)) {
      const range = this.slots.get(tile)!;
      this.slots.delete(tile);
      this.slots.set(tile, range);
      return true;
    }
    let start = this.allocate(tile.count);
    for (const old of this.slots.keys()) {
      if (start !== undefined) break;
      if (keep.has(old)) continue;
      this.release(old);
      start = this.allocate(tile.count);
    }
    if (start === undefined) return false;
    this.slots.set(tile, { start, size: tile.count });
    tile.pins++;
    this.device.queue.writeBuffer(this.buffer, start * 36, tile.records!);
    return true;
  }

  /**
   * Rebuild the work list when the tracking margin is exhausted or tiles arrived. Final per-star refraction,
   * projection and horizon tests remain on the GPU.
   */
  select(rotation: Mat3, forward: Vec3, cone: number, horizon: number, screen?: Clip) {
    const look = mulTransposeInto(this.look, rotation, forward),
      up = rotation[2];
    let clip: Clip | undefined;
    if (screen) {
      clip = this.clip;
      mulTransposeInto(clip.right, rotation, screen.right);
      mulTransposeInto(clip.up, rotation, screen.up);
      clip.x = screen.x;
      clip.y = screen.y;
    }
    // Tiles fetched for someone else (a search, a label) count too.
    const revision = this.revision + this.survey.revision;
    const old = this.last;
    const near = 1 - (slack * slack) / 2;
    if (
      old &&
      old.revision === revision &&
      old.clip?.x === clip?.x &&
      old.clip?.y === clip?.y &&
      (!clip || (dot(clip.right, old.clip!.right) >= near && dot(clip.up, old.clip!.up) >= near)) &&
      cone === old.cone &&
      horizon === old.horizon &&
      dot(look, old.look) >= near &&
      dot(up, old.up) >= near
    )
      return false;
    this.last = { look: [...look], up: [...up], cone, horizon, clip: clip && { right: [...clip.right], up: [...clip.up], x: clip.x, y: clip.y }, revision };
    const wanted: StarTile[] = [];
    const missing: { tile: StarTile; level: number; near: number }[] = [];
    this.survey.levels.forEach((level, k) => {
      if (cone > (LEVEL_CONES[k] ?? 0)) return;
      for (const tile of level.tiles) {
        const r = tile.radius + margin,
          c = tile.centre;
        if (dot(c, up) < horizon - r) continue;
        if (dot(c, look) < Math.cos(Math.min(Math.PI, cone + r))) continue;
        if (clip && (Math.abs(dot(c, clip.right)) > clip.x + r || Math.abs(dot(c, clip.up)) > clip.y + r)) continue;
        wanted.push(tile);
        if (!tile.records && !(performance.now() < (this.failed.get(tile) ?? 0)))
          missing.push({ tile, level: k, near: dot(c, look) });
      }
    });
    missing.sort((a, b) => a.level - b.level || b.near - a.near);
    this.request(missing.map((m) => m.tile));
    this.pending = missing.length;
    const keep = new Set(wanted);
    this.drawn = [];
    let n = 0;
    for (const tile of wanted) {
      if (!tile.records) continue;
      this.survey.touch(tile);
      if (!this.place(tile, keep)) continue;
      this.drawn.push(tile);
      const { start } = this.slots.get(tile)!;
      for (let i = 0; i < tile.count; i += 64) this.groups[n++] = (start + i) | (Math.min(64, tile.count - i) << 24);
    }
    this.count = n;
    return true;
  }
}
