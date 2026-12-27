// Time as a tape under a needle: it stays under the finger that drags it, goes on when it is thrown, and stops at a
// touch, by the rules of the sky (src/app/input/gesture.ts). Midnight is a mark on it like any other.
import type { Site } from '../../astro/earth.ts';
import { DEG } from '../../astro/vec.ts';
import type { View } from '../../render/projection.ts';
import { Attention } from './attention.ts';
import { ACCENT, DEGREE, drawCompass, type Looking } from './compass.ts';
import { Daylight } from './daylight.ts';
import type { Zone } from '../places/zone.ts';
import { END, GLIDE, SLOWEST, shownSample, speed, track, type Finger, type Sample } from '../input/gesture.ts';

const MINUTE = 60_000,
  HOUR = 60 * MINUTE,
  DAY = 24 * HOUR;
/** Time in one CSS pixel: an hour is 60 of them, and a pixel turns the sky by a quarter of a degree. */
export const SCALE = MINUTE;
/** The years of the ephemeris. */
const FIRST = Date.UTC(1900, 0, 1),
  LAST = Date.UTC(2100, 0, 1) - 1000;
/** The fastest throw, CSS px per ms: 13 hours. */
const FASTEST = 2.5;

/** How fast the time runs, when it is neither still nor the clock's own. */
export function speedText(rate: number) {
  if (rate === 0 || rate === 1) return '';
  const hours = Math.abs(rate) >= 3600,
    size = Number((Math.abs(rate) / (hours ? 3600 : 1)).toFixed(1));
  return `${rate < 0 ? '−' : ''}${size}${hours ? 'h/s' : '×'}`;
}
/** Whether the sky is the one over the place now: the time of the clock, to the minute that is shown, and at its speed. */
export const isNow = (utcMs: number, rate: number, now: number) => rate === 1 && Math.abs(utcMs - now) < MINUTE;

export const within = (utcMs: number) => Math.min(LAST, Math.max(FIRST, utcMs));

export class Tape {
  private finger?: Finger & { id: number; utcMs: number };
  private moved = false;
  private glide?: { start: number; speed: number; from: number; seen: number };

  /** `calm` is whether the user asks for less motion: then time goes no further than the finger. */
  constructor(
    private readonly state: { utcMs: number; rate: number },
    private readonly calm: () => boolean,
  ) {}

  /** Whether the next frame has another time. */
  get active() {
    return this.moved || !!this.glide;
  }

  press(id: number, sample: Sample, touch: boolean) {
    if (this.finger) return false;
    this.glide = undefined;
    this.finger = { id, samples: [sample], touch, from: sample, dragged: false, utcMs: this.state.utcMs };
    return true;
  }

  move(id: number, samples: readonly Sample[]) {
    const { finger } = this;
    if (finger?.id !== id || !samples.length) return false;
    const held = finger.dragged;
    track(finger, samples);
    if (!finger.dragged) return false;
    if (!held) {
      // Time stands still from here on, and is taken where it is now: until now the finger may only have tapped.
      this.state.rate = 0;
      finger.from = finger.samples.at(-1)!;
      finger.utcMs = this.state.utcMs;
    }
    return (this.moved = true);
  }

  /** The finger is lifted, or taken away by the system: then it did not throw the tape. */
  release(id: number, time: number, taken = false) {
    const { finger } = this;
    if (finger?.id !== id) return;
    if (this.moved) this.place(finger, finger.samples.at(-1)!);
    this.moved = false;
    this.finger = undefined;
    if (!finger.dragged || taken || this.calm()) return;
    const fast = Math.max(-FASTEST, Math.min(FASTEST, speed(finger.samples, time)[0]));
    if (Math.abs(fast) < SLOWEST) return;
    const from = this.state.utcMs;
    this.glide = { start: time, speed: fast, from, seen: from };
  }

  /** Another way to turn it, in CSS px: a wheel, a trackpad or a key. */
  nudge(pixels: number) {
    this.glide = undefined;
    if (this.finger) return;
    this.state.rate = 0;
    this.state.utcMs = within(this.state.utcMs + pixels * SCALE);
  }

