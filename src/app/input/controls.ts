// The camera and the tape of time under the hand, the diagnostics of the meter, and the renderer's side of the settings. The panel that
// shows and changes them is src/app/ui/panel.tsx.
import { latest } from 'quant-dom';
import { effect, peek, read, set } from 'reflex-quant';
import { horizontal } from '../../astro/earth.ts';
import type { Sky } from '../../astro/sky.ts';
import { DEG, type Vec3 } from '../../astro/vec.ts';
import { discScale } from '../../render/display.ts';
import type { RenderState } from '../../render/frame.ts';
import { centrePixelAngle, MIN_FOV, STAR_FOV } from '../../render/projection.ts';
import { Gesture } from './gesture.ts';
import { followHand } from './pointer.ts';
import { sameSpot, START } from '../places/places.ts';
import { $, ground, jumps, second, state } from '../state/settings.ts';
import { opened, readings, readingsAsked, reconstructed, tapeHeld, useCamera } from '../state/shown.ts';
import { Dial } from '../timeline/dial.ts';
import { Glass } from '../timeline/glass.ts';
import { Tape, TapeView, within } from '../timeline/tape.ts';
import { Zone, zoneAt } from '../places/zone.ts';

/** Radius in pixels from which a star shows the surface made up for it. */
const RECONSTRUCTED = 6;
/** The picture keeps the rate of motion this long after it, ms. */
const MOTION = 225;
const calm = matchMedia('(prefers-reduced-motion: reduce)');

export class Controls {
  motionUntil = -Infinity;
  private readonly gesture: Gesture;
  private readonly tape: Tape;
  private readonly tapeView: TapeView;
  private readonly dial = new Dial($('clock'), () => calm.matches);
  private readonly glass = new Glass(document.querySelector<HTMLElement>('.timeline')!);
  private readonly day = $<HTMLInputElement>('day');
  /** Dev server only: stellune.show records the readout for scenes with no labels or open panel. */
  declare captureReadout?: boolean;
  private lastReadout = -Infinity;
  private reading = false;
  private sampledVersion = -1;
  private revision = 0;
  private adaptation?: Float32Array;
  /** The last reading of the eye's state (adapt.wgsl); undefined until the first. */
  get eye() {
    return this.adaptation;
  }

  constructor(private readonly renderer: RenderState) {
    this.gesture = new Gesture(
      state,
      renderer.surface,
      () => calm.matches,
      () => {
        // On a star the view goes down to a small part of its disc.
        const star = renderer.points.starDiscs.central;
        return star ? Math.min(MIN_FOV * DEG, Math.max(STAR_FOV * DEG, star.angularRadius / 10)) : MIN_FOV * DEG;
      },
    );
    this.bindPointer(renderer.surface.canvas);
    this.tape = new Tape(state, () => calm.matches);
    this.tapeView = new TapeView($('tape').querySelector('canvas')!);
    this.bindTape($('tape'));
    effect(() => this.tapeView.hold(read(tapeHeld)));
    // Another place brings its clock.
    latest(
      () => {
        const site = read(ground);
        if (!sameSpot(START, site)) return zoneAt(site.latitude, site.longitude);
        state.zone = new Zone(START.zone);
      },
      (zone) => (state.zone = zone),
    );
    effect(() => {
      read(readingsAsked);
      this.lastReadout = -Infinity;
    });
    // The eye adapts afresh at another time, and an older reading of it says nothing.
    effect(() => {
      read(jumps);
      renderer.readapt();
      this.revision++;
      this.adaptation = undefined;
    });
  }

  /** Something follows a hand, or goes on after it. */
  private readonly moving = () => {
    this.motionUntil = performance.now() + MOTION;
  };

  /** The time followed a hand: a motion, through which the labels stay by the last sample. */
  private scrubbed() {
    this.renderer.readapt();
    this.moving();
  }

