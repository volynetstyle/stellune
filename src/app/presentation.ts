// When a frame is drawn and at what resolution. Two measurements decide: the spacing of the animation callbacks, which
// is the display's refresh, and when the GPU finishes a frame, which every browser reports (a timestamp query needs a
// feature that phones rarely give). At rest the picture is always at the display's own resolution and a slow GPU gets
// more time for it. In motion the rate comes first and the resolution follows the GPU.
//
// A GPU with little to do runs slowly to save power, so a long frame alone proves nothing. A frame that cannot be
// drawn because the ones before it are still waiting does.

/** Frames given to the GPU and not finished: the one it draws and the next. Any more only wait, and put the sky behind the finger. */
const IN_FLIGHT = 2;
/** A frame the browser never reports must not stop the sky, ms. */
const LOST = 1000;
/** Resolutions in motion, as parts of the display's own. */
const SCALES = [0.5, 0.6, 0.75, 0.85, 1];
const START = 2;
/** Presentations at rest, Hz, and the part of the time between them that the GPU may take. */
const REST = [30, 20, 15];
const REST_LOAD = 0.9;
/** A slower rate at rest is tried again after this time, ms. */
const REST_RETRY = 30_000;
/** Presentations missed for a busy GPU before the resolution falls. Four drawn in time make up for one. */
const MISSES = 4;
/** Frames a decision looks at: in motion, and at rest, where one may wait for textures to arrive. */
const MOTION_WINDOW = 6;
const REST_WINDOW = 30;

export class Presentation {
  private readonly intervals = new Float64Array(24);
  private count = 0;
  private previous = NaN;
  private period = 1000 / 60;
  private last = -Infinity;
  private moving = false;
  private stable = 0;
  /** The resolution of the motion under way, as an index of SCALES. */
  private level = START;
  private rest = 0;
  private missed = 0;
  /** The last GPU times at this resolution and rate, ms, with the browser's own delay of a few ms. */
  private readonly costs: number[] = [];
  private waiting = 0;
  private sent = 0;
  private finished = 0;
  scale = 1;

  /**
   * Whether to draw at this animation callback. `still` is how long the picture on screen stays right, ms. `density` is
   * the display's pixels per CSS pixel: motion never goes below one, or below three quarters on a coarser display.
   */
  due(now: number, moving: boolean, still = 0, density = 1) {
    const delta = now - this.previous;
    this.previous = now;
    const transition = moving !== this.moving;
    this.moving = moving;
    if (transition) {
      // One step better than the last motion ended with: the GPU may have cooled down.
      if (moving) this.level = Math.min(START, this.level + 1);
      else this.rest = 0;
      this.missed = this.costs.length = 0;
    }
    if (!(delta > 0 && delta < 150) || transition) {
      this.count = 0;
      this.stable = now;
      this.last = -Infinity;
    } else {
      this.intervals[this.count++] = delta;
      if (this.count === this.intervals.length) {
        this.count = 0;
        this.intervals.sort();
        // The lower quartile tolerates missed refreshes.
        this.period = this.intervals[5]!;
      }
    }
    const hz = 1000 / this.period;
    const divisor = Math.max(1, moving ? Math.ceil(hz / 62) : Math.round(hz / REST[this.rest]!));
    if (now - this.last < Math.max((divisor - 0.5) * this.period, moving ? 0 : still - 0.5 * this.period)) return false;
    if (this.waiting >= IN_FLIGHT && now - this.sent < LOST) {
      this.missed += 1 / divisor;
      return false;
    }
    this.last = now;
    if (moving) this.follow(now, divisor * this.period, density);
    else this.ease(now);
    this.scale = moving ? SCALES[this.level]! : 1;
    return true;
  }

  /** Coarser when the GPU falls behind, finer after three seconds with room to spare. */
  private follow(now: number, budget: number, density: number) {
    const coarsest = SCALES.findIndex((scale) => scale >= Math.min(0.75, 1 / density));
    // One long frame is a pause, not a trend.
    const sorted = [...this.costs].sort((a, b) => b - a), cost = sorted[1] ?? sorted[0] ?? 0, at = SCALES[this.level]!;
    const predicted = (level: number) => cost * (SCALES[level]! / at) ** 2;
    let level = this.level;
    // Twice the time at once, as on the first frame of a motion, needs no more proof.
    const behind = this.missed >= MISSES || this.costs.at(-1)! > 2 * budget;
    if (behind) {
      do level--; while (level > coarsest && predicted(level) > budget);
      this.stable = now;
    } else if (now - this.stable >= 3000) {
      if (level < SCALES.length - 1 && cost && predicted(level + 1) <= 0.8 * budget) level++;
      this.stable = now;
    }
    level = Math.max(level, coarsest);
    if (behind || level !== this.level) this.missed = this.costs.length = 0;
    else this.missed = Math.max(0, this.missed - 0.25);
    this.level = level;
  }

  /** More time for a GPU that a frame at rest keeps busy. */
  private ease(now: number) {
    const retry = this.rest > 0 && now - this.stable > REST_RETRY;
    if (!retry) {
      if (this.costs.length < REST_WINDOW || this.rest === REST.length - 1) return;
      const median = [...this.costs].sort((a, b) => b - a)[REST_WINDOW / 2]!;
      if (median <= (REST_LOAD * 1000) / REST[this.rest]!) return;
    }
    this.rest = retry ? 0 : this.rest + 1;
    this.stable = now;
    this.costs.length = 0;
  }

  /** A frame was submitted. `done` settles when the GPU has finished it. */
  submitted(done: Promise<unknown>, clock = () => performance.now()) {
    const start = clock(), { moving, scale } = this;
    this.sent = start;
    this.waiting++;
    const end = () => {
      const now = clock();
      if (moving === this.moving && scale === this.scale) {
        this.costs.push(now - Math.max(start, this.finished));
        if (this.costs.length > (moving ? MOTION_WINDOW : REST_WINDOW)) this.costs.shift();
      }
      this.finished = now;
      this.waiting--;
    };
    done.then(end, end);
  }
}