  /** Move time to where it is in the frame of `now`. */
  step(now: number) {
    const { finger, glide, state } = this;
    if (finger && this.moved) {
      this.place(finger, shownSample(finger, now));
      // A prediction is corrected on a later frame, at the last sample.
      this.moved = finger.touch && now - finger.age! <= finger.samples.at(-1)!.time + 20;
    } else if (glide) {
      // Something else set the time.
      if (state.utcMs !== glide.seen || state.rate) {
        this.glide = undefined;
        return;
      }
      const left = Math.exp(-Math.max(0, now - glide.start) / GLIDE);
      state.utcMs = glide.seen = within(glide.from - glide.speed * GLIDE * (1 - left) * SCALE);
      if (Math.abs(glide.speed) * left < END) this.glide = undefined;
    }
  }

  private place(finger: NonNullable<typeof this.finger>, { x }: Sample) {
    this.state.utcMs = within(finger.utcMs - (x - finger.from.x) * SCALE);
  }
}

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Milliseconds in which the whole tape is shown at first. */
const INTRO = 4000;

/**
 * Draws the tape: a mark each ten minutes, the hours with their names, the days with their dates, in gold where the Sun
 * rises or sets and in faint blue where the astronomical twilight begins or ends; under it, the
 * compass. The hours are there while the time moves or a hand is on them, the compass while either moves, and the field of
 * view while it changes.
 */
