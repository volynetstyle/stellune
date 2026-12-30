// How the sky follows a finger, a mouse or a wheel. The handlers (src/app/input/controls.ts) only record what happened. The
// view moves once for each frame drawn, as late as possible and by the time of that frame, so that the motion is the
// same at every rate of events and of frames.
//
// - The point that was taken stays under the finger, exactly (aim).
// - A touch screen samples the finger on its own clock, so the last sample is older in one frame than in the next. Every
//   frame shows where the finger was that long ago on average: the motion is even and no later than it was. That is
//   between two samples, or shortly past the last, within the limits of Android (libs/input/Resampler.cpp) and Chrome
//   (ui/base/prediction/linear_resampling.cc). They take 5 ms for the average. A page gets its events later, by a time
//   that depends on the browser. A mouse is not resampled: the sky has to stay with the cursor on the screen.
// - A sky let go in motion slows down exponentially, as lists do on phones. The speed is fitted to the last tenth of a
//   second, and a finger that rested before it was lifted leaves the sky at rest (libs/input/VelocityTracker.cpp).
// - The steps of a mouse wheel are spread over a few frames. A trackpad sends small steps of its own.
import { DEG, type Vec3 } from '../../astro/vec.ts';
import { MAX_FOV, MIN_FOV, unproject, type View } from '../../render/projection.ts';

/** Frames in the average age of the last sample. */
const AGES = 16;
/** Samples closer than this say nothing of the speed between them, and further apart nothing of what comes next, ms. */
const MIN_DELTA = 2;
const MAX_DELTA = 20;
/** The furthest past the last sample, ms, and never by more than half the time between the last two. */
const MAX_PREDICTION = 8;

/** Samples the speed of a release is fitted to, ms. */
const HORIZON = 100;
/** A finger without a sample for this long has stopped, ms. */
const STOPPED = 40;
/** Time constant of the slowing, ms: 95% of the way in a second. */
export const GLIDE = 325;
/** A finger that went no further than this tapped, CSS px. */
export const TAP = 6;
/** Speeds in CSS px per ms: the slowest release that glides, and the glide that ends. */
export const SLOWEST = 0.05;
export const END = 0.01;

/** The zoom of one CSS pixel of scrolling, as a logarithm. */
const WHEEL = 0.0015;
/** Scrolling in lines and in pages, in pixels: one notch is 100 everywhere. */
const UNITS = [1, 100 / 3, 100];
/**
 * The least a notch scrolls, in pixels: 100 of the display's own, which are 33 CSS pixels on a display with three for
 * each. On macOS a notch is the second number at first, and grows with the speed.
 */
const NOTCH = 25;
const MAC_NOTCH = 4.000244140625;
/** Scrolling after a pause this long may come from another device, ms. */
const PAUSE = 400;
/** Time constant of the zoom towards its target, ms: 95% in 180 ms. */
const EASE = 60;
/** A zoom this small moves nothing by a tenth of a pixel. */
const SETTLED = 1e-4;

/** The sky has no roll, and the view stops just short of the zenith. */
const HIGHEST = 89.9 * DEG;
const TURN = 2 * Math.PI;

export interface Sample {
  x: number;
  y: number;
  time: number;
}
export interface Finger {
  samples: Sample[];
  touch: boolean;
  /** Where it was set down, and whether it has left that place. */
  from: Sample;
  dragged: boolean;
  /** The average age of its last sample in the frames so far, ms. */
  age?: number;
}
interface Size {
  cssWidth: number;
  cssHeight: number;
}

const clamp = (x: number, low: number, high: number) => Math.min(high, Math.max(low, x));
/** The same angle between −π and π. */
const wrap = (angle: number) => angle - TURN * Math.round(angle / TURN);

/** The pixel's direction to the right of the camera, and its length and height in the camera's upright plane. */
function pixel(x: number, y: number, fov: number, { cssWidth, cssHeight }: Size) {
  const [right, forward, up] = unproject(x, y, { azimuth: 0, elevation: 0, fov }, cssWidth, cssHeight);
  return { right, length: Math.hypot(forward, up), height: Math.atan2(up, forward) };
}

