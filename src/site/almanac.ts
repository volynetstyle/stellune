// The events of the sky for the pages of the calendar, found while the site is built, from the ephemeris and the catalogue that
// the planetarium itself draws. Nothing here is copied from another almanac: tests/almanac.test.ts holds published ones against
// it. Times are UTC, in milliseconds. A page never runs this.
import { readFileSync } from 'node:fs';
import { verified } from '../asset.ts';
import { AU_KM, apparentBody, observerState } from '../astro/apparent.ts';
import { constellationAt } from '../astro/atlas.ts';
import { ENTRY, type CatalogMeta } from '../astro/catalog-format.ts';
import { catalogFrom, designations, loadAtlas, magnitude, objectName, position } from '../astro/catalog.ts';
import { GENITIVE } from '../astro/designations.ts';
import { earthOrientation, horizontal, WGS84_A_KM, WGS84_F } from '../astro/earth.ts';
import { icrs } from '../astro/gaia.ts';
import { Ephemeris, NAIF, type EphemerisManifest } from '../astro/ephemeris.ts';
import { nutation } from '../astro/nutation.ts';
import { gunzip, readPacked } from '../astro/packed.ts';
import { observeSky } from '../astro/sky.ts';
import { StarSurvey, type SurveyManifest } from '../astro/survey.ts';
import { instant, ttCenturies } from '../astro/time.ts';
import { add, angle, ARCSEC, cross, DEG, dot, mul, norm, scale, sub, unit, type Vec3 } from '../astro/vec.ts';

const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

const bytes = (id: string) => {
  const b = readFileSync(new URL('../../public/' + id, import.meta.url));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};
const json = <T>(id: string) => JSON.parse(new TextDecoder().decode(bytes(id))) as T;
const read = verified(async (id) => bytes(id));

/** The first year with pages of its own. No address of a page is ever taken back, so it stays. */
const FIRST = 2026;
/** The years of the calendar: this one and the next two with all since the first. */
export const YEARS = Array.from({ length: new Date().getUTCFullYear() + 3 - FIRST }, (_, i) => FIRST + i);
/** The eclipses are told ten years ahead. */
export const ECLIPSE_YEARS = [FIRST, FIRST + 9] as const;

const ephemeris = new Ephemeris(json<EphemerisManifest>('data/ephemeris/manifest.json'), read);
for (let year = FIRST; year <= Math.max(YEARS.at(-1)!, ECLIPSE_YEARS[1]) + 1; year++)
  await ephemeris.prepare(instant(Date.UTC(year, 0)).tdbSec);

// ---------------------------------------------------------------- places seen from the centre of the Earth

interface Place {
  /** Apparent, in GCRS. */
  readonly direction: Vec3;
  /** Km. */
  readonly distance: number;
}
const CENTRE: Vec3 = [0, 0, 0];
function placesAt(ms: number, ...targets: number[]): Place[] {
  const t = instant(ms),
    chunk = ephemeris.chunk(t.tdbSec),
    observer = observerState(chunk, t.tdbSec, CENTRE, CENTRE);
  return targets.map((target) => {
    const { direction, distance } = apparentBody(chunk, target, observer);
    return { direction, distance };
  });
}

/** Ecliptic longitudes of the true equinox of date, radians. */
function longitudes(ms: number, ...targets: number[]) {
  const t = instant(ms),
    T = ttCenturies(t),
    { gast, gcrsToEarth } = earthOrientation(t),
    obliquity = (84381.406 - 46.836769 * T) * ARCSEC + nutation(T).dEpsilon;
  return placesAt(ms, ...targets).map(({ direction }) => {
    const [x, y, z] = mul(gcrsToEarth, direction),
      // Back by the turn of the Earth, to its true equator and equinox.
      along = Math.cos(gast) * x - Math.sin(gast) * y,
      across = Math.sin(gast) * x + Math.cos(gast) * y;
    return Math.atan2(Math.cos(obliquity) * across + Math.sin(obliquity) * z, along);
  });
}
/** Into −π … π. */
const wrap = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));

