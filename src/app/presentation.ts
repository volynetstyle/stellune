// Measure the callback stream, including callbacks we choose not to present.
// The lower quartile tolerates missed refreshes. Three late callbacks in 24
// put p90 over budget. Restoration requires three seconds of stable motion.
export class Presentation {
  private readonly intervals = new Float64Array(24);
  private count = 0;
  private previous = NaN;
  private period = 1000 / 60;
  private last = -Infinity;
  private moving = false;
  private stable = 0;
  private motionScale = 0.75;
  scale = 1;

  due(now: number, moving: boolean) {
    const delta = now - this.previous;
    this.previous = now;
    const transition = moving !== this.moving;
    if (transition && moving) this.motionScale = 0.75;
    this.moving = moving;
    if (!(delta > 0 && delta < 150) || transition) {
      this.count = 0;
      this.stable = now;
      this.last = -Infinity;
    } else {
      this.intervals[this.count++] = delta;
      if (this.count === this.intervals.length) {
        this.count = 0;
        this.intervals.sort();
        this.period = this.intervals[5]!;
        if (moving) {
          const late = this.intervals[21]! > 1.25 * this.period || this.period > 24;
          if (late) {
            this.motionScale = this.motionScale === 1 ? 0.85 : 0.75;
            this.stable = now;
          } else if (now - this.stable >= 3000) {
            this.motionScale = this.motionScale === 0.75 ? 0.85 : 1;
            this.stable = now;
          }
        }
      }
    }
    const hz = 1000 / this.period;
    const divisor = Math.max(1, moving ? Math.ceil(hz / 62) : Math.round(hz / 30));
    if (now - this.last < (divisor - 0.5) * this.period) return false;
    this.last = now;
    this.scale = moving ? this.motionScale : 1;
    return true;
  }
}
