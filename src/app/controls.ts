// The camera under the pointer, the diagnostics of the meter, and the renderer's side of the settings. The panel that
// shows and changes them is src/app/panel.tsx.
import { effect, peek, read, set } from 'reflex-quant';
import { horizontal } from '../astro/earth.ts';
import type { Sky } from '../astro/sky.ts';
import { DEG, type Vec3 } from '../astro/vec.ts';
import { placePhysicsOffThread } from '../render/atmosphere.ts';
import { moonDisplayRadius } from '../render/display.ts';
import type { RenderState } from '../render/frame.ts';
import { centrePixelAngle, unproject } from '../render/projection.ts';
import type { Place } from '../render/state.ts';
import { jumps, MAX_FOV, MIN_FOV, second, STAR_FOV, state } from './settings.ts';
import { opened, readings, readingsAsked, reconstructed, useCamera } from './shown.ts';

/** Radius in pixels from which a star shows the surface made up for it. */
const RECONSTRUCTED = 6;

export class Controls {
  motionUntil = -Infinity;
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
  constructor(private readonly renderer: RenderState, place: Place) {
    this.bindPointer(renderer.surface.canvas);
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
      const timer = setTimeout(() => {
        void placePhysicsOffThread(next)
          .catch(() => undefined)
          .then((physics) => {
            if (!wanted) return;
            applied = next;
            renderer.setPlace(next, physics);
          });
        // The air comes from sliders: wait for them to rest.
      }, next.site === applied.site ? 250 : 0);
      return () => {
        wanted = false;
        clearTimeout(timer);
      };
    });
  }

  private bindPointer(canvas: HTMLCanvasElement) {
    // Both canvases cover the viewport, with their origin at (0, 0). clientX/Y
    // stay in that coordinate system even when a captured pointer leaves the sky.
    const { surface } = this.renderer;
    const point = (e: PointerEvent | WheelEvent) => ({ x: e.clientX, y: e.clientY });
    const zoom = (factor: number) => {
      // On a star the view goes down to a small part of its disc, and never jumps back when the star leaves it.
      const star = this.renderer.points.starDiscs.central,
        { fov } = state.view;
      const least = star ? Math.min(MIN_FOV * DEG, Math.max(STAR_FOV * DEG, star.angularRadius / 10)) : MIN_FOV * DEG;
      state.view.fov = Math.min(MAX_FOV * DEG, Math.max(Math.min(least, fov), fov * factor));
    };
    const fingers = new Map<number, { x: number; y: number }>();
    const gesture = () => {
      const [a, b] = fingers.values();
      if (!a || !b) return;
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
    };
    let anchor: Vec3;
    let distance = 0;
    const grab = () => {
      const pinch = gesture();
      const p = pinch ?? fingers.values().next().value;
      if (p) anchor = unproject(p.x, p.y, state.view, surface.cssWidth, surface.cssHeight);
      distance = pinch?.distance ?? 0;
    };
    canvas.addEventListener('pointerdown', (e) => {
      if (fingers.size >= 2 || e.button !== 0) return;
      fingers.set(e.pointerId, point(e));
      canvas.setPointerCapture(e.pointerId);
      grab();
      useCamera();
    });
    canvas.addEventListener('lostpointercapture', (e) => {
      if (fingers.delete(e.pointerId)) grab();
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!fingers.has(e.pointerId)) return;
      const p = point(e);
      fingers.set(e.pointerId, p);
      const pinch = gesture();
      if (pinch) {
        zoom(distance / pinch.distance);
        distance = pinch.distance;
      }
      const { x, y } = pinch ?? p;
      this.motionUntil = performance.now() + 225;
      keepUnder(anchor, x, y, surface);
    });
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        useCamera();
        const { x, y } = point(e);
        const dir = unproject(x, y, state.view, surface.cssWidth, surface.cssHeight);
        zoom(Math.exp(e.deltaY * 0.0015));
        this.motionUntil = performance.now() + 225;
        keepUnder(dir, x, y, surface);
      },
      { passive: false },
    );
  }

  update(sky: Sky, now: number) {
    set(second, Math.floor(state.utcMs / 1000));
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
      .then((a) => {
        if (revision !== this.revision) return;
        this.sampledVersion = version;
        this.adaptation = a;
        if (diagnostics) this.report(sky, a);
      })
      .finally(() => {
        this.reading = false;
      });
  }

  private report(sky: Sky, a: Float32Array) {
    const el = (d: Vec3) =>
      (horizontal(this.renderer.apparent(d, state.options.refraction)).elevation / DEG).toFixed(2) + '°';
    const { canvas, cssHeight } = this.renderer.surface, { azimuth, elevation, fov } = state.view;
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

/** Turn the view so that a direction appears at a pixel (two fixed-point steps are exact to sub-pixel). */
function keepUnder(dir: Vec3, x: number, y: number, surface: { cssWidth: number; cssHeight: number }) {
  for (let i = 0; i < 3; i++) {
    const now = unproject(x, y, state.view, surface.cssWidth, surface.cssHeight);
    const a = horizontal(dir),
      b = horizontal(now);
    let dAz = a.azimuth - b.azimuth;
    if (dAz > Math.PI) dAz -= 2 * Math.PI;
    if (dAz < -Math.PI) dAz += 2 * Math.PI;
    state.view.azimuth = (state.view.azimuth + dAz + 2 * Math.PI) % (2 * Math.PI);
    state.view.elevation = Math.max(
      -89.9 * DEG,
      Math.min(89.9 * DEG, state.view.elevation + a.elevation - b.elevation),
    );
  }
}
