// When the picture on screen can stay. A star's twinkling needs every frame. Without one, as by day, a frame differs
// from the last only by how far the sky has turned and by the dither, and a phone saves the work. What is prepared between
// the frames goes on meanwhile (RenderState.prepare).
import { DEG } from '../../astro/vec.ts';
import type { RenderState } from '../../render/frame.ts';

/** Time for the eye to adapt, but for its slow part (19.6 s in adapt.wgsl, under 1 % per LONGEST), and for panels and textures to settle, ms. */
const SETTLED = 10_000;
/** The longest a picture stays: the pace of the readout and the labels (src/app/input/controls.ts), ms. */
export const LONGEST = 250;
/** Diurnal rotation plus lunar motion, rad per ms of the sky's time (as src/app/sky/labels.ts). */
const TURN = (16.5 * DEG) / 3_600_000;

/** Whether the picture moves by more than a pixel between two frames at rest (30 a second), and so is a motion: with the sky in fast
 *  time, or with the swiftest of what goes its own way through it, `own` rad per ms of the sky's time (src/app/sky/movers.ts). */
export const sweeps = (rate: number, pixelAngle: number, own = 0) =>
  Math.max(Math.abs(rate) > 1 ? TURN : 0, own) * Math.abs(rate) * (1000 / 30) > pixelAngle;

export class Stillness {
  private touched = performance.now();
  private twinkling = true;
  private asking = false;
  private asked = 0;

  constructor(
    private readonly renderer: RenderState,
    private readonly wake: () => void,
  ) {
    const touch = () => {
      this.touched = performance.now();
      this.wake();
    };
    for (const type of [
      'pointerdown',
      'pointerup',
      'wheel',
      'keydown',
      'input',
      'change',
      'click',
      'resize',
      'pageshow',
      'online',
    ])
      addEventListener(type, touch, { capture: true, passive: true });
    document.addEventListener('visibilitychange', touch);
  }

  /** How long the picture stays right, ms: 0 while that is unknown. Nothing in it moves by more than a quarter pixel. `own`: as in
   *  sweeps(). */
  until(now: number, moving: boolean, rate: number, own = 0) {
    if (moving) this.touched = now;
    if (now - this.touched < SETTLED) {
      this.twinkling = true;
      return 0;
    }
    if (!this.asking && now - this.asked >= LONGEST) {
      this.asking = true;
      this.asked = now;
      void this.renderer
        .twinkles()
        .then(
          (seen) => (this.twinkling = seen),
          () => (this.twinkling = true),
        )
        .finally(() => (this.asking = false));
    }
    // Stars that come out do so evenly. That is no motion, for which the work between the frames would begin anew.
    if (this.twinkling || this.renderer.preparing || this.renderer.stars.easing) return 0;
    const speed = Math.max(TURN, own) * Math.max(Math.abs(rate), 1e-9);
    return Math.min(LONGEST, (0.25 * this.renderer.view.pixelAngle) / speed);
  }
}
