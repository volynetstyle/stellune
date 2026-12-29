// When the Sun rises and sets and when the night is dark, for the marks on the tape (tape.ts). The place of the Sun is
// the low-precision one of the Astronomical Almanac: a mark is a minute wide, and the sky itself has the ephemeris.
import type { Site } from '../../astro/earth.ts';
import { J2000_UTC_MS } from '../../astro/time.ts';
import { DEG } from '../../astro/vec.ts';

const DAY = 86_400_000,
  STEP = DAY / 144;

/** Elevation of the Sun's centre without the air, degrees. */
export function sunElevation(utcMs: number, { latitude, longitude }: Pick<Site, 'latitude' | 'longitude'>) {
  const n = (utcMs - J2000_UTC_MS) / DAY,
    g = (357.528 + 0.9856003 * n) * DEG;
  const along = (280.46 + 0.9856474 * n + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * DEG,
    tilt = (23.439 - 4e-7 * n) * DEG;
  const y = Math.cos(tilt) * Math.sin(along),
    z = Math.sin(tilt) * Math.sin(along);
  const hour = (280.46061837 + 360.98564736629 * n + longitude) * DEG - Math.atan2(y, Math.cos(along));
  return (
    Math.asin(
      Math.sin(latitude * DEG) * z + Math.cos(latitude * DEG) * Math.hypot(Math.cos(along), y) * Math.cos(hour),
    ) / DEG
  );
}

/** The limb on a flat horizon, with 34′ of refraction; the end or the beginning of astronomical twilight. */
const HEIGHTS = { sun: -50 / 60, dark: -18 } as const;
export interface Crossing {
  utcMs: number;
  of: keyof typeof HEIGHTS;
}

export class Daylight {
  private site?: Site;
  private readonly days = new Map<number, Crossing[]>();

  /** What lies between two times, at most a few hours apart. */
  *between(from: number, to: number, site: Site) {
    if (this.site !== site || this.days.size > 16) this.days.clear();
    this.site = site;
    for (let day = Math.floor(from / DAY); day * DAY <= to; day++) {
      let found = this.days.get(day);
      if (!found) this.days.set(day, (found = crossings(day * DAY, site)));
      for (const crossing of found) if (crossing.utcMs >= from && crossing.utcMs <= to) yield crossing;
    }
  }
}

/** Those of 24 hours, to a second. */
function crossings(start: number, site: Site) {
  const found: Crossing[] = [];
  let before = sunElevation(start, site);
  for (let t = start; t < start + DAY; t += STEP) {
    const after = sunElevation(t + STEP, site);
    for (const mark of ['sun', 'dark'] as const) {
      const height = HEIGHTS[mark];
      if (before >= height === after >= height) continue;
      let low = t,
        high = t + STEP;
      while (high - low > 1000) {
        const middle = (low + high) / 2;
        if (sunElevation(middle, site) >= height === before >= height) low = middle;
        else high = middle;
      }
      found.push({ utcMs: high, of: mark });
    }
    before = after;
  }
  return found;
}
