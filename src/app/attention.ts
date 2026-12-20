// Whether something is being turned now: the view, or the time. An instrument is whole while it is in use, and a
// moment after; then it goes back to the little that is always worth knowing.

/** Milliseconds: between two looks at the speed, how long it stays after the last move, and its fades. */
const LOOK = 50,
  HOLD = 1000,
  IN = 120,
  OUT = 400;

export class Attention {
  /** 0 at rest, 1 in use. */
  level = 0;
  private value = NaN;
  private looked = 0;
  private moved = -Infinity;
  private last = 0;
  private held = false;

  /**
   * `pace` is the speed per second that counts as a move: what runs by itself is slower. A value with a `period` goes
   * round. It starts in use for `intro` ms, so that it is seen once.
   */
  constructor(
    private readonly pace: number,
    private readonly period = Infinity,
    private readonly intro = 0,
  ) {}

  step(value: number, now: number, held = false) {
    if (Number.isNaN(this.value)) {
      this.value = value;
      this.looked = this.last = now;
      if (this.intro) {
        this.moved = now + this.intro - HOLD;
        this.level = 1;
      }
    }
    const past = now - this.looked;
    if (past >= LOOK) {
      let by = Math.abs(value - this.value) % this.period;
      by = Math.min(by, this.period - by);
      if (by / past > this.pace / 1000) this.moved = Math.max(this.moved, now);
      this.value = value;
      this.looked = now;
    }
    // A page at rest draws seldom: a fade begins with the first frame, not with the last one before it.
    const passed = Math.min(LOOK, now - this.last);
    this.last = now;
    this.held = held;
    this.level = held || this.recent ? Math.min(1, this.level + passed / IN) : Math.max(0, this.level - passed / OUT);
    return this.level;
  }
  private get recent() {
    return this.last - this.moved < HOLD;
  }
  /** Whether it goes on changing by itself. */
  get active() {
    return this.held ? this.level < 1 : this.recent || this.level > 0;
  }
}
