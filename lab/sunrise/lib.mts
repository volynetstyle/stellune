// The Sun by the program's own code, and the skyline from open heights.
import sharp from 'sharp';
import { passage } from '../../src/app/objects/passage.ts';
import { Daylight } from '../../src/app/timeline/daylight.ts';
import type { Site } from '../../src/astro/earth.ts';
import { observeSky } from '../../src/astro/sky.ts';
import { instant } from '../../src/astro/time.ts';
import { DEG, type Vec3 } from '../../src/astro/vec.ts';
import { atmosphereProfile, CLEAR_SKY } from '../../src/physics/atmosphere.ts';
import { placeColumn } from '../../src/physics/place.ts';
import { refractionTable, type RefractionTable } from '../../src/physics/refraction.ts';
import { loadEphemeris } from '../../tests/helpers.ts';

export const MINUTE = 60_000,
  HOUR = 60 * MINUTE,
  DAY = 24 * HOUR;
/** The eye over the ground, m, as in settings.ts, and the dip of a level horizon from there, degrees (1.76′ √h). */
export const EYE = 1.7,
  LEVEL_DIP = (1.76 / 60) * Math.sqrt(EYE);
export const DATES = ['2026-03-20', '2026-06-21', '2026-09-23', '2026-12-21'];

const ephemeris = loadEphemeris(),
  profile = atmosphereProfile(CLEAR_SKY);

export interface Sun {
  readonly table: RefractionTable;
  readonly site: Site;
  /** The horizon of the card, apparent, degrees. */
  readonly cardHorizon: number;
}
export function sunAt(site: Site): Sun {
  const { earthRadiusKm, observerKm } = placeColumn(site, EYE),
    table = refractionTable(CLEAR_SKY, earthRadiusKm, observerKm, profile);
  return { table, site, cardHorizon: table.horizonApparent / DEG };
}
export const direction = ({ site }: Sun, t: number): Vec3 => observeSky(ephemeris, site, t).sun.direction;
export const radiusAt = ({ site }: Sun, t: number) => observeSky(ephemeris, site, t).sun.angularRadius;
/** Of the Sun's centre without the air, degrees. */
export const height = (sun: Sun, t: number) => Math.asin(direction(sun, t)[2]) / DEG;

/** The local noon of a date, to some minutes: between the rise and the set wherever there are any. */
export const noonOf = (date: string, { longitude }: Site) => Date.parse(date + 'T12:00:00Z') - (longitude / 15) * HOUR;
export const prepare = (t: number) => ephemeris.prepare(instant(t).tdbSec);

/** The rise before and the set after a noon, for a horizon that is seen at an elevation (degrees): as finder.ts does it. */
export function crossings(sun: Sun, noon: number, apparent: number) {
  // Nothing is seen lower than the ball of the sea, which a town on the shore nearly touches.
  const seen = Math.max(apparent * DEG, sun.table.horizonApparent),
    horizon = seen - sun.table.at(seen) - radiusAt(sun, noon),
    of = passage((t) => direction(sun, t), sun.site.latitude, horizon, noon);
  const near = (t: number | undefined) => (t !== undefined && Math.abs(t - noon) < 13 * HOUR ? t : undefined);
  return { rise: near(of?.rise), set: near(of?.set) };
}
/** As the tape has them. */
export function tape({ site }: Sun, noon: number) {
  let rise: number | undefined, set: number | undefined;
  for (const { utcMs, of } of new Daylight().between(noon - 13 * HOUR, noon + 13 * HOUR, site)) {
    if (of !== 'sun') continue;
    if (utcMs <= noon) rise = utcMs;
    else set ??= utcMs;
  }
  return { rise, set };
}

/** Heights above the sea, m: Terrain Tiles in their terrarium coding. What lies under the sea is its surface. */
const SIZE = 256,
  tiles = new Map<string, Promise<Float32Array | undefined>>();
