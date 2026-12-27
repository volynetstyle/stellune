// When a frame is drawn. Two measurements decide: the spacing of the animation callbacks, which is the display's
// refresh, and when the GPU finishes a frame, which every browser reports (a timestamp query needs a feature that phones
// rarely give). Every picture has the display's own resolution. In motion a GPU that cannot keep up draws fewer of them,
// and at rest it gets more time.

/** Frames given to the GPU and not finished: the one it draws and the next. Any more only wait, and put the sky behind the finger. */
const IN_FLIGHT = 2;
/** A frame the browser never reports must not stop the sky, ms. */
const LOST = 1000;
/** The same in a browser that has reported before: the GPU is slow, and one more frame would only hold it up, ms. */
const SILENT = 10_000;
/** Presentations at rest, Hz, and the part of the time between them that the GPU may take. */
const REST = [30, 20, 15];
const REST_LOAD = 0.9;
/** A slower rate at rest is tried again after this time, ms. */
const REST_RETRY = 30_000;
/** Frames at rest that a decision looks at: one may wait for textures to arrive. */
const REST_WINDOW = 30;

export class Presentation {
  private readonly intervals = new Float64Array(24);
  private count = 0;
  private previous = NaN;
  private period = 1000 / 60;
  private last = -Infinity;
  private moving = false;
  private stable = 0;
  private rest = 0;
  /** The last GPU times at rest at this rate, ms, with the browser's own delay of a few ms. */
  private readonly costs: number[] = [];
  private waiting = 0;
  private sent = 0;
  private finished = 0;
  private reports = false;

  /** Whether to draw at this animation callback. `still` is how long the picture on screen stays right, ms. */
  due(now: number, moving: boolean, still = 0) {
    const delta = now - this.previous;
    this.previous = now;
    const transition = moving !== this.moving;
    this.moving = moving;
    if (transition) this.rest = this.costs.length = 0;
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
    if (this.waiting >= IN_FLIGHT && now - this.sent < (this.reports ? SILENT : LOST)) return false;
    this.last = now;
    if (!moving) this.ease(now);
    return true;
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

  /** `done` settles once the browser reports what the GPU has finished. Asked before there is work, it tells at once. */
  answers(done: Promise<unknown>) {
    const heard = () => {
      this.reports = true;
    };
    done.then(heard, heard);
  }

  /** A frame was submitted. `done` settles when the GPU has finished it. */
  submitted(done: Promise<unknown>, clock = () => performance.now()) {
    const start = clock(),
      { moving } = this;
    this.sent = start;
    this.waiting++;
    const end = () => {
      const now = clock();
      if (!moving && !this.moving) {
        this.costs.push(now - Math.max(start, this.finished));
        if (this.costs.length > REST_WINDOW) this.costs.shift();
      }
      this.finished = now;
      this.reports = true;
      this.waiting--;
    };
    done.then(end, end);
  }
}