/** Where an angle passes zero, either way. */
function zeros(angleAt: (ms: number) => number, from: number, to: number, step: number) {
  const found: number[] = [];
  let a = from,
    fa = wrap(angleAt(a));
  while (a < to) {
    const b = Math.min(to, a + step),
      fb = wrap(angleAt(b));
    // From −π to π it does not pass zero.
    if (fa < 0 !== fb < 0 && Math.abs(fa - fb) < Math.PI) {
      let lo = a,
        hi = b;
      while (hi - lo > 500) {
        const mid = (lo + hi) / 2;
        if (wrap(angleAt(mid)) < 0 === fa < 0) lo = mid;
        else hi = mid;
      }
      found.push((lo + hi) / 2);
    }
    a = b;
    fa = fb;
  }
  return found;
}

/** The least value between two instants around the only one there. */
function least(f: (ms: number) => number, lo: number, hi: number) {
  while (hi - lo > 1000) {
    const third = (hi - lo) / 3;
    if (f(lo + third) < f(hi - third)) hi -= third;
    else lo += third;
  }
  return (lo + hi) / 2;
}
function minima(f: (ms: number) => number, from: number, to: number, step: number) {
  const found: number[] = [];
  let before = f(from - step),
    now = f(from);
  for (let t = from; t < to; t += step) {
    const next = f(t + step);
    if (now < before && now <= next) {
      const at = least(f, t - step, t + step);
      if (at >= from && at < to) found.push(at);
    }
    before = now;
    now = next;
  }
  return found;
}

// ---------------------------------------------------------------- the Moon

export const PHASES = ['New Moon', 'First quarter', 'Full Moon', 'Last quarter'] as const;
export interface Phase {
  readonly at: number;
  /** Of PHASES. */
  readonly phase: number;
  /** From the centre of the Earth, km. */
  readonly distance: number;
}
const ahead = (ms: number) => {
  const [moon, sun] = longitudes(ms, NAIF.moon, NAIF.sun);
  return moon! - sun!;
};
export function phases(from: number, to: number): Phase[] {
  return PHASES.flatMap((_, phase) =>
    zeros((ms) => ahead(ms) - (phase * Math.PI) / 2, from, to, DAY).map((at) => ({
      at,
      phase,
      distance: placesAt(at, NAIF.moon)[0]!.distance,
    })),
  ).sort((a, b) => a.at - b.at);
}
/** The lit part of the Moon's disc. */
export function lit(ms: number) {
  const [moon, sun] = placesAt(ms, NAIF.moon, NAIF.sun),
    toSun = sub(scale(sun!.direction, sun!.distance), scale(moon!.direction, moon!.distance));
  return (1 + Math.cos(angle(toSun, scale(moon!.direction, -1)))) / 2;
}

/** Full Moons nearer than this are called supermoons here; there is no one definition. */
export const SUPERMOON_KM = 360_000;
const NAMES = 'Wolf,Snow,Worm,Pink,Flower,Strawberry,Buck,Sturgeon,Corn,Hunter’s,Beaver,Cold'
  .split(',')
  .map((name) => name + ' Moon');
export interface FullMoon extends Phase {
  readonly names: string[];
}
/** The full Moons of a year with the names that North American almanacs give them. The Harvest Moon is the one nearest to
 *  the equinox of September, and the Hunter's Moon comes after it. */
export function fullMoons(year: number): FullMoon[] {
  const full = phases(Date.UTC(year, 0), Date.UTC(year + 1, 0)).filter((p) => p.phase === 2),
    equinox = seasons(year)[2]!.at,
    gap = (p: Phase) => Math.abs(p.at - equinox),
    harvest = full.reduce((a, b) => (gap(b) < gap(a) ? b : a));
  const month = (p: Phase) => new Date(p.at).getUTCMonth();
  return full.map((p, i) => {
    const names: string[] = [];
    if (p === harvest) names.push('Harvest Moon');
    else if (full[i - 1] === harvest) names.push(NAMES[9]!);
    // A second one in a month has no name of its own.
    else if (i && month(full[i - 1]!) === month(p)) names.push('Blue Moon');
    // The Hunter's Moon may come in November, which then has it in place of its own.
    else names.push(month(p) === 9 ? NAMES[8]! : NAMES[month(p)]!);
    if (p.distance < SUPERMOON_KM) names.push('supermoon');
    return { ...p, names };
  });
}

