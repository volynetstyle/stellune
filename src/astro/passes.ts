// When a satellite passes over a place. It goes around several times a day and by another way each time, so the times of rise
// and set of the sky (src/app/objects/passage.ts) do not hold for it.
//
// Nothing that lasts a second is missed, however flat it goes over the horizon: between two looks there is never more time than
// the satellite would need at its highest speed to come to the height that is asked for. Far below the horizon that is many
// minutes, and close to it seconds.
import {
  EARTH_ROTATION_RAD_S,
  horizontal,
  observerFrame,
  type EarthOrientationParameters,
  type Site,
} from './earth.ts';
import type { Ephemeris } from './ephemeris.ts';
import type { Orbit } from './orbit.ts';
import { sightSatellite, type Sighting } from './satellite.ts';
import { instant } from './time.ts';

/** The times are this exact, ms, and looks are at least so far apart. */
const EXACT = 1,
  LEAST = 1000;
/** Nothing turns faster than this many times the bounds below: they are taken on the nodes of the orbit alone. */
const MARGIN = 1.02;

export interface Moment {
  /** UTC. */
  readonly utcMs: number;
  /** Airless, radians; the azimuth from north toward east. */
  readonly azimuth: number;
  readonly elevation: number;
  readonly distanceKm: number;
}
export interface Pass {
  /** Where it comes over the height that was asked for, and where it goes under it. Missing if that is before or after the time
   *  that was searched. */
  readonly rise?: Moment;
  /** In the time that was searched. */
  readonly highest: Moment;
  readonly set?: Moment;
  /** When more than half of the Sun shines on it, as times from and to, UTC ms. It is not seen in the shadow of the Earth. */
  readonly sunlit: readonly (readonly [from: number, to: number])[];
}

export interface PassSearch {
  readonly orbit: Orbit;
  /** With the chunks for all of the time resident. */
  readonly ephemeris: Ephemeris;
  readonly site: Site;
  readonly eop?: EarthOrientationParameters;
  /** The airless elevation that it has to come over, radians. */
  readonly above: number;
}

/** A value at a time, and for how long, ms, it cannot change its sign. */
interface Look {
  value: number;
  safe: number;
}

/** The times from `from` to `to` at which a value changes its sign, to `exact` ms. */
function changes(look: (utcMs: number) => Look, from: number, to: number, exact = EXACT): number[] {
  const found: number[] = [];
  let t = from,
    { value, safe } = look(t);
  while (t < to) {
    const next = Math.min(to, t + Math.max(safe, LEAST)),
      then = look(next),
      { value: after, safe: on } = then;
    if (after >= 0 !== value >= 0) {
      let a = t,
        b = next;
      while (b - a > exact) {
        const middle = (a + b) / 2;
        if (look(middle).value >= 0 === value >= 0) a = middle;
        else b = middle;
      }
      found.push((a + b) / 2);
    }
    t = next;
    value = after;
    safe = on;
  }
  return found;
}

/** What a search looks at: the satellite as it is seen at a time, in `now`, and its height over the one asked for. */
function looks({ orbit, ephemeris, site, eop = {}, above }: PassSearch) {
  const now: Sighting = { direction: [0, 0, 1], distanceKm: 0, sunHeight: 0 };
  /** The Sun takes as long as all the rest, and only who asks for its height needs it. */
  const sight = (utcMs: number, sun = false) => {
    const t = instant(utcMs, eop.dut1 ?? 0);
    return sightSatellite(orbit, ephemeris.chunk(t.tdbSec), observerFrame(site, t, eop), t, now, sun);
  };
  // Over the turning ground, km/s, and as an angle around the centre of the Earth, which no satellite is closer to than the
  // ground. The limb itself goes up and down by a hundredth of that, which a real height above the ground has to spare.
  const speed = MARGIN * (orbit.fastest + EARTH_ROTATION_RAD_S * orbit.farthest);
  const look = { value: 0, safe: 0 };
  /** Its height above the one asked for. At a distance d, and closer by v every second, it cannot turn by an angle a within
   *  (d / v) (1 − e^−a). */
  const height = (utcMs: number): Look => {
    sight(utcMs);
    const { direction, distanceKm } = now;
    look.value = Math.atan2(direction[2], Math.hypot(direction[0], direction[1])) - above;
    look.safe = 1000 * (distanceKm / speed) * (1 - Math.exp(-Math.abs(look.value)));
    return look;
  };
  return { now, look, sight, height };
}

