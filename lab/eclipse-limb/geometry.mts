// The real geometry of each pre-registered eclipse (PREREGISTRATION.md), from Stellune's own ephemeris and Earth
// orientation: the same code as moon.eclipseShadow.
//
// For each case's time:
// - the shadow's axis and the Moon's distance;
// - the terminator under the Earth's limb every 5° of position angle (geodetic latitude and longitude), where the
//   limb's air is read from MERRA-2;
// - the measured lunar points as (distance from the axis, position angle).
// Position angles are geocentric, from the true celestial north through east. A limb point at position angle φ
// sends its refracted light to lunar points at the same angle (and, past the axis, at φ + 180°).
//
// Run: node --experimental-transform-types lab/eclipse-limb/geometry.mts      (writes lab/eclipse-limb/inputs/geometry.json)
import { writeFileSync } from 'node:fs';
import { C_KM_S } from '../../src/astro/apparent.ts';
import { MOON_RADIUS_KM } from '../../src/astro/bodies.ts';
import { moonFrame } from '../../src/astro/bodies.ts';
import { earthOrientation, WGS84_F } from '../../src/astro/earth.ts';
import { NAIF, type EphemerisChunk } from '../../src/astro/ephemeris.ts';
import { instant } from '../../src/astro/time.ts';
import { loadEphemeris } from '../../tests/helpers.ts';

type V = [number, number, number];
const DEG = Math.PI / 180;
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: V, k: number): V => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: V): V => scale(a, 1 / norm(a));
const mat = (m: readonly (readonly number[])[], v: V): V => [dot(m[0] as V, v), dot(m[1] as V, v), dot(m[2] as V, v)];
const matT = (m: readonly (readonly number[])[], v: V): V =>
  add(add(scale(m[0] as V, v[0]), scale(m[1] as V, v[1])), scale(m[2] as V, v[2]));
const EPS0 = 23.4392911 * DEG; // J2000 obliquity: the ecliptic's pole in the GCRS
const ECLIPTIC_POLE: V = [0, -Math.sin(EPS0), Math.cos(EPS0)];

const ephemeris = loadEphemeris();

/** The shadow at `iso`: Earth when the sunlight passed it, the Sun when that light left, the sky basis on the axis. */
async function shadowAt(iso: string) {
  const ms = Date.parse(iso);
  const t = instant(ms);
  const chunk: EphemerisChunk = await ephemeris.prepare(t.tdbSec);
  const earthNow = chunk.positionInto(NAIF.earth, t.tdbSec, [0, 0, 0]) as V;
  const moon: V = [0, 0, 0];
  let light = 0;
  for (let i = 0; i < 4; i++) {
    chunk.positionInto(NAIF.moon, t.tdbSec - light, moon);
    light = norm(sub(moon, earthNow)) / C_KM_S;
  }
  const tm = t.tdbSec - light;
  const earth: V = [0, 0, 0],
    sun: V = [0, 0, 0];
  let te = tm,
    ts = tm;
  for (let i = 0; i < 3; i++) {
    chunk.positionInto(NAIF.earth, te, earth);
    te = tm - norm(sub(earth, moon)) / C_KM_S;
  }
  for (let i = 0; i < 4; i++) {
    chunk.positionInto(NAIF.sun, ts, sun);
    ts = te - norm(sub(sun, earth)) / C_KM_S;
  }
  const o = earthOrientation(t);
  const pole = o.gcrsToTrue[2] as V; // the true celestial pole, in the GCRS
  const axis = unit(sub(earth, sun));
  const east = unit(cross(pole, axis));
  const north = cross(axis, east);
  // a sky direction d (from the geocentre) as (angle from the axis, position angle)
  const polar = (d: V) => {
    const u = unit(d);
    const e = Math.acos(Math.min(1, dot(u, axis)));
    const pa = Math.atan2(dot(u, east), dot(u, north));
    return { e_deg: e / DEG, pa_deg: (((pa / DEG) % 360) + 360) % 360 };
  };
  const direction = (e: number, pa: number): V =>
    add(
      scale(axis, Math.cos(e * DEG)),
      scale(add(scale(north, Math.cos(pa * DEG)), scale(east, Math.sin(pa * DEG))), Math.sin(e * DEG)),
    );
  const moonRel = sub(moon, earth);
  const body = moonFrame(tm / 86400, tm / 86400 / 36525);
  return { iso, t, o, axis, east, north, polar, direction, moonRel, body, earth, sunDist: norm(sub(earth, sun)) };
}