/** A point of the sky that is held, and whether it was taken on the far side of the zenith or the nadir. */
export interface Grip {
  direction: Vec3;
  over: boolean;
}
export function grip(view: View, x: number, y: number, size: Size): Grip {
  return {
    direction: unproject(x, y, view, size.cssWidth, size.cssHeight),
    over: Math.abs(view.elevation + pixel(x, y, view.fov, size).height) > Math.PI / 2,
  };
}

/** Turn the view so that what is held appears at a pixel, or as near to it as a view without roll can bring it. */
export function aim(view: View, { direction, over }: Grip, x: number, y: number, size: Size) {
  const { right, length, height } = pixel(x, y, view.fov, size);
  // A pixel beside the centre never reaches the zenith, however the view is raised.
  const reach = Math.asin(clamp(direction[2] / length, -1, 1));
  // Two elevations bring the pixel to the right altitude, on each side of the zenith. Keeping to the side on which the
  // point was taken, the finger that comes back brings back the view.
  view.elevation = clamp(wrap((over ? Math.PI - reach : reach) - height), -HIGHEST, HIGHEST);
  const ahead = length * Math.cos(view.elevation + height);
  view.azimuth = (Math.atan2(direction[0], direction[1]) - Math.atan2(right, ahead) + 2 * TURN) % TURN;
}

/** Where a finger was at a time. */
export function resample(samples: readonly Sample[], time: number): Sample {
  const last = samples.at(-1)!;
  let i = samples.length - 1;
  while (i > 0 && samples[i - 1]!.time > time) i--;
  const b = samples[Math.max(i, 1)],
    a = samples[Math.max(i, 1) - 1]!;
  if (!b) return last;
  const delta = b.time - a.time;
  if (delta < MIN_DELTA || time < a.time || (time > b.time && delta > MAX_DELTA)) return time < a.time ? a : last;
  // A finger that sends nothing more has stopped where it was last seen.
  if (time > b.time + MAX_DELTA) return last;
  const at = Math.min(time, b.time + Math.min(delta / 2, MAX_PREDICTION)),
    part = (at - a.time) / delta;
  return { x: a.x + (b.x - a.x) * part, y: a.y + (b.y - a.y) * part, time: at };
}

/** The speed at which a finger was lifted, CSS px per ms: the slope of the least-squares lines through its last samples. */
export function speed(samples: readonly Sample[], released: number): [number, number] {
  const last = samples.at(-1);
  if (!last || released - last.time > STOPPED) return [0, 0];
  const used: Sample[] = [];
  for (let i = samples.length - 1; i >= 0; i--) {
    const s = samples[i]!;
    if (last.time - s.time > HORIZON || (used.length && used.at(-1)!.time - s.time > STOPPED)) break;
    used.push(s);
  }
  const mean = (get: (s: Sample) => number) => used.reduce((sum, s) => sum + get(s), 0) / used.length;
  const t = mean((s) => s.time),
    x = mean((s) => s.x),
    y = mean((s) => s.y);
  const spread = mean((s) => (s.time - t) ** 2);
  if (spread < 1) return [0, 0];
  return [mean((s) => (s.time - t) * (s.x - x)) / spread, mean((s) => (s.time - t) * (s.y - y)) / spread];
}

/** Adds what a finger did since the last event, the newest last. */
export function track(finger: Finger, samples: readonly Sample[]) {
  for (const s of samples) if (!(s.time < finger.samples.at(-1)!.time)) finger.samples.push(s);
  const { x, y, time } = finger.samples.at(-1)!;
  finger.dragged ||= Math.hypot(x - finger.from.x, y - finger.from.y) > TAP;
  // The fit needs no more, even from a mouse that reports a thousand times a second.
  while (finger.samples.length > 2 && finger.samples[1]!.time < time - 2 * HORIZON) finger.samples.shift();
}