/** Only the times between which it is above, UTC ms, to a quarter of a second. That takes a fraction of the looks of passes(). */
export function timesAbove(search: PassSearch, from: number, to: number): (readonly [from: number, to: number])[] {
  const { height } = looks(search);
  return known(search.orbit, from, to).flatMap(([start, end]) => {
    const edges = changes(height, start, end, 250);
    if (height(start).value >= 0) edges.unshift(start);
    if (edges.length % 2) edges.push(end);
    return edges.flatMap((edge, i) => (i % 2 ? [] : [[edge, edges[i + 1]!] as const]));
  });
}

/**
 * The passes between two times, UTC ms, as far as the orbit is known. Made for low orbits, where a satellite goes up once and
 * down once in a pass: of a longer one with two highest points either may be given.
 */
export function passes(search: PassSearch, from: number, to: number): Pass[] {
  const { orbit } = search,
    { now, look, sight, height } = looks(search),
    turn = (MARGIN * orbit.fastest) / 6356;
  /** The height of the Sun over the limb of the Earth, for the satellite. */
  const sun = (utcMs: number): Look => {
    sight(utcMs, true);
    look.value = now.sunHeight;
    look.safe = (1000 * Math.abs(now.sunHeight)) / turn;
    return look;
  };
  const moment = (utcMs: number): Moment => {
    sight(utcMs);
    return { utcMs, ...horizontal(now.direction), distanceKm: now.distanceKm };
  };

  const found: Pass[] = [];
  for (const [start, end] of known(orbit, from, to)) {
    const edges = changes(height, start, end);
    // Up at the start: the first pass has begun before.
    const up = height(start).value >= 0;
    const open = edges.filter((_, i) => (i % 2 === 0) !== up),
      close = edges.filter((_, i) => (i % 2 === 0) === up);
    if (up) open.unshift(start);
    open.forEach((rise, i) => {
      const set = close[i] ?? end;
      const turns = changes(sun, rise, set),
        bounds = [rise, ...turns, set],
        lit = sun(rise).value >= 0;
      found.push({
        rise: up && i === 0 ? undefined : moment(rise),
        highest: moment(top((t) => height(t).value, rise, set)),
        set: close[i] === undefined ? undefined : moment(set),
        sunlit: bounds
          .slice(1)
          .map((until, k) => [bounds[k]!, until] as const)
          .filter((_, k) => (k % 2 === 0) === lit),
      });
    });
  }
  return found;
}

/** The stretches between two times through which the orbit is known, UTC ms. */
function known(orbit: Orbit, from: number, to: number) {
  const found: [number, number][] = [];
  // TT − UTC is the same through an orbit's file: no leap second has come since 2017.
  const offset = instant(from).ttSec - from / 1000,
    utc = (tt: number) => (tt - offset) * 1000;
  for (const piece of orbit.pieces) {
    const last = found.at(-1),
      // The light that comes at the very beginning left before it.
      start = Math.max(from, utc(piece.from) + 20),
      end = Math.min(to, utc(piece.to));
    if (last && start - last[1] < 100) last[1] = Math.max(last[1], end);
    else if (end > start) found.push([start, end]);
  }
  return found;
}

/** Where a function that goes up and then down is highest, by the golden section. */
function top(f: (t: number) => number, a: number, b: number) {
  const r = (Math.sqrt(5) - 1) / 2;
  let c = b - r * (b - a),
    d = a + r * (b - a),
    fc = f(c),
    fd = f(d);
  // The height is flat at the top: within 50 ms it changes by less than a hundredth of a second of arc.
  while (b - a > 50) {
    if (fc > fd) {
      b = d;
      d = c;
      fd = fc;
      c = b - r * (b - a);
      fc = f(c);
    } else {
      a = c;
      c = d;
      fc = fd;
      d = a + r * (b - a);
      fd = f(d);
    }
  }
  return (a + b) / 2;
}
