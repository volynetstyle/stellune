// When an object rises and sets, for its card: over a flat horizon, as the Altitude there is, not over the landscape.
import { SECONDS_PER_DAY } from '../../astro/time.ts';
import { DEG, type Vec3 } from '../../astro/vec.ts';

const TURN = 2 * Math.PI,
  /** Of the sky by the hour angle, radians in a millisecond. */
  RATE = (TURN * 1.00273790935) / (SECONDS_PER_DAY * 1000);

export interface Passage {
  /** The set before this rise: from it to `set` the answer is the same. */
  before: number;
  rise: number;
  set: number;
}

/**
 * The next set after `utcMs` and the rise before it: of an object in the sky when it came up, of one below the horizon
 * when it will. `at` gives its airless ENU direction at a time; `horizon` is the airless elevation, radians, at which it
 * comes and goes. Undefined for what stays up or stays down.
 */
export function passage(
  at: (utcMs: number) => Vec3,
  latitude: number,
  horizon: number,
  utcMs: number,
): Passage | undefined {
  const sin = Math.sin(latitude * DEG),
    cos = Math.cos(latitude * DEG);
  /** Its hour angle, and the one at which an object of its declination crosses the horizon: NaN if it never does. */
  const angles = (t: number) => {
    const [east, north, up] = at(t),
      sine = up * sin + north * cos;
    return {
      hour: Math.atan2(-east, up * cos - north * sin),
      half: Math.acos((Math.sin(horizon) - sin * sine) / (cos * Math.sqrt(1 - sine * sine))),
    };
  };
  /** From a time near it. The Moon moves on by 1/27 of each step, so that a few steps end within a second. */
  const settle = (t: number, side: 1 | -1) => {
    for (let i = 0; i < 6; i++) {
      const { hour, half } = angles(t),
        off = side * half - hour,
        step = (off - TURN * Math.round(off / TURN)) / RATE;
      // No sky has a time that is not a number.
      if (Number.isNaN(step)) return undefined;
      t += step;
      if (Math.abs(step) <= 500) break;
    }
    return t;
  };
  const now = angles(utcMs),
    ahead = now.half - now.hour;
  if (Number.isNaN(ahead)) return undefined;
  const set = settle(utcMs + (ahead - TURN * Math.floor(ahead / TURN)) / RATE, 1);
  if (set === undefined) return undefined;
  const up = angles(set).half,
    rise = Number.isNaN(up) ? undefined : settle(set - (2 * up) / RATE, -1);
  if (rise === undefined) return undefined;
  const above = angles(rise).half,
    before = Number.isNaN(above) ? undefined : settle(rise - (TURN - 2 * above) / RATE, 1);
  return before === undefined ? undefined : { before, rise, set };
}