export function seasons(year: number) {
  const from = Date.UTC(year, 0),
    to = Date.UTC(year + 1, 0);
  return ['March equinox', 'June solstice', 'September equinox', 'December solstice'].map((name, k) => ({
    name,
    at: zeros((ms) => longitudes(ms, NAIF.sun)[0]! - (k * Math.PI) / 2, from, to, 5 * DAY)[0]!,
  }));
}

// ---------------------------------------------------------------- eclipses

const EARTH = WGS84_A_KM,
  SUN = 696_000,
  /** Radii of the Moon in those of the Earth: the mean limb, and the bottoms of its valleys, which end a total eclipse. */
  MOON_LIMB = 0.272508 * EARTH,
  MOON_VALLEYS = 0.272281 * EARTH;

export interface Eclipse {
  readonly of: 'sun' | 'moon';
  readonly at: number;
  readonly type: 'total' | 'annular' | 'hybrid' | 'partial' | 'penumbral';
  /** The part of the diameter that is covered where it is greatest. */
  readonly magnitude: number;
  /** Degrees north and east: where the Sun's is greatest, or where the Moon stands overhead. */
  readonly latitude: number;
  readonly longitude: number;
}

/** Degrees north and east of a place on the ellipsoid, or of a direction from the centre, fixed to the Earth. */
function ground([x, y, z]: Vec3) {
  return {
    latitude: Math.atan2(z, Math.hypot(x, y) * (1 - WGS84_F) ** 2) / DEG,
    longitude: Math.atan2(y, x) / DEG,
  };
}

/** The axis of the Moon's shadow: the Moon, the way the light goes, and where the axis is nearest to the Earth's centre. */
function shadowAxis(ms: number) {
  const [m, s] = placesAt(ms, NAIF.moon, NAIF.sun),
    moon = scale(m!.direction, m!.distance),
    sun = scale(s!.direction, s!.distance),
    way = unit(sub(moon, sun)),
    nearest = sub(moon, scale(way, dot(moon, way)));
  return { moon, sun, way, nearest, off: norm(cross(moon, way)) };
}

function solarEclipse(near: number): Eclipse | undefined {
  const at = least((ms) => shadowAxis(ms).off, near - 4 * HOUR, near + 4 * HOUR),
    { moon, sun, way, nearest, off } = shadowAxis(at),
    apart = norm(sub(moon, sun)),
    height = Math.abs(dot(moon, way)),
    outer = Math.asin((SUN + MOON_LIMB) / apart),
    inner = Math.asin((SUN - MOON_VALLEYS) / apart),
    // Radii of the shadows where the axis is nearest to the centre; that of the umbra is below zero while it is one.
    penumbra = height * Math.tan(outer) + MOON_LIMB / Math.cos(outer),
    umbra = height * Math.tan(inner) - MOON_VALLEYS / Math.cos(inner);
  const LIMB = 0.9972 * EARTH;
  if (off > LIMB + penumbra) return;
  const { gcrsToEarth } = earthOrientation(instant(at));
  if (off >= LIMB)
    return {
      of: 'sun',
      at,
      type: 'partial',
      magnitude: (penumbra - (off - LIMB)) / (penumbra + umbra),
      ...ground(mul(gcrsToEarth, nearest)),
    };
  // Where the axis meets the ground: the ellipsoid stretched to a sphere.
  const stretch = ([x, y, z]: Vec3): Vec3 => [x, y, z / (1 - WGS84_F)],
    from = stretch(mul(gcrsToEarth, moon)),
    along = stretch(mul(gcrsToEarth, way)),
    a = dot(along, along),
    b = dot(from, along),
    s = (-b - Math.sqrt(Math.max(0, b * b - a * (dot(from, from) - EARTH * EARTH)))) / a,
    [x, y, z] = add(from, scale(along, s)),
    // The ground is nearer to the Moon than the centre is.
    nearer = height - s,
    umbraHere = umbra - nearer * Math.tan(inner),
    penumbraHere = penumbra - nearer * Math.tan(outer);
  return {
    of: 'sun',
    at,
    type: umbraHere >= 0 ? 'annular' : umbra >= 0 ? 'hybrid' : 'total',
    magnitude: (penumbraHere - umbraHere) / (penumbraHere + umbraHere),
    ...ground([x, y, z * (1 - WGS84_F)]),
  };
}

