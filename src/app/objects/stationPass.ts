// The passes of the space station over a place as its card tells them: when it is seen, where, for how long, how bright it may be,
// and its path. What is worked out here is geometry, but for the brightness, which is an estimate (physics/stationLight.ts).
import { horizontal, observerFrame, type Site } from '../../astro/earth.ts';
import type { Ephemeris } from '../../astro/ephemeris.ts';
import type { Orbit } from '../../astro/orbit.ts';
import { passes, type Moment, type Pass } from '../../astro/passes.ts';
import { observeStation } from '../../astro/sky.ts';
import { instant } from '../../astro/time.ts';
import { DEG, type Vec3 } from '../../astro/vec.ts';
import { sunElevation } from '../timeline/daylight.ts';

/** NASA counts a pass from here as well, and trees and houses stand lower. */
export const ABOVE = 10 * DEG;
/** With the Sun lower than this, degrees, a light of its kind stands out from the sky. */
const DARK = -6;
/** One looks for its passes so far at once, ms, and comes back: between two such stretches the picture goes on. */
const STRETCH = 4 * 3_600_000;
/** Between two points of a path, ms: whole minutes are among them. */
const STEP = 5000;
/** The path goes on to the horizon that the air lifts. */
const LOWEST = Math.sin(-DEG);

export interface StationPass {
  /** Over 10°, as far as the way is known. */
  readonly from: Moment;
  readonly highest: Moment;
  readonly to: Moment;
  /** While the Sun shines on it and has set here: the longest such stretch. */
  readonly seen?: {
    readonly from: Moment;
    readonly to: Moment;
    /** Whether it comes out of the shadow of the Earth, and goes into it, instead of over and under 10°. */
    readonly appears: boolean;
    readonly fades: boolean;
    /** The brightest that it may be, V outside the air: an estimate. */
    readonly magnitude: number;
  };
  /** Why it is not. */
  readonly unseen?: 'by day' | 'in the shadow';
  /** How old the forecast is by then, ms. */
  readonly age: number;
}
export interface Step {
  readonly utcMs: number;
  /** Airless, ENU. */
  readonly direction: Vec3;
  readonly lit: boolean;
}

export interface Watch {
  readonly orbit: Orbit;
  /** With the chunks for all of the time resident. */
  readonly ephemeris: Ephemeris;
  readonly site: Site;
  readonly dut1: number;
}

function look({ orbit, ephemeris, site, dut1 }: Watch, utcMs: number) {
  const t = instant(utcMs, dut1),
    station = observeStation(orbit, ephemeris.chunk(t.tdbSec), observerFrame(site, t, { dut1 }), t);
  return station && { station, t };
}
function momentAt(watch: Watch, utcMs: number): Moment | undefined {
  const at = look(watch, utcMs)?.station;
  return at && { utcMs, ...horizontal(at.direction), distanceKm: at.distanceKm };
}

/** What is told of a pass. */
export function tell(watch: Watch, pass: Pass): StationPass | undefined {
  const { highest, rise, set, sunlit } = pass;
  // Cut off where the way is not known: it ends with the last stretch that is.
  const from = rise ?? highest,
    to = set ?? highest;
  const at = look(watch, highest.utcMs);
  if (!at) return undefined;
  const told = { from, highest, to, age: Math.max(0, at.t.ttSec - at.station.published) * 1000 };
  if (sunElevation(highest.utcMs, watch.site) > DARK) return { ...told, unseen: 'by day' };
  const stretch = [...sunlit].sort((a, b) => b[1] - b[0] - (a[1] - a[0]))[0];
  if (!stretch) return { ...told, unseen: 'in the shadow' };
  const [begins, ends] = stretch,
    first = momentAt(watch, begins),
    last = momentAt(watch, ends);
  if (!first || !last) return undefined;
  let magnitude = Infinity;
  for (let t = begins; t <= ends; t += STEP)
    magnitude = Math.min(magnitude, look(watch, t)?.station.magnitude ?? Infinity);
  return {
    ...told,
    seen: {
      from: first,
      to: last,
      // The crossings are found to a millisecond.
      appears: begins - from.utcMs > 1000,
      fades: to.utcMs - ends > 1000,
      magnitude,
    },
  };
}

/** The passes from one time on to another, UTC ms, until `most` of them are seen. `pause` lets the page go on meanwhile. */
export async function findPasses(
  watch: Watch,
  from: number,
  until: number,
  most: number,
  pause: () => Promise<void>,
): Promise<StationPass[]> {
  const found: StationPass[] = [];
  for (let at = from, seen = 0; at < until && seen < most; ) {
    const end = Math.min(until, at + STRETCH),
      { orbit, ephemeris, site, dut1 } = watch,
      here = passes({ orbit, ephemeris, site, eop: { dut1 }, above: ABOVE }, at, end);
    let next = end;
    // One that goes on past the end is taken whole with what follows, if anything does.
    const last = here.at(-1);
    if (last?.rise && !last.set && end < until && last.rise.utcMs - 1000 > at) {
      here.pop();
      next = last.rise.utcMs - 1000;
    }
    for (const pass of here) {
      const told = tell(watch, pass);
      if (!told) continue;
      found.push(told);
      if (told.seen) seen++;
    }
    at = next;
    await pause();
  }
  return found;
}

/** Its path over the whole sky in a pass. */
export function pathOf(watch: Watch, { highest }: StationPass): Step[] {
  const middle = STEP * Math.round(highest.utcMs / STEP),
    steps: Step[] = [];
  const add = (utcMs: number, put: (step: Step) => void) => {
    const at = look(watch, utcMs)?.station;
    if (!at || at.direction[2] < LOWEST) return false;
    put({ utcMs, direction: at.direction, lit: at.magnitude !== undefined });
    return true;
  };
  for (let t = middle; add(t, (step) => steps.push(step)); ) t += STEP;
  for (let t = middle - STEP; add(t, (step) => steps.unshift(step)); ) t -= STEP;
  return steps;
}

/** The pass that is going on, or else the next that is seen, or else the next. */
export const upcoming = (all: readonly StationPass[], utcMs: number) => {
  // From the horizon to 10° it takes some minutes.
  const left = all.filter(({ to }) => to.utcMs + EDGE > utcMs),
    first = left[0];
  return first && first.from.utcMs - EDGE <= utcMs ? first : (left.find(({ seen }) => seen) ?? first);
};
const EDGE = 150_000;

/** How far off its time it may be, s: nineteen forecasts of twenty are better, by their age in days (spec/satellites.md). */
const AGES: readonly [days: number, seconds: number][] = [
  [2.5, 2],
  [4, 5],
  [6, 15],
  [8.5, 25],
  [12, 60],
];
export const offBy = (age: number) => AGES.find(([days]) => age < days * 86_400_000)?.[1] ?? 120;
