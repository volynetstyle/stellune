// The survey's stars on the GPU (src/astro/survey.ts). Each tile a view needs is uploaded once, as it is, to a range
// of one pool buffer; the cull pass is dispatched over 64-star groups of the tiles that intersect the view.
// Fainter levels join as the view narrows, as the eye or a telescope would reach them: their stars are too faint to
// matter in a wide view, and too many to draw in one.
//
// Missing tiles are fetched a few at a time, brightest level first and nearest the view centre first, so the stars
// that matter arrive first. A view so narrow that a few pages of Gaia's archive cover it draws every source there is
// (src/astro/archive.ts): the pages are tiles like the others, of a level after the last. A tile the view has left is dropped from the queue and its fetch cancelled.
//
// Nobody is to see any of this: the sky opens as one closes in on it. So what a view on its way will need is asked for before it
// is there (course.ts). A level shows once all of it that the view needs is here, not tile by tile, and what is there already
// stays meanwhile. Then its stars take over their light from the sky behind them, and give it back when the view opens: the same
// number is the share of the points and what the scene has less (starlight.ts), so that the sum is the same at any moment.
import { FAINT_BINS, type Screen } from '../astro/archive.ts';
import { PAGES_IN_VIEW, PAGES_KEPT, TileOrder, type StarSurvey, type TileId } from '../astro/survey.ts';
import { copyInto, DEG, dot, mulTransposeInto, type Mat3, type Vec3 } from '../astro/vec.ts';

/** Largest view cone (rad, centre to corner) at which each survey level is drawn. */
export const LEVEL_CONES = [Infinity, Infinity, Infinity, 25 * DEG, 9 * DEG];
/** Stars the pool holds. */
export const POOL = 1 << 18;
/** Rotation allowed between selections. */
const slack = 0.01;
/** Aberration, light deflection and rounding beyond the tiles' own bound. */
const margin = 0.001 + slack;
/** The widest view, centre to corner, in which the archive is asked, and the share of it that it may turn before the next time. */
const ARCHIVE_CONE = 3 * DEG,
  ARCHIVE_SLACK = 0.1;
/** Aberration, and what the refraction differs over such a view. */
const ARCHIVE_MARGIN = 1.5e-4;
/** Under this sine of the elevation, 10°, the air squeezes a view by more than the margin for its turning. */
const SQUEEZED = 0.17;
const RETRY_MS = 30000;
/** In this time, s, the stars of a level take over their light from the sky behind them. */
export const EMERGE = 0.7;
/** The most of it that one frame may count for, s. With less a slow GPU would have the stars of two levels to draw for longer. */
const LONGEST = 1 / 10;
/** A level waits so long for the last of its tiles, ms. Then it shows without them, for a slow one is not to keep the sky closed. */
export const PATIENT = 6000;
/** The steps of a share in a group's bits. */
export const SHARES = 63;
/** Under every cosine: what is asked for ahead comes after all that the view needs. */
const LATER = -3;
/** A page of the archive that was asked for ahead goes on coming for so long, ms, if the view stops short of it: mostly it moves on.
 *  It makes room at once where the view waits for others, for they share the line. */
const GRACE = 4000;
/** The most pages that are asked for about the goal of a view that will be too wide for all of its own. */
const ABOUT = 2;
/** Tiles of our own files in flight at once. The pages of the archive are few, and have a server of their own. */
const CONCURRENT = 8;

/** Where a view looks, and the angle from its centre to a corner. */
export interface Cone {
  readonly forward: Vec3;
  readonly cone: number;
}
/** The same of a narrow one, with half its width and height, radians. */
export interface Narrow extends Cone {
  readonly x: number;
  readonly y: number;
}
/** A view that this one is on its way to, and the same outside the air, as in select(). */
export interface Ahead extends Cone {
  readonly narrow?: Narrow;
  /** What it closes in on, outside the air, if it goes on beyond that. */
  readonly goal?: Vec3;
  /** How many times wider the view is by the time that a level is out (EMERGE), if it opens on. */
  readonly opens: number;
}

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

