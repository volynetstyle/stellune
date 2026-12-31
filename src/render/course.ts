// Where a view that moves will be in a moment, if it goes on as it does: what it will need there is asked for before it comes.
import { copyInto, norm, unitInPlace, type Vec3 } from '../astro/vec.ts';

/** So far ahead, s: most of what a view needs is here in that time. */
export const AHEAD = 1.2;
/** The speed is that of the last tenth of a second. */
const MEMORY = 0.1;
/** The view may close in or open by this factor meanwhile. A longer guess is mostly wrong. */
export const MOST = 4;
/** Slower than this, e-folds of the field in a second and fields in a second, it stands. */
const SLOW = 0.1;
/** Beyond so many fields from here it flies, and nobody sees what lies on the way. */
const FLIES = 4;

export class Course {
  /** What becomes of the field of view, as a factor, and where its middle is then. */
  zoom = 1;
  readonly forward: Vec3 = [0, 0, 1];
  /** Whether it closes in faster than `zoom` tells, and on what: the one place that stays where it is on the screen. */
  closes = false;
  readonly goal: Vec3 = [0, 0, 1];
  /** Whether the last frame was of another view altogether. */
  leapt = true;
  private field = NaN;
  /** The field that this motion began to open from. */
  private from = NaN;
  /** Of the logarithm of the field, a second. */
  private rate = 0;
  private readonly seen: Vec3 = [0, 0, 1];
  /** Fields in a second: about a point that a finger or the wheel holds it stays the same while the field changes. */
  private readonly drift: Vec3 = [0, 0, 0];

  /** How many times wider the view is in so many seconds, if it opens on as it does. No more than it has already: one notch of the
   *  wheel is as fast as a long way out, and the stars are not to give way for that. */
  opens(seconds: number) {
    return Math.min(Math.exp(Math.max(0, this.rate) * seconds), this.field / this.from);
  }

  /** Every frame, `dt` seconds after the one before: whether the view is on its way anywhere. `field`: its size, radians. */
  update(forward: Vec3, field: number, dt: number) {
    const { seen, drift } = this;
    this.leapt = !(
      Math.hypot(forward[0] - seen[0], forward[1] - seen[1], forward[2] - seen[2]) < field &&
      Math.abs(Math.log(field / this.field)) < 1
    );
    if (this.leapt) {
      this.rate = 0;
      drift.fill(0);
    } else if (dt > 0) {
      const part = -Math.expm1(-dt / MEMORY);
      this.rate += (Math.log(field / this.field) / dt - this.rate) * part;
      for (let i = 0; i < 3; i++) drift[i]! += ((forward[i]! - seen[i]!) / dt / field - drift[i]!) * part;
    }
    this.field = field;
    if (!(this.rate > SLOW)) this.from = field;
    copyInto(seen, forward);
    const speed = norm(drift);
    if (Math.abs(this.rate) < SLOW && speed < SLOW) return false;
    this.zoom = this.rate > 0 ? Math.min(MOST, this.opens(AHEAD)) : Math.max(1 / MOST, Math.exp(this.rate * AHEAD));
    const way = Math.abs(this.rate) < 1e-3 ? AHEAD : Math.log(this.zoom) ? (this.zoom - 1) / this.rate : 0;
    if (speed * way > FLIES) return false;
    this.closes = this.zoom === 1 / MOST && speed < -this.rate;
    for (let i = 0; i < 3; i++) {
      this.forward[i] = forward[i]! + drift[i]! * field * way;
      if (this.closes) this.goal[i] = forward[i]! - (drift[i]! * field) / this.rate;
    }
    unitInPlace(this.forward);
    if (this.closes) unitInPlace(this.goal);
    return true;
  }
}