/** Where the frame of `now` shows a finger: as long ago as it has been on average. */
export function shownSample(finger: Finger, now: number): Sample {
  const { samples, touch } = finger,
    last = samples.at(-1)!,
    age = now - last.time;
  // A finger that rests does not age.
  finger.age ??= age;
  if (age < finger.age + MAX_DELTA) finger.age += (age - finger.age) / AGES;
  return touch ? resample(samples, now - finger.age) : last;
}

/** Whether the frame of `now` may have shown a finger beyond its last sample, by a guess: a later frame corrects that. */
export const guessed = ({ samples, touch, age }: Finger, now: number) =>
  touch && now - age! <= samples.at(-1)!.time + MAX_DELTA;

export class Gesture {
  private readonly fingers = new Map<number, Finger>();
  /** What the fingers hold, how far apart two of them were, and whether they moved since the last frame. */
  private anchor?: Grip;
  private distance = 0;
  private moved = false;
  private glide?: { start: number; speed: number; azimuth: number; elevation: number; from: View; seen: View };
  private zoom = { left: 0, x: 0, y: 0, notches: false, scrolled: -Infinity, stepped: NaN };

  /** `calm` is whether the user asks for less motion: then nothing moves that a finger does not move. */
  constructor(
    private readonly state: { view: View },
    private readonly size: Size,
    private readonly calm: () => boolean,
    /** The deepest field the zoom may go to now, radians. */
    private readonly deepest: () => number = () => MIN_FOV * DEG,
  ) {}

  /** A view deeper than that stays as it is: it does not jump back when the star it was on leaves it. */
  private get least() {
    return Math.min(this.deepest(), this.view.fov);
  }

  private get view() {
    return this.state.view;
  }

  /** Whether the next frame moves the sky. */
  get active() {
    return this.moved || !!this.glide || this.zoom.left !== 0;
  }

  /** Whether the sky goes on by itself after it was let go. */
  get gliding() {
    return !!this.glide;
  }

  press(id: number, sample: Sample, touch: boolean) {
    if (this.fingers.size >= 2) return false;
    this.place();
    this.glide = undefined;
    this.zoom.left = 0;
    this.zoom.stepped = NaN;
    this.fingers.set(id, { samples: [sample], touch, from: sample, dragged: false });
    this.grab();
    return true;
  }

  /** All the samples since the last event, the newest last. */
  move(id: number, samples: readonly Sample[]) {
    const finger = this.fingers.get(id);
    if (!finger || !samples.length) return false;
    track(finger, samples);
    this.moved = true;
    return true;
  }

  /** The finger is lifted, or taken away by the system: then it did not throw the sky. */
  release(id: number, time: number, taken = false) {
    const finger = this.fingers.get(id);
    if (!finger) return;
    // The last event may have no frame of its own.
    this.place();
    this.fingers.delete(id);
    if (!this.fingers.size && finger.dragged && !taken && !this.calm()) this.launch(finger, time);
    this.grab();
  }

  wheel(x: number, y: number, deltaY: number, deltaMode: number, time: number) {
    const { zoom, view } = this,
      pixels = deltaY * (UNITS[deltaMode] ?? 1);
    if (!pixels) return;
    this.glide = undefined;
    // The first step tells the device: a swipe on a trackpad begins with a small one.
    if (time - zoom.scrolled > PAUSE) zoom.notches = Math.abs(pixels) >= NOTCH || pixels % MAC_NOTCH === 0;
    zoom.scrolled = time;
    const left = zoom.left + pixels * WHEEL;
    Object.assign(zoom, {
      x,
      y,
      left: clamp(left, Math.log(this.least / view.fov), Math.log((MAX_FOV * DEG) / view.fov)),
    });
  }