  private bindTape(tape: HTMLElement) {
    const { day } = this;
    day.oninput = () => {
      state.rate = 0;
      const midnight = Math.floor(state.zone.local(state.utcMs) / 86400000) * 86400000;
      state.utcMs = within(state.zone.utc(midnight + day.valueAsNumber * 1000));
      this.scrubbed();
    };
    // The keys go through midnight as the tape does: five minutes, an hour.
    day.onkeydown = (e) => {
      const steps: Record<string, number> = {
        ArrowLeft: -5,
        ArrowDown: -5,
        ArrowRight: 5,
        ArrowUp: 5,
        PageDown: -60,
        PageUp: 60,
      };
      const step = steps[e.key];
      if (!step || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      this.tape.nudge(step);
      this.scrubbed();
    };
    followHand(tape, this.tape, this.moving);
    tape.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        if (e.ctrlKey) return;
        const pixels = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        this.tape.nudge((pixels * (e.deltaMode ? 100 / 3 : 1)) / 5);
        this.scrubbed();
      },
      { passive: false },
    );
  }

  private bindPointer(canvas: HTMLCanvasElement) {
    const { gesture } = this;
    canvas.addEventListener('pointerdown', (e) => {
      // A touch that stops the sky chooses nothing in it (src/app/objects/finder.ts).
      if (gesture.gliding) e.preventDefault();
    });
    // What a tap brings up under the finger, a card or the header, is not pressed by the same tap: the browser would send
    // its click to whatever is there by then.
    canvas.addEventListener('touchend', (e) => {
      if (e.cancelable) e.preventDefault();
    });
    followHand(canvas, gesture, this.moving, useCamera);
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        useCamera();
        // The delta is read before its unit: then Firefox gives pixels as well.
        const { deltaY } = e;
        gesture.wheel(e.clientX, e.clientY, deltaY, e.deltaMode, e.timeStamp);
        this.moving();
      },
      { passive: false },
    );
  }

  /** Set the time to where the finger on the tape has it at `now`. Whether that is another. */
  moveTime(now: number) {
    const before = state.utcMs;
    this.tape.step(now);
    if (state.utcMs === before) return false;
    this.scrubbed();
    return true;
  }
  /** The time as it is now, on the tape and the dial. */
  drawTime(now: number) {
    this.tapeView.draw(state.utcMs, state.zone, state.view, peek(ground));
    this.dial.draw(state.utcMs, state.zone, state.rate, peek(jumps), now);
  }

  /** Turn the view to where the fingers and the wheel have it in the frame of `now`. */
  move(now: number) {
    this.gesture.step(now);
    if (this.gesture.active) this.motionUntil = now + MOTION;
  }

  update(sky: Sky, now: number) {
    set(second, Math.floor(state.utcMs / 1000));
    this.drawTime(now);
    this.renderer.look(now);
    this.glass.draw(this.renderer);
    const { central } = this.renderer.points.starDiscs;
    set(reconstructed, !!central && central.r >= RECONSTRUCTED);

    // Labels, and the choice of the faintest stars, use the same meter as the diagnostics. Never queue readbacks
    // behind a busy GPU, or let an old sample overwrite a later seek.
    const diagnostics = (import.meta.env.DEV && !!this.captureReadout) || peek(opened) === 'settings';
    const wanted = state.labels || diagnostics || this.renderer.wonders;
    if (!wanted || this.reading || now - this.lastReadout < 250) return;
    this.lastReadout = now;
    const version = this.renderer.meterVersion;
    if (this.sampledVersion === version && this.adaptation) {
      if (diagnostics) this.report(sky, this.adaptation);
      return;
    }
    this.reading = true;
    const revision = this.revision;
    void this.renderer
      .readAdaptation()
      .then(
        (a) => {
          if (revision !== this.revision) return;
          this.sampledVersion = version;
          this.adaptation = a;
          if (diagnostics) this.report(sky, a);
        },
        (error: Error) => {
          // The next sample is due in a moment, or the device is lost (src/app/runtime/recover.ts).
          console.warn(error.message);
        },
      )
      .finally(() => {
        this.reading = false;
      });
  }

  private report(sky: Sky, a: Float32Array) {
    const el = (d: Vec3) =>
      (horizontal(this.renderer.apparent(d, state.options.refraction)).elevation / DEG).toFixed(2) + '°';
    const { canvas, cssHeight } = this.renderer.surface,
      { azimuth, elevation, fov } = state.view;
    const moonArcmin = ((2 * sky.moon.angularRadius) / DEG) * 60;
    const moonPixels =
      (2 * sky.moon.angularRadius * discScale(sky, fov, cssHeight)) / centrePixelAngle(fov, canvas.height);
    set(readings, {
      sun: el(sky.sun.direction),
      moon: `${el(sky.moon.direction)} · ${(sky.moon.illuminatedFraction * 100).toFixed(1)} % lit`,
      disc: `${moonArcmin.toFixed(1)}′ · ${moonPixels.toFixed(moonPixels < 10 ? 1 : 0)} px`,
      view: `${((azimuth / DEG + 360) % 360).toFixed(1)}° / ${(elevation / DEG).toFixed(1)}° · ${formatField(fov / DEG)}`,
      adapted: `${formatLuminance(a[1]!)} (rods ${formatLuminance(a[2]!)})`,
      vision: a[3]! >= 0.999 ? 'photopic' : a[3]! <= 0.001 ? 'scotopic' : `mesopic m = ${a[3]!.toFixed(2)}`,
    });
  }
}

/** Degrees, or the milliarcseconds of a star's disc. */
function formatField(degrees: number) {
  if (degrees < 0.002) return `${(degrees * 3.6e6).toPrecision(3)} mas`;
  return `${degrees.toFixed(degrees < 0.1 ? 4 : degrees < 5 ? 2 : 1)}°`;
}

function formatLuminance(l: number) {
  if (l >= 100) return `${l.toFixed(0)} cd/m²`;
  if (l >= 0.01) return `${l.toPrecision(3)} cd/m²`;
  return `${l.toExponential(2)} cd/m²`;
}
