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
/** Presentations at rest, Hz, and the part of the time between them that the GPU may take. The first is for a reader who
 *  waits for the work after the frames: as in motion, so that the panels stay smooth meanwhile. */
const REST = [60, 30, 20, 15];
const REST_LOAD = 0.9;
/** The first of them for a picture that nobody waits for, and the last while somebody does. */
const EASY = 1,
  PATIENT = 2;
/** A slower rate at rest is tried again after this time, ms. */
const REST_RETRY = 30_000;
/** Frames at rest that a decision looks at: one may wait for textures to arrive. */
const REST_WINDOW = 30;
/** The part of the time between two frames that the GPU may take with a frame and the work after it. The rest is for a
 *  frame that comes to need more. */
const LOAD = 0.7;
/** The same while the reader waits for that work. What a frame needs for itself is most of it on many a GPU, so a little more
 *  is several times the work: on an Iris Xe a landscape came after 0.6 s and not 2.2, and no picture was later. */
const AWAITED_LOAD = 0.85;
/** The least work after a frame, units (RenderState.prepare), and the least while the reader waits for it: with none a GPU
 *  that has no time to spare would never end it. And the most, which a fast one does within a frame. */
export const SPARE_LEAST = 1,
  AWAITED_LEAST = 3,
  SPARE_MOST = 128;
/** With fewer units a frame the tables of a place, about a thousand, take a second. */
const SLOW = 32;

export class Presentation {
  private readonly intervals = new Float64Array(24);
  private count = 0;
  private previous = NaN;
  private period = 1000 / 60;
  private last = -Infinity;
  private moving = false;
  private stable = 0;
  private rest = EASY;
  /** The last GPU times at rest at this rate, ms, with the browser's own delay of a few ms. */
  private readonly costs: number[] = [];
  private waiting = 0;
  private sent = 0;
  private finished = 0;
  private reports = false;
  /** Until the next frame, ms. */
  private gap = 1000 / 60;
  private awaited = false;
  private budget = SPARE_LEAST;
  /**
   * How much work that no frame waits for the GPU is given after the next one. It follows from what the last frames took
   * with theirs, whatever the device, its heat and the view: as many times more or less as would fill the time between two
   * frames if all of it went to that work. So it grows to the limit from below, and never to more than twice as much at once.
   */
  get spare() {
    return Math.floor(this.budget);
  }
  private set(budget: number) {
    this.budget = Math.min(SPARE_MOST, Math.max(this.awaited ? AWAITED_LEAST : SPARE_LEAST, budget));
  }

  /** Whether to draw at this animation callback. `still` is how long the picture on screen stays right, ms, and `awaited`
   *  whether the reader waits for the work after the frames. */
  due(now: number, moving: boolean, still = 0, awaited = false) {
    const delta = now - this.previous;
    this.previous = now;
    const transition = moving !== this.moving;
    this.moving = moving;
    if (transition || awaited !== this.awaited) {
      this.rest = awaited ? 0 : EASY;
      this.costs.length = 0;
      this.awaited = awaited;
      // The tables of a place are dearer than the skies, and come in shorter frames: what was learnt does not hold for them.
      this.set(transition || awaited ? 0 : this.budget);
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
    this.gap = divisor * this.period;
    if (now - this.last < Math.max((divisor - 0.5) * this.period, moving ? 0 : still - 0.5 * this.period)) return false;
    if (this.waiting >= IN_FLIGHT && now - this.sent < (this.reports ? SILENT : LOST)) return false;
    this.last = now;
    if (!moving) this.ease(now);
    return true;
  }

  /** More time for a GPU that a frame at rest keeps busy. */
  private ease(now: number) {
    const retry = this.rest > EASY && now - this.stable > REST_RETRY;
    if (!retry) {
      if (this.costs.length < REST_WINDOW || this.rest === REST.length - 1) return;
      const median = [...this.costs].sort((a, b) => b - a)[REST_WINDOW / 2]!;
      if (median <= (REST_LOAD * 1000) / REST[this.rest]!) return;
    }
    this.rest = retry ? EASY : this.rest + 1;
    this.stable = now;
    this.costs.length = 0;
  }

  /** What a frame took with so many units tells how many the next may have. One that had fewer than it could, because no
   *  more work was left, does not say that there may be fewer. */
  private learn(took: number, units: number, gap: number) {
    const load = this.rest && !this.moving ? REST_LOAD : this.awaited ? AWAITED_LOAD : LOAD,
      room = load * gap,
      more = room / Math.max(took, 0.1),
      full = units >= this.spare;
    if (full || more < 1) this.set((full ? Math.max(units, this.budget) : units) * Math.min(2, more));
    // At rest a slow GPU draws fewer frames while the reader waits: nothing moves, and the work is done sooner. It is slow
    // if there is little work in all the time that it has.
    if (this.awaited && !this.moving && units && more < 1.25 && this.budget < SLOW && this.rest < PATIENT) this.rest++;
  }

  /** `done` settles once the browser reports what the GPU has finished. Asked before there is work, it tells at once. */
  answers(done: Promise<unknown>) {
    const heard = () => {
      this.reports = true;
    };
    done.then(heard, heard);
  }

  /** A frame was submitted, and after it so many units of other work. `done` settles when the GPU has finished both. */
  submitted(done: Promise<unknown>, units = 0, clock = () => performance.now()) {
    const start = clock(),
      { moving, gap } = this;
    this.sent = start;
    this.waiting++;
    const end = () => {
      const now = clock(),
        took = now - Math.max(start, this.finished);
      if (moving === this.moving) {
        this.learn(took, units, gap);
        if (!moving && !units) {
          this.costs.push(took);
          if (this.costs.length > REST_WINDOW) this.costs.shift();
        }
      }
      this.finished = now;
      this.reports = true;
      this.waiting--;
    };
    done.then(end, end);
  }
}