/** The terminator point under the limb at position angle φ: geodetic latitude and longitude on WGS84. */
function terminator(s: Awaited<ReturnType<typeof shadowAt>>, phi: number) {
  const u = add(scale(s.north, Math.cos(phi * DEG)), scale(s.east, Math.sin(phi * DEG)));
  const r = mat(s.o.gcrsToEarth, u);
  const geocentric = Math.atan2(r[2], Math.hypot(r[0], r[1]));
  const lat = Math.atan(Math.tan(geocentric) / (1 - WGS84_F) ** 2) / DEG;
  return { pa_deg: phi, lat_deg: lat, lon_deg: Math.atan2(r[1], r[0]) / DEG };
}

/** The Earth-facing point of the Moon on the sky direction d (from the geocentre), or undefined off the disc. */
function onMoon(s: Awaited<ReturnType<typeof shadowAt>>, d: V): V | undefined {
  const u = unit(d);
  const b = dot(u, s.moonRel);
  const c = dot(s.moonRel, s.moonRel) - MOON_RADIUS_KM ** 2;
  const disc = b * b - c;
  return disc < 0 ? undefined : scale(u, b - Math.sqrt(disc)); // relative to the geocentre
}

function moonDisc(s: Awaited<ReturnType<typeof shadowAt>>) {
  const m = s.polar(s.moonRel);
  return {
    centre_e_deg: m.e_deg,
    centre_pa_deg: m.pa_deg,
    radius_deg: Math.asin(MOON_RADIUS_KM / norm(s.moonRel)) / DEG,
    distance_km: norm(s.moonRel),
  };
}

const out: Record<string, unknown> = {
  source: 'src/astro (the ephemeris and Earth orientation of moon.eclipseShadow)',
  cases: {},
};
const cases = out.cases as Record<string, unknown>;
const limbRing = (s: Awaited<ReturnType<typeof shadowAt>>) =>
  Array.from({ length: 72 }, (_, i) => terminator(s, i * 5));
// The Sun's distance (the solar disc's size at the limb) and the axis's declination in the true equator's frame (the
// WGS84 outline's flattening as seen along the axis).
const frame = (s: Awaited<ReturnType<typeof shadowAt>>) => ({
  sun_km: s.sunDist,
  axis_dec_deg: Math.asin(dot(s.axis, s.o.gcrsToTrue[2] as V)) / DEG,
});

/**
 * Totality: the whole disc inside the umbra, ρ = π_moon + π_sun − s_sun as seen from the geocentre, for the solid
 * Earth (6371 km) and with Danjon's enlargement (1/85 of the radius, the convention of published contact times).
 */
