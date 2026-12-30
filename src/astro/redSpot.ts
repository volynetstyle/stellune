// Where the Great Red Spot is. It drifts along its latitude and turns with none of Jupiter's systems of longitude, so that a map
// of the clouds is right about it on its own day only. The map is turned with the Spot: on any other day the storm, which
// people look for, crosses the disc in its time, and the other clouds, which nobody could foretell, are a likeness.
import { DEG } from './vec.ts';

/**
 * System II west longitude, degrees and without a jump at 360, by days from J2000. 1990 to 2009: the reports of the ALPO as
 * Sky & Telescope printed them; from 2010: JUPOS. Both as collected by Project Pluto (grs_lon.txt). The last: what Sky &
 * Telescope takes for 1 June 2026 from JUPOS. The map of December 2025 (planetMapData.ts) has the Spot within 0.4° of this.
 */
const LONGITUDE: readonly (readonly [days: number, west: number])[] = [
  [-3562, 22],
  [-2770, 33],
  [-2434, 45],
  [-1583, 49],
  [-1217, 61],
  [-426, 64],
  [275, 74],
  [609, 76],
  [1096, 80],
  [1401, 84],
  [1827, 98],
  [2343, 109],
  [3118, 127],
  [3482, 138],
  [3934, 156],
  [4383, 174],
  [5022, 202],
  [5357, 216],
  [5813, 236],
  [6180, 258],
  [6483, 280],
  [6879, 296],
  [7244, 320],
  [7640, 347],
  [8005, 365],
  [8340, 386],
  [8766, 410],
  [9040, 421],
  [9466, 439],
  [9648, 451],
];
/** Degrees a day beyond the last of them: the mean since the end of 2020. */
const DRIFT = 92 / 1826;

/** System III west longitude of the Spot, radians, up to whole turns. `days` of TDB from J2000. */
export function spotLongitude(days: number) {
  const n = LONGITUDE.length;
  let i = 1;
  while (i < n - 1 && LONGITUDE[i]![0] < days) i++;
  const [x0, y0] = LONGITUDE[i - 1]!,
    [x1, y1] = LONGITUDE[i]!;
  const west = days > x1 ? y1 + DRIFT * (days - x1) : days < x0 ? y0 : y0 + ((y1 - y0) * (days - x0)) / (x1 - x0);
  // System III less System II (IAU): their meridians and rates.
  const between = 284.95 - 43.3 + (870.536 - 870.27) * days;
  return ((west + between) % 360) * DEG;
}