  /** Move the view to where it is in the frame of `now`. */
  step(now: number) {
    const { zoom } = this;
    if (zoom.left) {
      // The first frame of an easing is worth one at 60 Hz, however long the wheel waited for it.
      const passed = Number.isNaN(zoom.stepped) ? 1000 / 60 : now - zoom.stepped;
      const part = zoom.notches && !this.calm() ? -Math.expm1(-passed / EASE) : 1;
      const step = Math.abs(zoom.left) < SETTLED ? zoom.left : zoom.left * part;
      zoom.left -= step;
      zoom.stepped = zoom.left ? now : NaN;
      const held = grip(this.view, zoom.x, zoom.y, this.size);
      this.scale(Math.exp(step));
      aim(this.view, held, zoom.x, zoom.y, this.size);
    }
    if (this.moved) this.place(now);
    if (this.glide) this.slide(now);
  }

  private scale(factor: number) {
    this.view.fov = clamp(this.view.fov * factor, this.least, MAX_FOV * DEG);
  }

  /** One finger, or the middle of two and the distance between them. Without a time, where they were last seen. */
  private held(now?: number) {
    const [a, b] = Array.from(this.fingers.values(), (finger) =>
      now === undefined ? finger.samples.at(-1)! : shownSample(finger, now),
    );
    if (!a || !b) return a && { x: a.x, y: a.y, distance: 0 };
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
  }

  private grab() {
    const held = this.held();
    this.anchor = held && grip(this.view, held.x, held.y, this.size);
    this.distance = held?.distance ?? 0;
    this.moved = false;
    // A speed is measured with the same fingers throughout.
    for (const finger of this.fingers.values()) finger.samples.splice(0, finger.samples.length - 1);
  }

  private place(now?: number) {
    if (!this.moved || !this.anchor) return;
    const held = this.held(now)!;
    if (held.distance) {
      this.scale(this.distance / held.distance);
      this.distance = held.distance;
    }
    aim(this.view, this.anchor, held.x, held.y, this.size);
    this.moved = now !== undefined && [...this.fingers.values()].some((finger) => guessed(finger, now));
  }

  private launch({ samples, age = 0 }: Finger, time: number) {
    let [vx, vy] = speed(samples, time),
      fast = Math.hypot(vx, vy);
    if (fast < SLOWEST || !this.anchor) return;
    // The longest glide is one height of the screen, or half a turn near the zenith.
    const limit = Math.min(1, this.size.cssHeight / GLIDE / fast);
    [vx, vy, fast] = [vx * limit, vy * limit, fast * limit];
    const last = samples.at(-1)!,
      next = { ...this.view },
      step = 0.01;
    aim(next, this.anchor, last.x + (vx / fast) * step, last.y + (vy / fast) * step, this.size);
    const azimuth = (wrap(next.azimuth - this.view.azimuth) / step) * fast;
    this.glide = {
      // From the last sample and as late as before, as if the finger had not been lifted, unless that was too long ago.
      start: Math.max(last.time, time - MAX_DELTA) + age,
      speed: fast,
      azimuth: clamp(azimuth, -Math.PI / GLIDE, Math.PI / GLIDE),
      elevation: ((next.elevation - this.view.elevation) / step) * fast,
      from: { ...this.view },
      seen: { ...this.view },
    };
  }

  private slide(now: number) {
    const { view } = this,
      { start, speed, azimuth, elevation, from, seen } = this.glide!;
    // Something else turned the view: an object to follow, or another scene.
    if (view.azimuth !== seen.azimuth || view.elevation !== seen.elevation || view.fov !== seen.fov) {
      this.glide = undefined;
      return;
    }
    // The last sample may lie ahead of what the frames have shown.
    const left = Math.exp(-(now - start) / GLIDE),
      way = GLIDE * (1 - left);
    view.azimuth = seen.azimuth = (((from.azimuth + azimuth * way) % TURN) + TURN) % TURN;
    view.elevation = seen.elevation = clamp(from.elevation + elevation * way, -HIGHEST, HIGHEST);
    if (speed * left < END) this.glide = undefined;
  }
}