function lunarEclipse(near: number): Eclipse | undefined {
  const off = (ms: number) => {
      const [moon, sun] = placesAt(ms, NAIF.moon, NAIF.sun);
      return angle(moon!.direction, scale(sun!.direction, -1));
    },
    at = least(off, near - 4 * HOUR, near + 4 * HOUR),
    [moon, sun] = placesAt(at, NAIF.moon, NAIF.sun),
    // Danjon's rule: the air widens the shadow as if the Earth were a hundredth larger to the Moon.
    shadow = 1.01 * Math.asin(EARTH / moon!.distance) + Math.asin(EARTH / sun!.distance),
    sunRadius = Math.asin(SUN / sun!.distance),
    radius = Math.asin(MOON_LIMB / moon!.distance),
    deep = (edge: number) => (edge + radius - off(at)) / (2 * radius),
    umbral = deep(shadow - sunRadius),
    penumbral = deep(shadow + sunRadius);
  if (penumbral <= 0) return;
  return {
    of: 'moon',
    at,
    type: umbral >= 1 ? 'total' : umbral > 0 ? 'partial' : 'penumbral',
    magnitude: umbral > 0 ? umbral : penumbral,
    ...ground(mul(earthOrientation(instant(at)).gcrsToEarth, moon!.direction)),
  };
}

export function eclipses(firstYear: number, lastYear: number): Eclipse[] {
  return phases(Date.UTC(firstYear, 0), Date.UTC(lastYear + 1, 0)).flatMap(
    ({ at, phase }) => (phase === 0 ? solarEclipse(at) : phase === 2 ? lunarEclipse(at) : undefined) ?? [],
  );
}

// ---------------------------------------------------------------- the planets

export const PLANETS = ['Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune'] as const;
export type Planet = (typeof PLANETS)[number];
const TARGET: Record<Planet, number> = {
  Mercury: NAIF.mercury,
  Venus: NAIF.venus,
  Mars: NAIF.marsBary,
  Jupiter: NAIF.jupiterBary,
  Saturn: NAIF.saturnBary,
  Uranus: NAIF.uranusBary,
  Neptune: NAIF.neptuneBary,
};

const hyg = json<SurveyManifest>('data/sky/hyg.json'),
  survey = new StarSurvey([hyg, json<SurveyManifest>('data/sky/gaia.json')], read, Infinity),
  catalog = catalogFrom(survey, read, readPacked<CatalogMeta>(await gunzip(bytes('data/sky/catalog.bin'))));
await loadAtlas(catalog);

/** A J2000 direction on the axes of 1875, whose hours and parallels the borders of the constellations follow (Lieske 1977). */
const to1875 = (() => {
  const T = -1.25,
    zeta = (2306.2181 * T + 0.30188 * T ** 2 + 0.017998 * T ** 3) * ARCSEC,
    z = (2306.2181 * T + 1.09468 * T ** 2 + 0.018203 * T ** 3) * ARCSEC,
    theta = (2004.3109 * T - 0.42665 * T ** 2 - 0.041833 * T ** 3) * ARCSEC;
  return ([x, y, k]: Vec3): Vec3 => {
    const a = Math.cos(zeta) * x - Math.sin(zeta) * y,
      b = Math.sin(zeta) * x + Math.cos(zeta) * y,
      c = Math.cos(theta) * a - Math.sin(theta) * k;
    return [
      Math.cos(z) * c - Math.sin(z) * b,
      Math.sin(z) * c + Math.cos(z) * b,
      Math.sin(theta) * a + Math.cos(theta) * k,
    ];
  };
})();
const degreesOf = ([x, y, z]: Vec3) => [Math.atan2(y, x) / DEG, Math.asin(z) / DEG] as const;
/** The borders on those axes, with a corner every degree: between two corners constellationAt goes the shortest way, which on a
 *  long side leaves the parallel by degrees and puts α Pavonis into the Telescope. */