async function fetched(key: string, tries = 4): Promise<Float32Array | undefined> {
  for (let i = 1; ; i++) {
    try {
      const answer = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${key}.png`, {
        signal: AbortSignal.timeout(20_000),
      });
      if (!answer.ok) throw new Error(`${key}: ${answer.status}`);
      const { data, info } = await sharp(Buffer.from(await answer.arrayBuffer()))
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      if (info.width !== SIZE || info.channels !== 3) throw new Error(`${key}: ${info.width} × ${info.channels}`);
      const heights = new Float32Array(SIZE * SIZE);
      for (let p = 0; p < heights.length; p++)
        heights[p] = Math.max(0, data[3 * p]! * 256 + data[3 * p + 1]! + data[3 * p + 2]! / 256 - 32768);
      return heights;
    } catch (error) {
      if (i === tries) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500 * i));
    }
  }
}
const tile = (key: string) => {
  let known = tiles.get(key);
  if (!known) {
    if (tiles.size > 1500) tiles.delete(tiles.keys().next().value!);
    tiles.set(key, (known = fetched(key)));
  }
  return known;
};
export async function groundAt(latitude: number, longitude: number, zoom: number) {
  const n = 2 ** zoom * SIZE,
    phi = latitude * DEG,
    x = ((((longitude + 180) / 360) % 1) + 1) % 1,
    px = x * n - 0.5,
    py = ((1 - Math.asinh(Math.tan(phi)) / Math.PI) / 2) * n - 0.5;
  const [i, j] = [Math.floor(px), Math.floor(py)],
    [f, g] = [px - i, py - j];
  const one = async (a: number, b: number) => {
    const u = (a + n) % n,
      v = Math.max(0, Math.min(n - 1, b));
    const t = await tile(`${zoom}/${Math.floor(u / SIZE)}/${Math.floor(v / SIZE)}`);
    return t![(v % SIZE) * SIZE + (u % SIZE)]!;
  };
  const [a, b, c, d] = await Promise.all([one(i, j), one(i + 1, j), one(i, j + 1), one(i + 1, j + 1)]);
  return (a * (1 - f) + b * f) * (1 - g) + (c * (1 - f) + d * f) * g;
}

const EARTH = 6_371_000,
  K = 1 / 7;
function along(latitude: number, longitude: number, azimuth: number, metres: number) {
  const [phi, a, s] = [latitude * DEG, azimuth * DEG, metres / EARTH],
    sin = Math.sin(phi) * Math.cos(s) + Math.cos(phi) * Math.sin(s) * Math.cos(a),
    east = Math.atan2(Math.sin(a) * Math.sin(s) * Math.cos(phi), Math.cos(s) - Math.sin(phi) * sin);
  return [Math.asin(sin) / DEG, longitude + east / DEG] as const;
}
/** The elevation at which the land ends, degrees, seen from `eye` metres above the sea. */
export async function skyline(latitude: number, longitude: number, eye: number, azimuth: number) {
  const steps: number[] = [];
  for (let d = 300; d < 400_000; d += Math.max(40, d * 0.01)) steps.push(d);
  const seen = await Promise.all(
    steps.map(async (d) => {
      const [lat, lon] = along(latitude, longitude, azimuth, d),
        ground = await groundAt(lat, lon, d < 15_000 ? 11 : d < 60_000 ? 9 : 7);
      return (ground - eye) / d - (d * (1 - K)) / (2 * EARTH);
    }),
  );
  return Math.atan(Math.max(...seen)) / DEG;
}
/** The same by several ways at once: the land from a distance on, and the eye so high over the ground, m. */
export async function skylines(latitude: number, longitude: number, ground: number, azimuth: number, ways: readonly (readonly [from: number, eye: number])[]) {
  const steps: number[] = [];
  for (let d = 300; d < 400_000; d += Math.max(40, d * 0.01)) steps.push(d);
  const heights = await Promise.all(
    steps.map((d) => groundAt(...along(latitude, longitude, azimuth, d), d < 15_000 ? 11 : d < 60_000 ? 9 : 7)),
  );
  return ways.map(([from, eye]) => {
    let highest = -Infinity;
    for (const [i, d] of steps.entries())
      if (d >= from) highest = Math.max(highest, (heights[i]! - ground - eye) / d - (d * (1 - K)) / (2 * EARTH));
    return Math.atan(highest) / DEG;
  });
}
/** The highest ground within 300 m. */
export async function summit(latitude: number, longitude: number) {
  const around = [0, 100, 200, 300].flatMap((d) => Array.from({ length: 12 }, (_, i) => [30 * i, d] as const));
  const heights = await Promise.all(
    around.map(([a, d]) => groundAt(...along(latitude, longitude, a, d), 12)),
  );
  return Math.max(...heights);
}

/** When the upper limb comes over the land (way 1, from a time on) or goes under it (way −1, from a time back). */
export async function overLand(sun: Sun, land: (azimuth: number) => Promise<number>, from: number, way: 1 | -1) {
  const radius = radiusAt(sun, from);
  const over = async (t: number) => {
    const [x, y, z] = direction(sun, t),
      airless = Math.asin(z) + radius,
      seen = sun.table.apparentOf(airless),
      // Under the lowest ray the limb goes on with the bending of that ray.
      limb = Number.isNaN(seen) ? airless + sun.table.at(sun.table.horizonApparent) : seen;
    return limb / DEG - (await land((Math.atan2(x, y) / DEG + 360) % 360));
  };
  let last = await over(from);
  for (let i = 1; i <= 600; i++) {
    const t = from + way * i * MINUTE,
      now = await over(t);
    if (now > 0) return last > 0 ? t : t - way * MINUTE * (now / (now - last));
    last = now;
  }
  return undefined;
}

export const median = (x: readonly number[]) => quantile(x, 0.5);
export function quantile(x: readonly number[], q: number) {
  if (!x.length) return NaN;
  const s = [...x].sort((a, b) => a - b),
    at = (s.length - 1) * q,
    i = Math.floor(at);
  return s[i]! + ((s[i + 1] ?? s[i]!) - s[i]!) * (at - i);
}
