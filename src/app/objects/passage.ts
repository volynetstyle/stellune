// When an object rises and sets, for its card: over a flat horizon, as the Altitude there is. No hill, tree or house is
// in it, and the card says so.
import { SECONDS_PER_DAY } from '../../astro/time.ts';
import { DEG, type Vec3 } from '../../astro/vec.ts';

const TURN = 2 * Math.PI,
  /** Of the sky by the hour angle, radians in a millisecond. */
  RATE = (TURN * 1.00273790935) / (SECONDS_PER_DAY * 1000);
const HOUR = 3_600_000,
  /** The Moon comes back after so long at the latest: what takes longer stays up, or down. */
  DAY = 25 * HOUR,
  /** The ephemeris reaches two days before and after the time that is shown. */
  AHEAD = 46 * HOUR;
/** The times are this exact, ms. */
const EXACT = 500;

/** A time is missing where there is none within a day: near the poles, one of the two may be. */
export interface Passage {
  /** The set before the rise, if that is known too. */
  before?: number;
  /** Of what is up: when it came up. Of what is down: when it will. */
  rise?: number;
  /** The first set after both `utcMs` and the rise. */
  set?: number;
}

/**
 * The rise and the set around `utcMs`. `at` gives the object's airless ENU direction at a time; `horizon` is the airless
 * elevation, radians, at which it comes and goes. Undefined for what does neither within a day.
 *
 * Between its highest and its lowest point an object goes one way. So it crosses the horizon where one of them is above
 * and the next one below, and nothing is asked of the declination, which the Moon changes on the way. Only an object that
 * touches the horizon and turns back between them is missed: it does so within minutes.
 */
export function passage(
  at: (utcMs: number) => Vec3,
  latitude: number,
  horizon: number,
  utcMs: number,
): Passage | undefined {
  const sin = Math.sin(latitude * DEG),
    cos = Math.cos(latitude * DEG),
    edge = Math.sin(horizon);
  const over = (t: number) => at(t)[2] - edge,
    hourAngle = (t: number) => {
      const [east, north, up] = at(t);
      return Math.atan2(-east, up * cos - north * sin);
    };
  const first = hourAngle(utcMs);
  /** Its height over the horizon at the highest and lowest points before and after now: `k` half turns from the highest. */
  const known = new Map<number, [t: number, over: number]>();
  const turning = (k: number) => {
    let point = known.get(k);
    if (!point) {
      let t = utcMs + (k * Math.PI - first) / RATE;
      for (let i = 0; i < 4; i++) {
        const off = k * Math.PI - hourAngle(t),
          step = (off - TURN * Math.round(off / TURN)) / RATE;
        t += step;
        if (Math.abs(step) < 60_000) break;
      }
      known.set(k, (point = [t, over(t)]));
    }
    return point;
  };
  /** Where it crosses between two times, one of them above: the false position, and no end stays for long (Illinois). */
  const crossing = ([a, up]: [number, number], [b, down]: [number, number]) => {
    for (let i = 0; i < 60 && Math.abs(b - a) > EXACT; i++) {
      const t = b - (down * (b - a)) / (down - up),
        height = over(t);
      if (height > 0 === down > 0) up /= 2;
      else [a, up] = [b, down];
      if (Math.abs(t - b) < EXACT / 2) return t;
      [b, down] = [t, height];
    }
    return b;
  };
  /** The first crossing after a time (or the last before it), upwards or downwards, no further than `limit`. */
  const next = (from: number, height: number, way: 1 | -1, limit: number) => {
    // The turning points on that side of it.
    let k = way > 0 ? -1 : 2;
    while ((turning(k)[0] - from) * way <= EXACT) k += way;
    let last: [number, number] = [from, height];
    for (; ; k += way) {
      // The last stretch ends at the limit: further there may be no ephemeris.
      const ends = (utcMs + (k * Math.PI - first) / RATE - limit) * way >= 0,
        point: [number, number] = ends ? [limit, over(limit)] : turning(k);
      if (point[1] > 0 !== last[1] > 0) return crossing(last, point);
      if (ends) return undefined;
      last = point;
    }
  };
  const height = over(utcMs);
  if (Number.isNaN(height)) return undefined;
  const isUp = height > 0,
    rise = next(utcMs, height, isUp ? -1 : 1, utcMs + (isUp ? -DAY : DAY));
  const set = isUp
    ? next(utcMs, height, 1, utcMs + DAY)
    : rise === undefined
      ? undefined
      : next(rise, 1e-12, 1, Math.min(rise + DAY, utcMs + AHEAD));
  if (rise === undefined && set === undefined) return undefined;
  const before = !isUp
    ? next(utcMs, height, -1, utcMs - DAY)
    : rise === undefined
      ? undefined
      : next(rise, -1e-12, -1, Math.max(rise - DAY, utcMs - AHEAD));
  return { before, rise, set };
}
