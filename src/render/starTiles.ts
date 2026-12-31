// The survey's stars on the GPU (src/astro/survey.ts). Each tile a view needs is uploaded once, as it is, to a range
// of one pool buffer; the cull pass is dispatched over 64-star groups of the tiles that intersect the view.
// Fainter levels join as the view narrows, as the eye or a telescope would reach them: their stars are too faint to
// matter in a wide view, and too many to draw in one.
//
// Missing tiles are fetched a few at a time, brightest level first and nearest the view centre first, so the stars
// that matter arrive first; a tile the view has left is dropped from the queue and its fetch cancelled.
import { TileOrder, type StarSurvey, type TileId } from '../astro/survey.ts';
import { copyInto, DEG, dot, mulTransposeInto, type Mat3, type Vec3 } from '../astro/vec.ts';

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
  // A global Sirius bound quantizes faint, extended profiles to zero at high zoom.
  brightest = 5;
  readonly buffer: GPUBuffer;
  /** Low 24 bits: first pool slot; high 8 bits: stars in the 64-lane workgroup. */
  readonly groups = new Uint32Array(POOL / 64 + 8192);
  count = 0;
  /** Tiles the view needs that have not arrived. */
  pending = 0;
  /** Whether the last select() found any that a view before it had to do without: their stars appear all at once. */
  arrived = false;
  /** While set, tiles that arrive wait until the view changes. */
  hold = false;
  /** When a tile was last missing from the view, counted in selections. */
  private readonly missed: Uint32Array;
  private selections = 0;
  private readonly slots: Int32Array;
  private readonly used: TileOrder;
  private readonly keep: Uint8Array;
  private readonly wanted: Uint32Array;
  private readonly near: Float64Array;
  private free: Range[] = [{ start: 0, size: POOL }];
  private readonly drawn: Uint32Array;
  private drawnCount = 0;
  /** The share of the stars of each level that the view needs and the pool holds; the light of the rest is the scene's (starlight.ts). */
  readonly drawnShare: Float64Array;
  /** Where each level begins in `wanted`, and the end. */
  private readonly begins: Uint32Array;
  private readonly failed: Float64Array;
  private retry = Infinity;
  /** Fetches in flight, and the tiles waiting for one, in priority order. */
  private readonly loading = new Map<TileId, AbortController>();
  private readonly queue: TileId[] = [];
  private readonly last = {
    look: [0, 0, 1] as Vec3,
    up: [0, 0, 1] as Vec3,
    cone: 0,
    horizon: 0,
    revision: -1,
    hasClip: false,
    clip: { right: [1, 0, 0], up: [0, 1, 0], x: 0, y: 0 } as Clip,
  };
  /** The view in ICRS this frame, kept apart from the last selection's tracking margin. */
  private readonly look: Vec3 = [0, 0, 1];
  private readonly clip: Clip = { right: [1, 0, 0], up: [0, 1, 0], x: 0, y: 0 };
  private revision = 0;

  private readonly device: GPUDevice;
  readonly survey: StarSurvey;

  constructor(device: GPUDevice, survey: StarSurvey) {
    this.device = device;
    this.survey = survey;
    const n = survey.tiles.length;
    this.used = new TileOrder(n);
    this.wanted = new Uint32Array(n);
    this.drawn = new Uint32Array(n);
    this.drawnShare = new Float64Array(survey.levels.length);
    this.begins = new Uint32Array(survey.levels.length + 1);
    this.slots = new Int32Array(n).fill(-1);
    this.keep = new Uint8Array(n);
    this.near = new Float64Array(n);
    this.missed = new Uint32Array(n);
    this.failed = new Float64Array(n);
    this.buffer = device.createBuffer({
      label: 'stars',
      size: POOL * 36,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
  }

  /** A frame was lost: the next one selects the groups again. */
  forget() {
    this.last.revision = -1;
  }

  /** Every star in the dispatched groups, for picking exactly what the GPU drew: its record row and survey id. */
  visit(fn: (records: Float32Array, row: number, id: number) => void) {
    for (let i = 0; i < this.drawnCount; i++) {
      const tile = this.drawn[i]!;
      const records = this.survey.records[tile];
      if (records)
        for (let row = 0; row < this.survey.size[tile]!; row++) fn(records, row, this.survey.first[tile]! + row);
    }
  }

  /** Pool index of a resident survey star, for the development renderer's single-source probe. */
  slotOf(id: number): number | undefined {
    const tile = this.survey.locate(id);
    if (tile === undefined || this.slots[tile]! < 0) return undefined;
    return this.slots[tile]! + id - this.survey.first[tile]!;
  }

  /** Starts queued fetches up to the limit. */
  private pump() {
    while (this.loading.size < CONCURRENT && this.queue.length) {
      const tile = this.queue.shift()!;
      if (this.survey.records[tile] || this.loading.has(tile)) continue;
      const abort = new AbortController();
      this.loading.set(tile, abort);
      const priority = 10 + 2 * this.survey.level[tile]! + (1 - this.near[tile]!) / 2;
      this.survey.fetch(tile, abort.signal, priority).then(
        () => this.settle(tile, abort),
        (error: Error) => {
          if (!abort.signal.aborted) {
            this.failed[tile] = performance.now() + RETRY_MS;
            console.warn(error.message);
          }
          this.settle(tile, abort);
        },
      );
    }
  }
  private settle(tile: TileId, abort: AbortController) {
    // An aborted request can finish after the same tile has re-entered the view.
    if (this.loading.get(tile) !== abort) return;
    this.loading.delete(tile);
    this.revision++;
    this.pump();
  }

  private readonly priority = (a: TileId, b: TileId) =>
    this.survey.level[a]! - this.survey.level[b]! || this.near[b]! - this.near[a]!;

  /** Queues the missing tiles in this order, and cancels the fetches of tiles no longer wanted. */
  private request() {
    for (const [tile, abort] of this.loading)
      if (!this.keep[tile]) {
        this.loading.delete(tile);
        abort.abort();
      }
    if (this.queue.length > 1) this.queue.sort(this.priority);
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
  private release(tile: TileId) {
    this.free.push({ start: this.slots[tile]!, size: this.survey.size[tile]! });
    this.slots[tile] = -1;
    this.used.remove(tile);
    this.survey.pins[tile]!--;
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
  private place(tile: TileId) {
    if (this.slots[tile]! >= 0) {
      this.used.touch(tile);
      return true;
    }
    const size = this.survey.size[tile]!;
    let start = this.allocate(size);
    if (start === undefined)
      for (const old of this.used) {
        if (this.keep[old]) continue;
        this.release(old);
        start = this.allocate(size);
        if (start !== undefined) break;
      }
    if (start === undefined) return false;
    this.slots[tile] = start;
    this.used.touch(tile);
    this.survey.pins[tile]!++;
    this.device.queue.writeBuffer(this.buffer, start * 36, this.survey.records[tile]!);
    return true;
  }

  /**
   * Rebuild the work list when the tracking margin is exhausted or tiles arrived. Final per-star refraction,
   * projection and horizon tests remain on the GPU.
   */
  select(rotation: Mat3, forward: Vec3, cone: number, horizon: number, screen?: Clip) {
    this.arrived = false;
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
    const old = this.last,
      revision = this.hold && old.revision >= 0 ? old.revision : this.revision + this.survey.revision;
    const near = 1 - (slack * slack) / 2;
    if (
      (this.retry === Infinity || performance.now() < this.retry) &&
      old.revision === revision &&
      old.hasClip === !!clip &&
      (!clip ||
        (old.clip.x === clip.x &&
          old.clip.y === clip.y &&
          dot(clip.right, old.clip.right) >= near &&
          dot(clip.up, old.clip.up) >= near)) &&
      cone === old.cone &&
      horizon === old.horizon &&
      dot(look, old.look) >= near &&
      dot(up, old.up) >= near
    )
      return false;
    copyInto(old.look, look);
    copyInto(old.up, up);
    old.cone = cone;
    old.horizon = horizon;
    old.revision = revision;
    old.hasClip = !!clip;
    if (clip) {
      copyInto(old.clip.right, clip.right);
      copyInto(old.clip.up, clip.up);
      old.clip.x = clip.x;
      old.clip.y = clip.y;
    }
    const { wanted, survey, queue, keep, begins, drawnShare } = this;
    let wantedCount = 0;
    queue.length = this.pending = 0;
    keep.fill(0);
    this.retry = Infinity;
    const now = performance.now(),
      last = this.selections++;
    for (let k = 0; k < survey.levels.length; k++) {
      begins[k] = wantedCount;
      if (cone > (LEVEL_CONES[k] ?? 0)) continue;
      for (const tile of survey.levels[k]!.tiles) {
        const r = survey.radius[tile]! + margin,
          c = survey.centre[tile]!;
        if (dot(c, up) < horizon - r) continue;
        const cosine = dot(c, look);
        if (cosine < Math.cos(Math.min(Math.PI, cone + r))) continue;
        if (clip && (Math.abs(dot(c, clip.right)) > clip.x + r || Math.abs(dot(c, clip.up)) > clip.y + r)) continue;
        keep[tile] = 1;
        wanted[wantedCount++] = tile;
        if (survey.records[tile]) {
          if (last && this.missed[tile] === last) this.arrived = true;
          continue;
        }
        this.missed[tile] = this.selections;
        if (now < this.failed[tile]!) {
          this.retry = Math.min(this.retry, this.failed[tile]!);
          continue;
        }
        this.pending++;
        this.near[tile] = cosine;
        if (!this.loading.has(tile)) queue.push(tile);
      }
    }
    begins[survey.levels.length] = wantedCount;
    if (this.loading.size || queue.length) this.request();
    this.drawnCount = 0;
    this.brightest = 5;
    // Include tracking slack and 0.06 rad of proper motion (>1000 years at 11"/yr).
    const limit = Math.cos(Math.min(Math.PI, cone + margin + 0.06));
    let n = 0;
    drawnShare.fill(0);
    for (let j = 0, k = 0; j < wantedCount; j++) {
      const tile = wanted[j]!;
      while (j >= begins[k + 1]!) k++;
      if (!this.survey.records[tile]) continue;
      this.survey.touch(tile);
      if (!this.place(tile)) continue;
      this.drawn[this.drawnCount++] = tile;
      drawnShare[k]! += survey.size[tile]!;
      const data = survey.records[tile]!;
      // Tiles are sorted by magnitude. Only a brighter prefix can improve the bound.
      for (let i = 0; i < data.length && data[i + 7]! < this.brightest; i += 9) {
        if (data[i]! * look[0] + data[i + 1]! * look[1] + data[i + 2]! * look[2] >= limit) {
          this.brightest = data[i + 7]!;
          break;
        }
      }
      const start = this.slots[tile]!;
      for (let i = 0; i < this.survey.size[tile]!; i += 64)
        this.groups[n++] = (start + i) | (Math.min(64, this.survey.size[tile]! - i) << 24);
    }
    for (let k = 0; k < drawnShare.length; k++) {
      let all = 0;
      for (let j = begins[k]!; j < begins[k + 1]!; j++) all += survey.size[wanted[j]!]!;
      if (all) drawnShare[k]! /= all;
    }
    this.count = n;
    return true;
  }
}