/** The angle between two directions that are close to each other. */
const apart = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export class StarTiles {
  // A global Sirius bound quantizes faint, extended profiles to zero at high zoom.
  brightest = 5;
  readonly buffer: GPUBuffer;
  /** Low 18 bits: first pool slot; 6 bits: the share of their light that its stars have, of SHARES; high 8 bits: stars in the 64-lane workgroup. */
  readonly groups = new Uint32Array(POOL / 64 + 8192);
  count = 0;
  /** Tiles the view needs that have not arrived. */
  pending = 0;
  /** Pages of the archive that the view waits for. It is complete without them: their light is in the scene until they come. */
  distant = 0;
  /** Whether stars come and go by and by. Otherwise a view has at once all that is here. */
  smooth = false;
  /** Whether any are on their way in or out: the next frame has others. */
  easing = false;
  /** How far the stars of a tile have come out, 0 to 1. */
  private readonly out: Float32Array;
  /** When a tile was last in the view, counted in selections. */
  private readonly stood: Uint32Array;
  private selections = 0;
  /** Whether a level was on its way out for a view that is still one for it, but opens. */
  private leaves = false;
  /** Of each level: whether the view is one for it, whether nothing that is on its way is missing from it, and how far its stars
   *  were out in the last selection. */
  private readonly open: Uint8Array;
  private readonly whole: Uint8Array;
  private readonly shows: Float32Array;
  /** Since when each level waits for what is missing, ms, or zero. */
  private readonly since: Float64Array;
  /** The pages of the archive that the view may have. */
  private most = PAGES_IN_VIEW;
  /** The last view that the pages of the archive covered, centre to corner. */
  private covered = 0;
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
  /** The light of the archive's stars that are drawn, by V (archive.ts). */
  readonly faintLight = new Float64Array(FAINT_BINS);
  /** Where each level begins in `wanted`, and the end. */
  private readonly begins: Uint32Array;
  private readonly failed: Float64Array;
  /** The first star of each tile when it was last wanted: a tile of the archive may hold another page by now. */
  private readonly holds: Uint32Array;
  /** Until when the fetch of a tile is not cancelled though no view needs it. */
  private readonly spared: Float64Array;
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
    index: -1,
    narrow: 0,
    truly: [0, 0, 1] as Vec3,
    hasClip: false,
    clip: { right: [1, 0, 0], up: [0, 1, 0], x: 0, y: 0 } as Clip,
  };
  /** The view in ICRS this frame, kept apart from the last selection's tracking margin. */
  private readonly look: Vec3 = [0, 0, 1];
  private readonly truly: Vec3 = [0, 0, 1];
  private readonly there: Vec3 = [0, 0, 1];
  private readonly clip: Clip = { right: [1, 0, 0], up: [0, 1, 0], x: 0, y: 0 };
  private revision = 0;
  private readonly within = { right: [1, 0, 0] as Vec3, up: [0, 1, 0] as Vec3, x: 0, y: 0 };

  private readonly device: GPUDevice;
  readonly survey: StarSurvey;

  constructor(device: GPUDevice, survey: StarSurvey) {
    this.device = device;
    this.survey = survey;
    const n = survey.capacity;
    this.used = new TileOrder(n);
    this.wanted = new Uint32Array(n);
    this.drawn = new Uint32Array(n);
    this.drawnShare = new Float64Array(survey.levels.length + 1);
    this.begins = new Uint32Array(survey.levels.length + 2);
    this.slots = new Int32Array(n).fill(-1);
    this.keep = new Uint8Array(n);
    this.near = new Float64Array(n);
    this.out = new Float32Array(n);
    this.stood = new Uint32Array(n);
    this.open = new Uint8Array(survey.levels.length + 1);
    this.whole = new Uint8Array(survey.levels.length + 1);
    this.shows = new Float32Array(survey.levels.length + 1);
    this.since = new Float64Array(survey.levels.length + 1);
    this.failed = new Float64Array(n);
    this.spared = new Float64Array(n);
    this.holds = survey.first.slice();
    this.buffer = device.createBuffer({
      label: 'stars',
      size: POOL * 36,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
  }

  /** Whether a view, centre to corner, is one for the archive. */
  narrow(corner: number) {
    return corner <= ARCHIVE_CONE && !!this.survey.archive;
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
    const { queue, loading } = this,
      own = this.survey.tiles.length;
    let busy = 0,
      left = 0;
    for (const tile of loading.keys()) if (tile < own) busy++;
    for (const tile of queue) {
      if (this.survey.records[tile] || loading.has(tile)) continue;
      if (tile < own && ++busy > CONCURRENT) {
        queue[left++] = tile;
        continue;
      }
      const abort = new AbortController();
      this.loading.set(tile, abort);
      const priority = 10 + 2 * this.survey.level[tile]! + (1 - this.near[tile]!) / 2;
      this.survey.fetch(tile, abort.signal, priority).then(
        () => this.settle(tile, abort),
        (error: Error) => {
          // Nothing has failed where another page took the tile.
          if (!abort.signal.aborted && this.holds[tile] === this.survey.first[tile]) {
            this.failed[tile] = performance.now() + RETRY_MS;
            console.warn(error.message);
          }
          this.settle(tile, abort);
        },
      );
    }
    queue.length = left;
  }
  private settle(tile: TileId, abort: AbortController) {
    // An aborted request can finish after the same tile has re-entered the view.
    if (this.loading.get(tile) !== abort) return;
    this.loading.delete(tile);
    this.revision++;
    this.pump();
  }

  private readonly priority = (a: TileId, b: TileId) =>
    Number(this.near[a]! < -1) - Number(this.near[b]! < -1) ||
    this.survey.level[a]! - this.survey.level[b]! ||
    this.near[b]! - this.near[a]!;

  /** Queues the missing tiles in this order, and cancels the fetches of tiles no longer wanted. */
  private request(now: number) {
    for (const [tile, abort] of this.loading)
      if (!this.keep[tile] && (this.distant || !(now < this.spared[tile]!))) {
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

  /** Lets the tile of a page of the archive go, that another may have it. */
  private readonly vacate = (tile: TileId) => {
    if (this.keep[tile]) return false;
    if (this.slots[tile]! >= 0) this.release(tile);
    this.drop(tile);
    return true;
  };
  /** Forgets what is known of the page that a tile was to hold. */
  private drop(tile: TileId) {
    this.loading.get(tile)?.abort();
    this.loading.delete(tile);
    this.failed[tile] = this.spared[tile] = this.stood[tile] = this.out[tile] = 0;
  }

  /** Asks for a tile, unless it is here. Tells whether the view waits for it. */
  private want(tile: TileId, cosine: number, now: number) {
    this.keep[tile] = 1;
    // Someone else, a search, may have given it to another page.
    if (this.holds[tile] !== this.survey.first[tile]) {
      this.drop(tile);
      this.holds[tile] = this.survey.first[tile]!;
    }
    if (this.survey.records[tile]) return false;
    // One that did not come holds up no others.
    if (now < this.failed[tile]!) {
      this.retry = Math.min(this.retry, this.failed[tile]!);
      return false;
    }
    if (cosine >= -1) {
      if (tile < this.survey.tiles.length) this.pending++;
      else this.distant++;
    } else if (tile >= this.survey.tiles.length) this.spared[tile] = now + GRACE;
    this.near[tile] = cosine;
    if (!this.loading.has(tile)) this.queue.push(tile);
    return true;
  }

  /** What of the cap about a narrow view that is `times` as wide is on the screen, until the next selection. `sine`: of its
   *  elevation. Its corners are as far out as its cone, and a page is not to be asked for that only they would need. */
  private screenOf({ cone, x, y }: Narrow, times: number, sine: number, clip?: Clip): Screen | undefined {
    if (!clip || sine < SQUEEZED) return undefined;
    const { within } = this,
      more = (ARCHIVE_SLACK + slack) * cone + ARCHIVE_MARGIN;
    within.right = clip.right;
    within.up = clip.up;
    within.x = times * (x + more);
    within.y = times * (y + more);
    return within;
  }

  /** Asks for what the view will need where it is going. */
  private foresee({ forward, cone, narrow, goal }: Ahead, rotation: Mat3, horizon: number, now: number, clip?: Clip) {
    const { survey, there, keep } = this,
      up = rotation[2];
    mulTransposeInto(there, rotation, forward);
    for (let k = 0; k < survey.levels.length; k++) {
      if (cone > (LEVEL_CONES[k] ?? 0)) continue;
      for (const tile of survey.levels[k]!.tiles) {
        if (keep[tile]) continue;
        const r = survey.radius[tile]! + margin,
          c = survey.centre[tile]!,
          cosine = dot(c, there);
        if (dot(c, up) >= horizon - r && cosine >= Math.cos(Math.min(Math.PI, cone + r)))
          this.want(tile, cosine + LATER, now);
      }
    }
    if (!narrow || !this.narrow(narrow.cone)) return;
    mulTransposeInto(there, rotation, narrow.forward);
    const sine = dot(there, up);
    if (sine < horizon - narrow.cone) return;
    const screen = this.screenOf(narrow, 1, sine, clip);
    let cosine = 1,
      tiles = survey.reach(there, narrow.cone + ARCHIVE_MARGIN, this.vacate, this.most, screen);
    // Where that is too much as yet, the view needs those about its goal in any case.
    if (goal && survey.archive!.crowded)
      tiles = survey.reach(mulTransposeInto(there, rotation, goal), ARCHIVE_MARGIN, this.vacate, ABOUT);
    for (const tile of tiles) if (!keep[tile]) this.want(tile, (cosine -= 0.01) + LATER, now);
  }

  /**
   * Rebuild the work list when the tracking margin is exhausted or tiles arrived. Final per-star refraction,
   * projection and horizon tests remain on the GPU. `narrow`: where a view looks outside the air, and its corner's angle, if
   * the stars of the archive can be seen in it. `ahead`: the view in a moment, if this one moves. `dt`: since the last frame, s.
   */
  select(
    rotation: Mat3,
    forward: Vec3,
    cone: number,
    horizon: number,
    screen?: Clip,
    narrow?: Narrow,
    ahead?: Ahead,
    dt = 0,
  ) {
    const look = mulTransposeInto(this.look, rotation, forward),
      up = rotation[2],
      reach = narrow && this.narrow(narrow.cone) ? narrow.cone : 0;
    if (reach) mulTransposeInto(this.truly, rotation, narrow!.forward);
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
      index = reach ? this.survey.archive!.revision : old.index,
      revision = this.revision + this.survey.revision;
    const near = 1 - (slack * slack) / 2;
    if (
      !this.easing &&
      !this.leaves &&
      (this.retry === Infinity || performance.now() < this.retry) &&
      old.revision === revision &&
      old.hasClip === !!clip &&
      (!clip ||
        (old.clip.x === clip.x &&
          old.clip.y === clip.y &&
          dot(clip.right, old.clip.right) >= near &&
          dot(clip.up, old.clip.up) >= near)) &&
      cone === old.cone &&
      reach === old.narrow &&
      index === old.index &&
      (!reach || apart(this.truly, old.truly) <= ARCHIVE_SLACK * reach) &&
      horizon === old.horizon &&
      dot(look, old.look) >= near &&
      dot(up, old.up) >= near
    )
      return false;
    copyInto(old.look, look);
    copyInto(old.up, up);
    copyInto(old.truly, this.truly);
    old.narrow = reach;
    old.index = index;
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
    const { wanted, survey, queue, keep, begins, drawnShare, faintLight, smooth, open, whole, shows, out, stood } =
        this,
      { since } = this,
      archive = survey.levels.length;
    let wantedCount = 0;
    queue.length = this.pending = this.distant = 0;
    keep.fill(0);
    this.retry = Infinity;
    const now = performance.now(),
      last = this.selections++;
    for (let k = 0; k < survey.levels.length; k++) {
      begins[k] = wantedCount;
      open[k] = cone <= (LEVEL_CONES[k] ?? 0) ? 1 : 0;
      whole[k] = 1;
      // One that the view has grown too wide for goes by and by.
      if (!open[k] && !(smooth && shows[k])) continue;
      for (const tile of survey.levels[k]!.tiles) {
        const r = survey.radius[tile]! + margin,
          c = survey.centre[tile]!;
        if (dot(c, up) < horizon - r) continue;
        const cosine = dot(c, look);
        if (cosine < Math.cos(Math.min(Math.PI, cone + r))) continue;
        if (clip && (Math.abs(dot(c, clip.right)) > clip.x + r || Math.abs(dot(c, clip.up)) > clip.y + r)) continue;
        wanted[wantedCount++] = tile;
        if (!open[k]) keep[tile] = survey.records[tile] ? 1 : 0;
        else if (this.want(tile, cosine, now)) whole[k] = 0;
      }
    }
    begins[archive] = wantedCount;
    open[archive] = 0;
    whole[archive] = 1;
    this.most = smooth && shows[archive] ? PAGES_KEPT : PAGES_IN_VIEW;
    const opens = (smooth && ahead?.opens) || 1,
      sine = dot(this.truly, up),
      far = reach * (1 + ARCHIVE_SLACK) + ARCHIVE_MARGIN;
    /** Whether the view soon holds more sources than can be drawn. Then none are asked for. */
    const crowds =
      opens > 1 &&
      !!reach &&
      (opens * reach > ARCHIVE_CONE ||
        survey.crowded(this.truly, opens * far, this.screenOf(narrow!, opens, sine, clip)));
    // The share of the view that its pages cover: less than all of it in one that has opened beyond them. There they are out by that
    // much and no more, for a hundred thousand stars in the few pixels in the middle take the GPU a second.
    let cover = 1;
    if (reach && sine >= horizon - reach) {
      // The nearest page comes first, and whole.
      let cosine = 1;
      const screen = this.screenOf(narrow!, 1, sine, clip);
      for (const tile of survey.reach(this.truly, far, this.vacate, this.most, screen)) {
        wanted[wantedCount++] = tile;
        open[archive] = 1;
        if (crowds) keep[tile] = 1;
        if (crowds ? !survey.records[tile] : this.want(tile, (cosine -= 0.01), now)) whole[archive] = 0;
      }
      if (survey.archive!.awaits) {
        this.distant++;
        whole[archive] = 0;
      }
    } else if (smooth && !reach && survey.archive && cone <= LEVEL_CONES[archive - 1]!) {
      // The index of this part of the sky is a small file, and the pages wait for it.
      survey.archive.near(look, 1e-4, 1);
    }
    if (open[archive]) this.covered = cone;
    else if (smooth && shows[archive]) {
      // Those of the last view stay while the index of this one is on its way, and go if it is too wide.
      open[archive] = whole[archive] ? 0 : 1;
      cover = Math.min(1, (this.covered / cone) ** 2);
      for (let i = 0; i < this.drawnCount; i++) {
        const tile = this.drawn[i]!;
        if (tile < survey.tiles.length || !survey.records[tile] || this.holds[tile] !== survey.first[tile]) continue;
        wanted[wantedCount++] = tile;
        keep[tile] = 1;
      }
    }
    begins[archive + 1] = wantedCount;
    for (let k = 0; smooth && k <= archive; k++) {
      if (!open[k] || whole[k] || shows[k]) {
        since[k] = 0;
        continue;
      }
      since[k] ||= now;
      if (now - since[k]! >= PATIENT) whole[k] = 1;
      else this.retry = Math.min(this.retry, since[k]! + PATIENT);
    }
    if (smooth && ahead) this.foresee(ahead, rotation, horizon, now, clip);
    if (this.loading.size || queue.length) this.request(now);
    this.drawnCount = 0;
    this.easing = false;
    this.leaves = false;
    const step = smooth ? Math.min(dt, LONGEST) / EMERGE : 1;
    this.brightest = 5;
    // Include tracking slack and 0.06 rad of proper motion (>1000 years at 11"/yr).
    const limit = Math.cos(Math.min(Math.PI, cone + margin + 0.06));
    let n = 0;
    drawnShare.fill(0);
    faintLight.fill(0);
    for (let j = 0, k = 0; j < wantedCount; j++) {
      const tile = wanted[j]!;
      while (j >= begins[k + 1]!) k++;
      // A level gives its light back while its tiles still are all of the view, and is out when that grows too wide for it.
      const leaves = k === archive ? crowds : opens * cone > LEVEL_CONES[k]!,
        stayed = last > 0 && stood[tile] === last;
      if (leaves && open[k]) this.leaves = true;
      stood[tile] = last + 1;
      if (survey.records[tile]) survey.touch(tile);
      if (!survey.records[tile] || !this.place(tile)) {
        out[tile] = 0;
        continue;
      }
      // One that was here before the view came to it is as far as its level.
      const goal = open[k] && !leaves && (!smooth || shows[k] || whole[k]) ? 1 : 0,
        most = k === archive ? cover : 1,
        from = stayed ? out[tile]! : shows[k]!,
        part = (out[tile] = Math.min(most, from + Math.min(step, Math.max(-step, goal - from))));
      if (part !== goal) this.easing = true;
      // In whole steps, for the scene is to lack just what the points have.
      const share = Math.round(SHARES * part * part * (3 - 2 * part));
      if (!part) continue;
      this.drawn[this.drawnCount++] = tile;
      drawnShare[k]! += (survey.size[tile]! * share) / SHARES;
      if (!share) continue;
      const light = survey.light(tile);
      if (light) for (let i = 0; i < light.length; i++) faintLight[i]! += (light[i]! * share) / SHARES;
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
        this.groups[n++] = (start + i) | (share << 18) | (Math.min(64, this.survey.size[tile]! - i) << 24);
    }
    for (let k = 0; k < drawnShare.length; k++) {
      let all = 0;
      for (let j = begins[k]!; j < begins[k + 1]!; j++) all += survey.size[wanted[j]!]!;
      if (all) drawnShare[k] = (drawnShare[k]! * (k === archive ? cover : 1)) / all;
    }
    shows.fill(0);
    for (let i = 0; i < this.drawnCount; i++) {
      const tile = this.drawn[i]!,
        k = survey.level[tile]!;
      shows[k] = Math.max(shows[k]!, out[tile]!);
    }
    this.count = n;
    return true;
  }
}