async function totality(guessIso: string) {
  const margin = async (ms: number, enlarge: number) => {
    const s = await shadowAt(new Date(ms).toISOString());
    const R = 6371 * (1 + enlarge);
    const rho = Math.asin(R / norm(s.moonRel)) + Math.asin(R / s.sunDist) - Math.asin(695700 / s.sunDist);
    const m = moonDisc(s);
    return m.centre_e_deg * DEG + m.radius_deg * DEG - rho; // < 0 in totality
  };
  const root = async (lo: number, hi: number, enlarge: number) => {
    const inside = (await margin(lo, enlarge)) < 0;
    while (hi - lo > 500) {
      const mid = (lo + hi) / 2;
      if ((await margin(mid, enlarge)) < 0 === inside) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  };
  const g = Date.parse(guessIso);
  const out = {} as Record<'solid' | 'danjon', { U2: string; U3: string }>;
  for (const [name, k] of [
    ['solid', 0],
    ['danjon', 1 / 85],
  ] as const)
    out[name] = {
      U2: new Date(await root(g - 3 * 3600e3, g, k)).toISOString(),
      U3: new Date(await root(g, g + 3 * 3600e3, k)).toISOString(),
    };
  return out;
}

// ---- 2011 Jun 15: the W and E directions, 30° north of the equator (and, as the alternative reading, of the ecliptic).
// The paper: W (all bands) in the first 15 min of totality, E (867 nm) in its last 35 min; each profile is put
// together over its window, so the geometry is given at the window's start, middle and end.
{
  const contacts = await totality('2011-06-15T20:12:00Z');
  const U2 = Date.parse(contacts.danjon.U2),
    U3 = Date.parse(contacts.danjon.U3);
  cases['2011-06-15 totality'] = contacts;
  for (const [label, from, to, pa] of [
    ['W', U2, U2 + 15 * 60e3, 300],
    ['E', U3 - 35 * 60e3, U3, 60],
  ] as const) {
    const at: Record<string, unknown> = {};
    const covered = { equatorial: [Infinity, -Infinity], ecliptic: [Infinity, -Infinity] };
    for (const [when, ms] of [
      ['start', from],
      ['middle', (from + to) / 2],
      ['end', to],
    ] as const) {
      const s = await shadowAt(new Date(ms).toISOString());
      const eclipticNorth = s.polar(
        add(s.axis, scale(unit(sub(ECLIPTIC_POLE, scale(s.axis, dot(ECLIPTIC_POLE, s.axis)))), 1e-3)),
      ).pa_deg;
      const along = (paDeg: number) =>
        Array.from({ length: 81 }, (_, i) => i * 0.01).filter((e) => onMoon(s, s.direction(e, paDeg)) !== undefined);
      const paEcl = (eclipticNorth + pa) % 360;
      for (const [k, xs] of [
        ['equatorial', along(pa)],
        ['ecliptic', along(paEcl)],
      ] as const)
        if (xs.length) covered[k] = [Math.min(covered[k][0]!, xs[0]!), Math.max(covered[k][1]!, xs[xs.length - 1]!)];
      at[when] = {
        utc: s.iso,
        ...frame(s),
        moon: moonDisc(s),
        terminator: limbRing(s),
        ecliptic_north_pa_deg: eclipticNorth,
      };
    }
    cases[`2011-06-15 ${label}`] = {
      window: [new Date(from).toISOString(), new Date(to).toISOString()],
      pa_deg: pa,
      on_disc_over_window_e_deg: covered,
      at,
    };
  }
}

// ---- 2008 Aug 16: every point of the disc at e = 0.34° at 21:36, and the same body-fixed point at 22:11
{
  const a = await shadowAt('2008-08-16T21:36:00Z');
  const b = await shadowAt('2008-08-16T22:11:00Z');
  const points: unknown[] = [];
  for (let pa = 0; pa < 360; pa += 2) {
    const p = onMoon(a, a.direction(0.34, pa));
    if (!p) continue;
    const local = mat(a.body, sub(p, a.moonRel)); // body-fixed, relative to the Moon's centre
    const later = add(b.moonRel, matT(b.body, local));
    const seen = onMoon(b, later); // still facing the Earth?
    const visible = seen !== undefined && norm(sub(seen, later)) < 1;
    const sel = { lat_deg: Math.asin(local[2] / MOON_RADIUS_KM) / DEG, lon_deg: Math.atan2(local[1], local[0]) / DEG };
    // Pallé et al. (2009, supplement p. 16) alternated between an umbra region and a penumbra region "near the North
    // and South lunar poles"; these points are near the South pole, so the penumbra spectrum's region is taken as
    // their mirror in the lunar equator (amended after the first comparison: PREREGISTRATION.md).
    const mirror: V = [local[0], local[1], -local[2]];
    const north = add(b.moonRel, matT(b.body, mirror));
    const northSeen = onMoon(b, north);
    const northVisible = northSeen !== undefined && norm(sub(northSeen, north)) < 1;
    points.push({
      pa_deg_2136: pa,
      selenographic: sel,
      at_2211: visible ? b.polar(later) : null,
      north_mirror_at_2211: northVisible ? b.polar(north) : null,
    });
  }
  cases['2008-08-16'] = {
    umbra: { utc: a.iso, ...frame(a), moon: moonDisc(a), terminator: limbRing(a) },
    penumbra: { utc: b.iso, ...frame(b), moon: moonDisc(b), terminator: limbRing(b) },
    points_e_034: points,
  };
}

// ---- 2019 Jan 21: Tycho (selenographic 43.31° S, 11.36° W) at mid-totality
{
  const s = await shadowAt('2019-01-21T05:12:00Z');
  const lat = -43.31 * DEG,
    lon = -11.36 * DEG;
  const local: V = scale([Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)], MOON_RADIUS_KM);
  const p = add(s.moonRel, matT(s.body, local));
  cases['2019-01-21'] = {
    utc: s.iso,
    ...frame(s),
    moon: moonDisc(s),
    terminator: limbRing(s),
    tycho: s.polar(p),
    tycho_faces_earth: dot(unit(sub(p, s.moonRel)), unit(scale(p, -1))) > 0,
  };
}

writeFileSync(new URL('./inputs/geometry.json', import.meta.url), JSON.stringify(out, null, 1) + '\n');
console.log('2011 totality', JSON.stringify(cases['2011-06-15 totality']));
for (const k of ['2011-06-15 W', '2011-06-15 E']) {
  const c = cases[k] as { window: string[]; on_disc_over_window_e_deg: unknown };
  console.log(k, c.window.join(' → '), 'on the disc over the window:', JSON.stringify(c.on_disc_over_window_e_deg));
}