const borders = (() => {
  const atlas = catalog.atlas!,
    points: number[] = [],
    start = [0],
    old = (from: Float64Array, k: number) => degreesOf(to1875(icrs(from[2 * k]! * DEG, from[2 * k + 1]! * DEG)));
  for (let ring = 0; ring < atlas.ringObject.length; ring++) {
    const first = atlas.ringStart[ring]!,
      end = atlas.ringStart[ring + 1]!;
    for (let k = first; k < end; k++) {
      const [ra, dec] = old(atlas.ringPoints, k),
        [raNext, decNext] = old(atlas.ringPoints, k + 1 < end ? k + 1 : first),
        east = wrap((raNext - ra) * DEG) / DEG,
        steps = Math.max(1, Math.ceil(Math.max(Math.abs(east), Math.abs(decNext - dec))));
      for (let i = 0; i < steps; i++) points.push(ra + (east * i) / steps, dec + ((decNext - dec) * i) / steps);
    }
    start.push(points.length / 2);
  }
  return {
    ...atlas,
    ringStart: Uint32Array.from(start),
    ringPoints: Float64Array.from(points),
    ringLabel: Float64Array.from(Array.from(atlas.ringObject, (_, ring) => old(atlas.ringLabel, ring)).flat()),
  };
})();
const constellationOf = (direction: Vec3) => {
  const id = constellationAt(borders, to1875(direction));
  return id === undefined ? '' : objectName(catalog, id);
};

/** How high a body and the Sun stand at a place, degrees, as from the centre of the Earth. */
export function heights(of: Planet | 'Moon', ms: number) {
  const { gcrsToEarth } = earthOrientation(instant(ms)),
    [body, sun] = placesAt(ms, of === 'Moon' ? NAIF.moon : TARGET[of], NAIF.sun).map(({ direction }) =>
      mul(gcrsToEarth, direction),
    );
  return (latitude: number, longitude: number) => {
    const across = Math.cos(latitude * DEG),
      up: Vec3 = [
        across * Math.cos(longitude * DEG),
        across * Math.sin(longitude * DEG),
        Math.sin(latitude * DEG),
      ];
    return { body: Math.asin(dot(body!, up)) / DEG, sun: Math.asin(dot(sun!, up)) / DEG };
  };
}
/** A place that sees the body high at that instant, though not overhead, and in the dark. */
export function placeFor(of: Planet | 'Moon', ms: number) {
  const at = heights(of, ms);
  let best = { latitude: 0, longitude: 0 },
    highest = -90;
  for (const latitude of [45, 30, 15, 0, -15, -30, -45])
    for (let longitude = -180; longitude < 180; longitude += 5) {
      const { body, sun } = at(latitude, longitude);
      if (sun < -8 && body < 60 && body > highest) {
        highest = body;
        best = { latitude, longitude };
      }
    }
  return best;
}

export interface Sight {
  /** Degrees from the Sun, to the east (the evening) above zero. */
  readonly elongation: number;
  readonly magnitude: number;
  readonly constellation: string;
  readonly distanceAu: number;
}
export function sight(planet: Planet, ms: number): Sight {
  const [p, s] = placesAt(ms, TARGET[planet], NAIF.sun),
    [along, sun] = longitudes(ms, TARGET[planet], NAIF.sun),
    sky = observeSky(ephemeris, { latitude: 0, longitude: 0, height: 0 }, ms);
  return {
    elongation: (Math.sign(wrap(along! - sun!)) * angle(p!.direction, s!.direction)) / DEG,
    magnitude: sky.planets[PLANETS.indexOf(planet)]!.magnitude,
    constellation: constellationOf(p!.direction),
    distanceAu: p!.distance / AU_KM,
  };
}

export interface PlanetEvent extends Sight {
  readonly at: number;
  readonly planet: Planet;
  readonly event: 'opposition' | 'greatest elongation';
}
const eventsKept = new Map<number, PlanetEvent[]>();
export function planetEvents(year: number): PlanetEvent[] {
  const kept = eventsKept.get(year);
  if (kept) return kept;
  const from = Date.UTC(year, 0),
    to = Date.UTC(year + 1, 0);
  const events = PLANETS.flatMap((planet) => {
    const inner = planet === 'Mercury' || planet === 'Venus',
      at = inner
        ? minima(
            (ms) => {
              const [p, sun] = placesAt(ms, TARGET[planet], NAIF.sun);
              return -angle(p!.direction, sun!.direction);
            },
            from,
            to,
            2 * DAY,
          )
        : zeros(
            (ms) => {
              const [p, sun] = longitudes(ms, TARGET[planet], NAIF.sun);
              return p! - sun! - Math.PI;
            },
            from,
            to,
            5 * DAY,
          );
    return at.map((at): PlanetEvent => ({
      at,
      planet,
      event: inner ? 'greatest elongation' : 'opposition',
      ...sight(planet, at),
    }));
  }).sort((a, b) => a.at - b.at);
  eventsKept.set(year, events);
  return events;
}

