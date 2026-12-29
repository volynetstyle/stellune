// When to look again for what the light of the sky hides now: while it is well up and the Sun is far enough down. That is
// geometry alone. The Moon, the clouds and its own light are not in it, so the card gives a time and no promise.
import { EARTH_ROTATION_RAD_S, type Site } from '../../astro/earth.ts';
import { DEG } from '../../astro/vec.ts';
import { sunElevation } from '../timeline/daylight.ts';
import { LOW } from './sight.ts';
import { where, type Part } from './where.ts';

const MINUTE = 60_000,
  DAY = 1440 * MINUTE;
/** A shorter time is none to go out for. So an answer is also that of as long before: no window was over in between. */
export const SHORT = 15 * MINUTE;
/** How far the Sun is down, degrees: the dark night, and what is left of it in summer or for a planet near the Sun. */
const DARK = [-18, -12, -6] as const;

/**
 * The most that the sine of an elevation bends, per ms². The zenith goes around the pole by the rotation of the Earth, and
 * that is all there is for a star. The Moon adds the most of its own: against the stars it moves by up to 0.061 of that
 * rotation, a third of it by the parallax of the turning site. 1 + 2 · 0.061 of what the zenith does, and under 0.03 of
 * its own bending.
 */
export const skyBend = (latitude: number) =>
  (EARTH_ROTATION_RAD_S / 1000) ** 2 * (1.13 * Math.cos(latitude * DEG) + 0.03);

export interface Window {
  from: number;
  to: number;
  /** The Sun is lower than this all that time, degrees. */
  sun: (typeof DARK)[number];
}
/** `never`: not within a day. Undefined where the place of the object is not known. */
export type Again = Window | 'never' | undefined;

/** The first time within a day from `utcMs` in the darkest sky that it has. `up` is the sine of its elevation at a time. */
export function lookAgain(up: (utcMs: number) => number, site: Site, utcMs: number): Again {
  const bend = skyBend(site.latitude),
    low = Math.sin(LOW * DEG),
    sun = kept((t) => Math.sin(sunElevation(t, site) * DEG)),
    high = { at: kept((t) => up(t) - low), bend };
  for (const height of DARK) {
    const edge = Math.sin(height * DEG);
    // The sky is as dark as this already, and still hides it.
    if (sun(utcMs) <= edge) continue;
    const parts = where([{ at: (t) => edge - sun(t), bend }, high], utcMs, utcMs + DAY, MINUTE);
    if (parts.some(({ is }) => is === 'unknown')) return undefined;
    const found = stretches(parts).find(({ from, to }) => to - from >= SHORT);
    if (found) return { ...found, sun: height };
  }
  return 'never';
}

/** Where all holds. A touch between two of them, a minute long, does not part them. */
function stretches(parts: readonly Part[]) {
  const found: { from: number; to: number }[] = [];
  parts.forEach(({ from, to, is }, i) => {
    if (is !== 'yes') return;
    if (parts[i - 1]?.is === 'edge' && parts[i - 2]?.is === 'yes') found.at(-1)!.to = to;
    else found.push({ from, to });
  });
  return found;
}

/** The same times are asked for every height of the Sun. */
function kept(of: (t: number) => number) {
  const known = new Map<number, number>();
  return (t: number) => {
    let value = known.get(t);
    if (value === undefined) known.set(t, (value = of(t)));
    return value;
  };
}

/** `clock` writes a time by the clock of the place. Both ends are whole minutes within the window. */
export function againWords(again: Window | 'never', clock: (utcMs: number) => string) {
  if (again === 'never') return `In the next 24 hours it hardly gets over ${LOW}° in a dark sky.`;
  const from = clock(Math.ceil(again.from / MINUTE) * MINUTE),
    to = clock(Math.floor(again.to / MINUTE) * MINUTE);
  return again.sun === DARK[0]
    ? `Look again from ${from} to ${to}, when it is well up after dark.`
    : `Look again from ${from} to ${to}. The sky is not fully dark then, but there is hardly a better time in the next 24 hours.`;
}