export class TapeView {
  private readonly ctx: CanvasRenderingContext2D;
  private width = 0;
  private height = 0;
  /** What is on the canvas, as far as it can be seen there; `at` is NaN while nothing is. */
  private readonly drawn = {
    at: NaN,
    azimuth: 0,
    elevation: 0,
    fov: 0,
    wide: 0,
    hours: 0,
    sides: 0,
    ratio: 0,
    zone: '',
    site: undefined as Site | undefined,
  };
  /** Time that runs by itself moves the tape by a pixel a minute. */
  private readonly time = new Attention(0.5, Infinity, INTRO);
  /** Nor is the turn of the sky, which the view may follow, a turn of the view. */
  private readonly view = new Attention(0.5, 360, INTRO);
  private readonly tilt = new Attention(0.5);
  /** Of the field of view in octaves. */
  private readonly zoom = new Attention(0.05);
  private readonly daylight = new Daylight();
  /** The line at rest, for a canvas of this width. */
  private rest?: CanvasGradient;
  private restWidth = 0;
  private held = false;
  private fading = 0;
  /** What it was last asked to show: values of its own, as the time and the view go on. */
  private utcMs = 0;
  private zone?: Zone;
  private site?: Site;
  private readonly looking: Looking = { azimuth: 0, elevation: 0, fov: 1 };
  private readonly again = () => this.show();

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
    new ResizeObserver(([entry]) => {
      this.width = entry!.contentRect.width;
      this.height = entry!.contentRect.height;
      this.drawn.at = NaN;
      this.show();
    }).observe(canvas);
  }

  /** A hand or the keyboard is on the tape. */
  hold(held: boolean) {
    this.held = held;
    this.show();
  }

  draw(utcMs: number, zone: Zone, view: View, site: Site) {
    this.utcMs = utcMs;
    this.zone = zone;
    this.site = site;
    this.looking.azimuth = view.azimuth / DEG;
    this.looking.elevation = view.elevation / DEG;
    this.looking.fov = view.fov / DEG;
    this.show();
  }

  private show() {
    const { ctx, canvas, width, height, time, view, tilt, zoom, utcMs, zone, site, looking, drawn } = this;
    if (!zone || !site) return;
    const ratio = window.devicePixelRatio || 1;
    const now = performance.now();
    const { azimuth, elevation, fov } = looking,
      hours = time.step(utcMs / SCALE, now, this.held);
    const sides = Math.max(hours, view.step(azimuth, now), tilt.step(elevation, now)),
      wide = zoom.step(Math.log2(fov), now);
    // The sky may rest while the tape still fades: it has frames of its own.
    cancelAnimationFrame(this.fading);
    if (time.active || view.active || tilt.active || zoom.active) this.fading = requestAnimationFrame(this.again);
    // Time does not move by less than a pixel of the display, nor the compass by less than a quarter of one.
    const at = Math.round((utcMs / SCALE) * ratio);
    const side = Math.round(azimuth * DEGREE * ratio * 4),
      up = Math.round(elevation),
      across = wide && fov;
    if (
      !width ||
      (drawn.at === at &&
        drawn.azimuth === side &&
        drawn.elevation === up &&
        drawn.fov === across &&
        drawn.wide === wide &&
        drawn.hours === hours &&
        drawn.sides === sides &&
        drawn.ratio === ratio &&
        drawn.zone === zone.name &&
        drawn.site === site)
    )
      return;
    drawn.at = at;
    drawn.azimuth = side;
    drawn.elevation = up;
    drawn.fov = across;
    drawn.wide = wide;
    drawn.hours = hours;
    drawn.sides = sides;
    drawn.ratio = ratio;
    drawn.zone = zone.name;
    drawn.site = site;
    const w = Math.round(width * ratio),
      h = Math.round(height * ratio);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.font = `${10 * ratio}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    const line = Math.max(1, Math.round(ratio)),
      middle = Math.round(w / 2);
    // The hours and their marks take 22 px, the compass under them 16, in the middle of the height.
    const foot = Math.round(((height + 5) / 2) * ratio);
    if (hours < 1) {
      // At rest, a line with a needle.
      if (!this.rest || this.restWidth !== w) {
        const rest = (this.rest = ctx.createLinearGradient(0, 0, w, 0));
        this.restWidth = w;
        for (const [stop, alpha] of [
          [0, 0],
          [0.3, 1],
          [0.7, 1],
          [1, 0],
        ] as const)
          rest.addColorStop(stop, `rgb(238 237 232 / ${alpha})`);
      }
      ctx.globalAlpha = 0.32 * (1 - hours);
      ctx.fillStyle = this.rest;
      ctx.fillRect(0, foot + Math.round(2.5 * ratio) - (line >> 1), w, line);
    }
    if (hours > 0) this.hours(utcMs, zone, site, hours, at, middle, foot, line, ratio);
    ctx.globalAlpha = 1;
    ctx.fillStyle = ACCENT;
    ctx.fillRect(middle - line, foot - 11 * ratio, 2 * line, 14 * ratio);
    drawCompass(ctx, looking, sides, wide, middle, foot + 2.5 * ratio, ratio);
  }

  /** The marks of the local clock and of the Sun, `hours` of them. */
  private hours(
    utcMs: number,
    zone: Zone,
    site: Site,
    hours: number,
    at: number,
    middle: number,
    foot: number,
    line: number,
    ratio: number,
  ) {
    const { ctx } = this,
      step = 10 * MINUTE,
      reach = (this.width / 2 + 40) * SCALE;
    // Even marks of the local clock.
    const offset = zone.offset(utcMs);
    // Faint towards the ends, so that the tape has none.
    const fade = (x: number) => hours * Math.min(1, 3 * (1 - Math.abs(x - middle) / middle));
    for (let t = Math.ceil((utcMs - reach + offset) / step) * step - offset; t <= utcMs + reach; t += step) {
      const x = middle + Math.round((t / SCALE) * ratio) - at,
        local = zone.local(t);
      const hour = local % HOUR === 0,
        day = local % DAY === 0;
      const alpha = fade(x);
      if (alpha <= 0) continue;
      ctx.globalAlpha = alpha * (day ? 1 : hour ? 0.75 : 0.3);
      ctx.fillStyle = day ? '#d8c79a' : '#eeede8';
      const length = Math.round((hour ? 8 : 4) * ratio);
      ctx.fillRect(x - (line >> 1), foot - length, line, length);
      if (!hour) continue;
      const date = new Date(local);
      ctx.fillText(
        day ? `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}` : String(date.getUTCHours()).padStart(2, '0'),
        x,
        foot - 14 * ratio,
      );
    }
    for (const { utcMs: t, of } of this.daylight.between(utcMs - reach, utcMs + reach, site)) {
      const x = middle + Math.round((t / SCALE) * ratio) - at,
        sun = of === 'sun';
      ctx.globalAlpha = Math.max(0, fade(x)) * (sun ? 1 : 0.6);
      ctx.fillStyle = sun ? '#ffc94d' : '#7fa8ff';
      ctx.fillRect(x - (line >> 1), foot - Math.round(11 * ratio), line, Math.round(11 * ratio));
    }
  }
}