export interface Pair {
  readonly at: number;
  readonly planets: readonly [Planet, Planet];
  /** Degrees between them, and from the Sun with the sign of Sight. */
  readonly apart: number;
  readonly elongation: number;
}
/** Two of the bright planets within a degree and a half of each other, clear of the Sun. */
export function pairs(year: number): Pair[] {
  const bright = PLANETS.slice(0, 5);
  return bright
    .flatMap((one, i) =>
      bright.slice(i + 1).flatMap((other) => {
        const gap = (ms: number) => {
          const [a, b] = placesAt(ms, TARGET[one], TARGET[other]);
          return angle(a!.direction, b!.direction);
        };
        return minima(gap, Date.UTC(year, 0), Date.UTC(year + 1, 0), DAY).map((at) => ({
          at,
          planets: [one, other] as const,
          apart: gap(at) / DEG,
          elongation: sight(one, at).elongation,
        }));
      }),
    )
    .filter((pair) => pair.apart < 1.5 && Math.abs(pair.elongation) > 15)
    .sort((a, b) => a.at - b.at);
}

// ---------------------------------------------------------------- meteor showers

/** The larger showers of the IMO's Meteor Shower Calendar: the longitude of the Sun (J2000.0) at the peak, degrees, and the
 *  most that one would count in an hour with the radiant overhead in a perfect sky. */
const SHOWERS = [
  ['Quadrantids', 283.15, 80],
  ['Lyrids', 32.32, 18],
  ['Eta Aquariids', 45.5, 50],
  ['Perseids', 140, 100],
  ['Orionids', 208, 20],
  ['Leonids', 235.27, 10],
  ['Geminids', 262.2, 150],
  ['Ursids', 270.7, 10],
] as const;
export function showers(year: number) {
  const tilt = 84381.406 * ARCSEC;
  return SHOWERS.flatMap(([name, longitude, rate]) =>
    zeros(
      (ms) => {
        const [x, y, z] = placesAt(ms, NAIF.sun)[0]!.direction;
        return Math.atan2(Math.cos(tilt) * y + Math.sin(tilt) * z, x) - longitude * DEG;
      },
      Date.UTC(year, 0),
      Date.UTC(year + 1, 0),
      5 * DAY,
    ).map((at) => ({ name: name as string, at, rate: rate as number, moon: lit(at) })),
  ).sort((a, b) => a.at - b.at);
}

// ---------------------------------------------------------------- the stars

const MONTHS = 'January,February,March,April,May,June,July,August,September,October,November,December'.split(',');
/** Where links to the stars look from: Kyiv, or Cape Town for what is too far south for it. */
export const NORTH = { latitude: 50.45, longitude: 30.52 },
  SOUTH = { latitude: -33.92, longitude: 18.42 };

/** The day of a year when a place of the sky is highest at nine in the evening by the Sun. */
function bestEvening([x, y]: Vec3, year: number) {
  const hours = ((Math.atan2(y, x) / DEG / 15 - 9 + 48) % 24) / 24;
  return Date.UTC(year, 2, 20) + (hours > 0.78 ? hours - 1 : hours) * 365.25 * DAY;
}
// The year that the links to the stars and constellations show: the next one.
const SHOWN = YEARS.at(-2)!,
  newMoons = phases(Date.UTC(SHOWN, 0) - 20 * DAY, Date.UTC(SHOWN + 1, 0) + 20 * DAY)
    .filter((p) => p.phase === 0)
    .map((p) => p.at);
