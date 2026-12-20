// The camera and the tape of time under the hand, the diagnostics of the meter, and the renderer's side of the settings. The panel that
// shows and changes them is src/app/panel.tsx.
import { effect, peek, read, set } from 'reflex-quant';
import { horizontal } from '../astro/earth.ts';
import type { Sky } from '../astro/sky.ts';
import { DEG, type Vec3 } from '../astro/vec.ts';
import { placePhysicsOffThread } from '../render/atmosphere.ts';
import { moonDisplayRadius } from '../render/display.ts';
import type { RenderState } from '../render/frame.ts';
import { centrePixelAngle, MIN_FOV, STAR_FOV } from '../render/projection.ts';
import type { Place } from '../render/state.ts';
import { Gesture } from './gesture.ts';
import { placeAt } from './places.ts';
import { $, jumps, second, state } from './settings.ts';
import { opened, readings, readingsAsked, reconstructed, useCamera } from './shown.ts';
import { Tape, TapeView, within } from './tape.ts';
import { Zone, zoneAt } from './zone.ts';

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

  /** `place`: what the renderer stands at now. */
  constructor(
    private readonly renderer: RenderState,
    place: Place,
  ) {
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
    // Another place brings its clock.
    effect(() => {
      const { site } = state.place,
        preset = placeAt(site);
      if (preset) {
        state.zone = new Zone(preset.zone);
        return;
      }
      let wanted = true;
      void zoneAt(site.latitude, site.longitude).then((zone) => {
        if (wanted) state.zone = zone;
      });
      return () => {
        wanted = false;
      };
    });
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
    let applied = place;
    effect(() => {
      // A snapshot: the physics comes from a worker, and is applied only if nothing changed meanwhile.
      const next: Place = { ...state.place };
      if (next.site === applied.site && next.atmosphere === applied.atmosphere) return;
      let wanted = true;
      const timer = setTimeout(
        () => {
          void placePhysicsOffThread(next)
            .catch(() => undefined)
            .then((physics) => {
              if (!wanted) return;
              applied = next;
              renderer.setPlace(next, physics);
            });
          // The air comes from sliders: wait for them to rest.
        },
        next.site === applied.site ? 250 : 0,
      );
      return () => {
        wanted = false;
        clearTimeout(timer);
      };
    });
  }

  /** The time followed a hand: a motion, through which the labels stay by the last sample. */
  private scrubbed() {
    this.renderer.readapt(true);
    this.motionUntil = performance.now() + MOTION;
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
    const sample = (e: PointerEvent) => ({ x: e.clientX, y: e.clientY, time: e.timeStamp });
    const moving = () => {
      this.motionUntil = performance.now() + MOTION;
    };
    // A finger enters as it touches and leaves as it lifts; a drag that goes outside is still inside.
    let over = false,
      focused = false;
    const hold = () => this.tapeView.hold(over || focused);
    tape.addEventListener('pointerenter', () => {
      over = true;
      hold();
    });
    tape.addEventListener('pointerleave', () => {
      over = false;
      hold();
    });
    this.day.addEventListener('focus', () => {
      focused = this.day.matches(':focus-visible');
      hold();
    });
    this.day.addEventListener('blur', () => {
      focused = false;
      hold();
    });
    tape.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !this.tape.press(e.pointerId, sample(e), e.pointerType === 'touch')) return;
      tape.setPointerCapture(e.pointerId);
    });
    tape.addEventListener('pointermove', (e) => {
      const all = e.getCoalescedEvents?.() ?? [];
      if (this.tape.move(e.pointerId, (all.length ? all : [e]).map(sample))) moving();
    });
    tape.addEventListener('pointerup', (e) => {
      this.tape.release(e.pointerId, e.timeStamp);
      if (this.tape.active) moving();
    });
    for (const type of ['pointercancel', 'lostpointercapture'] as const)
      tape.addEventListener(type, (e) => this.tape.release(e.pointerId, e.timeStamp, true));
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
    // Both canvases cover the viewport, with their origin at (0, 0). clientX/Y
    // stay in that coordinate system even when a captured pointer leaves the sky.
    const sample = (e: PointerEvent) => ({ x: e.clientX, y: e.clientY, time: e.timeStamp });
    const { gesture } = this;
    const moving = () => {
      this.motionUntil = performance.now() + MOTION;
    };
    canvas.addEventListener('pointerdown', (e) => {
      // A touch that stops the sky chooses nothing in it (src/app/finder.ts).
      if (gesture.gliding) e.preventDefault();
      if (e.button !== 0 || !gesture.press(e.pointerId, sample(e), e.pointerType === 'touch')) return;
      canvas.setPointerCapture(e.pointerId);
      useCamera();
    });
    canvas.addEventListener('pointerup', (e) => {
      gesture.release(e.pointerId, e.timeStamp);
      if (gesture.active) moving();
    });
    for (const type of ['pointercancel', 'lostpointercapture'] as const)
      canvas.addEventListener(type, (e) => gesture.release(e.pointerId, e.timeStamp, true));
    canvas.addEventListener('pointermove', (e) => {
      // Browsers send one event a frame. The samples between tell the speed (they need a secure context).
      const all = e.getCoalescedEvents?.() ?? [];
      if (gesture.move(e.pointerId, (all.length ? all : [e]).map(sample))) moving();
    });
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        useCamera();
        // The delta is read before its unit: then Firefox gives pixels as well.
        const { deltaY } = e;
        gesture.wheel(e.clientX, e.clientY, deltaY, e.deltaMode, e.timeStamp);
        moving();
      },
      { passive: false },
    );
  }

  /** Set the time to where the finger on the tape has it in the frame of `now`. */
  moveTime(now: number) {
    const before = state.utcMs;
    this.tape.step(now);
    if (state.utcMs !== before) this.scrubbed();
  }

  /** Turn the view to where the fingers and the wheel have it in the frame of `now`. */
  move(now: number) {
    this.gesture.step(now);
    if (this.gesture.active) this.motionUntil = now + MOTION;
  }

  update(sky: Sky, now: number) {
    set(second, Math.floor(state.utcMs / 1000));
    this.tapeView.draw(state.utcMs, state.zone, state.view, state.place.site);
    const { central } = this.renderer.points.starDiscs;
    set(reconstructed, !!central && central.r >= RECONSTRUCTED);

    // Labels use the same meter as the diagnostics. Never queue readbacks
    // behind a busy GPU, or let an old sample overwrite a later seek.
    const diagnostics = (import.meta.env.DEV && !!this.captureReadout) || peek(opened) === 'settings';
    if ((!state.labels && !diagnostics) || this.reading || now - this.lastReadout < 250) return;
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
          // The next sample is due in a moment, or the device is lost (src/app/recover.ts).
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
    const moonPixels = (2 * moonDisplayRadius(sky, fov, cssHeight)) / centrePixelAngle(fov, canvas.height);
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