/** A dark evening near that day, without the Moon, at a place that sees it high. */
function darkEvening(direction: Vec3, best: number) {
  const from = direction[2] > Math.sin(-22 * DEG) ? NORTH : SOUTH,
    near = newMoons.reduce((a, b) => (Math.abs(b - best) < Math.abs(a - best) ? b : a));
  let at = Math.floor(near / DAY) * DAY + (21 - from.longitude / 15) * HOUR;
  for (let tries = 0; tries < 12; tries++, at += HOUR / 4) {
    const sky = observeSky(ephemeris, { ...from, height: 0 }, at);
    if (horizontal(sky.sun.direction).elevation < -15 * DEG) break;
  }
  return { at: Math.round(at / 60_000) * 60_000, ...from };
}

const LIGHT_YEARS = 3.261564;
interface Fixed {
  readonly name: string;
  /** The month when it is highest at nine in the evening. */
  readonly month: string;
  readonly view: { readonly at: number; readonly latitude: number; readonly longitude: number };
}
export interface BrightStar extends Fixed {
  /** Its letter in the constellation. */
  readonly designation: string;
  readonly constellation: string;
  readonly magnitude: number;
  readonly lightYears: number | undefined;
}

// The stars seen with the eye alone are the first level of HYG.
const EYE = 6;
const seen: { id: number; v: number; direction: Vec3; constellation: string }[] = [];
for (let id = 0; id < hyg.levels[0]!.count; id++) {
  await survey.ensure(id);
  const v = magnitude(catalog, id)!,
    direction = position(catalog, id)!;
  if (v <= EYE) seen.push({ id, v, direction, constellation: constellationOf(direction) });
}
seen.sort((a, b) => a.v - b.v);

const fixed = (name: string, direction: Vec3): Fixed => {
  const best = bestEvening(direction, SHOWN);
  return { name, month: MONTHS[new Date(best).getUTCMonth()]!, view: darkEvening(direction, best) };
};
/** The brightest stars of the whole sky. A companion without a letter of its own, such as that of Capella, is none that the eye
 *  sees. */
export const STARS: BrightStar[] = seen
  .map((star) => ({ ...star, designation: designations(catalog, star.id).find((d) => /^[α-ω]/.test(d)) }))
  .filter(({ designation }) => designation)
  .slice(0, 50)
  .map(({ id, v, direction, constellation, designation }) => {
    const parallax = survey.record(id)![6]!;
    return {
      ...fixed(objectName(catalog, id), direction),
      designation: designation!,
      constellation,
      magnitude: v,
      lightYears: parallax > 0 ? (LIGHT_YEARS * ARCSEC) / parallax : undefined,
    };
  });

export interface Constellation extends Fixed {
  readonly abbreviation: string;
  readonly genitive: string;
  readonly brightest: { readonly name: string; readonly magnitude: number };
  /** How many stars the eye sees in it under a dark sky. */
  readonly stars: number;
  /** Degrees north between which all of it rises. */
  readonly from: number;
  readonly to: number;
}
export const CONSTELLATIONS: Constellation[] = Array.from(catalog.entryKind, (kind, k) => ({
  kind,
  id: catalog.stars + k,
}))
  .filter(({ kind }) => kind === ENTRY.constellation)
  .map(({ id }): Constellation => {
    const name = objectName(catalog, id),
      abbreviation = designations(catalog, id).find((d) => d in GENITIVE) ?? '',
      own = seen.filter((star) => star.constellation === name),
      { ringObject, ringStart, ringPoints } = catalog.atlas!;
    let south = 90,
      north = -90;
    ringObject.forEach((object, ring) => {
      if (object !== id) return;
      for (let p = ringStart[ring]!; p < ringStart[ring + 1]!; p++) {
        south = Math.min(south, ringPoints[2 * p + 1]!);
        north = Math.max(north, ringPoints[2 * p + 1]!);
      }
    });
    // The poles lie inside these two.
    if (name === 'Ursa Minor') north = 90;
    if (name === 'Octans') south = -90;
    return {
      ...fixed(name, position(catalog, id)!),
      abbreviation,
      genitive: GENITIVE[abbreviation] ?? '',
      brightest: { name: objectName(catalog, own[0]!.id), magnitude: own[0]!.v },
      stars: own.length,
      from: Math.max(-90, Math.ceil(north - 90)),
      to: Math.min(90, Math.floor(south + 90)),
    };
  })
  .sort((a, b) => (a.name < b.name ? -1 : 1));
