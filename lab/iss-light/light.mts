// The question, the gates and the sources are in README.md. Run in CI: node --experimental-transform-types lab/iss-light/light.mts
import { mkdirSync, writeFileSync } from 'node:fs';
import { observerFrame, horizontal, type Site } from '../../src/astro/earth.ts';
import { NAIF } from '../../src/astro/ephemeris.ts';
import { Orbit } from '../../src/astro/orbit.ts';
import { observeSatellite } from '../../src/astro/satellite.ts';
import { instant } from '../../src/astro/time.ts';
import { DEG, dot, norm, scale, sub, unit, type Vec3 } from '../../src/astro/vec.ts';
import { merge } from '../../tools/orbits/archive.ts';
import { each, publicationDates, read, trajectoryUrl } from '../../tools/orbits/nasa.ts';
import { readOem } from '../../tools/orbits/oem.ts';
import { loadEphemeris } from '../../tests/helpers.ts';
import { lightCurve } from './figure.mts';

const R = 6371,
  AU = 149597870.7;
// The Sun in the bands of the measurements (Willmer 2018): r′ and g′ are AB, V is of Vega.
const SUN = { r: -26.93, g: -26.47, V: -26.76 };
const SYDNEY: Site = { latitude: -33.7704, longitude: 151.1115, height: 60 };
const ephemeris = loadEphemeris();
const out: Record<string, unknown> = {};

// ---- The model ----
/** What a Lambert ball shows at a phase angle, as a share of what it shows full. */
const ball = (phase: number) => (Math.sin(phase) + (Math.PI - phase) * Math.cos(phase)) / Math.PI;
/** Two directions across `n`. */
function across(n: Vec3): [Vec3, Vec3] {
  const a = unit(Math.abs(n[2]) < 0.9 ? [-n[1], n[0], 0] : [0, -n[2], n[1]]);
  return [a, [n[1] * a[2] - n[2] * a[1], n[2] * a[0] - n[0] * a[2], n[0] * a[1] - n[1] * a[0]]];
}
interface EarthLight {
  /** What the ball sends toward the observer of it, where direct sunlight would make ball(phase). */
  ball: number;
  /** On a plate that faces the Earth, as a share of sunlight that falls straight. */
  plate: number;
}
/** The light of the Earth for an albedo of 1. `at` is the place from the centre of the Earth, km; `sun` and `observer` are
 *  directions from there. */
function earthLight(at: Vec3, sun: Vec3, observer: Vec3, rings = 32, steps = 64): EarthLight {
  const r = norm(at),
    up = scale(at, 1 / r),
    [a, b] = across(up),
    edge = Math.acos(R / r);
  const sum = { ball: 0, plate: 0 };
  for (let i = 0; i < rings; i++) {
    const t = ((i + 0.5) / rings) * edge,
      area = R * R * (2 * Math.PI) * (Math.cos((i / rings) * edge) - Math.cos(((i + 1) / rings) * edge));
    for (let j = 0; j < steps; j++) {
      const f = ((j + 0.5) / steps) * 2 * Math.PI,
        c = Math.sin(t) * Math.cos(f),
        s = Math.sin(t) * Math.sin(f);
      const n: Vec3 = [0, 1, 2].map((k) => up[k]! * Math.cos(t) + a[k]! * c + b[k]! * s) as unknown as Vec3;
      const sunny = dot(n, sun);
      if (sunny <= 0) continue;
      const line = sub(at, scale(n, R)),
        d = norm(line),
        leaves = dot(n, line) / d;
      if (leaves <= 0) continue;
      const light = ((sunny * leaves) / Math.PI) * (area / steps / (d * d));
      const from = scale(line, -1 / d);
      sum.ball += light * ball(Math.acos(Math.max(-1, Math.min(1, dot(from, observer)))));
      sum.plate += light * Math.max(0, -dot(from, up));
    }
  }
  return sum;
}
const magnitudeOf = (sun: number, squareMetres: number, shown: number, km: number, au = 1) =>
  sun - 2.5 * Math.log10((squareMetres * shown) / (Math.PI * (km * 1000) ** 2)) + 5 * Math.log10(au);

// ---- The trajectory ----
const dates = await publicationDates();
async function orbitOver(from: string, to: string, every = 1) {
  const day = (d: string, n: number) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10);
  const some = dates.filter((d) => d >= day(from, -8) && d <= to).filter((_, i) => i % every === 0);
  const files = await each(some, async (d) => {
    try {
      return readOem((await read(trajectoryUrl(d)))!.toString('latin1'));
    } catch (error) {
      console.log(`  ${d}: ${String(error).slice(0, 90)}`);
      return undefined;
    }
  });
  console.log(`trajectory ${from} … ${to}: ${some.length} publications`);
  return new Orbit(merge(files.filter((f) => f !== undefined)));
}
await ephemeris.prepare(instant(Date.UTC(2024, 0, 18)).tdbSec);

/** The station from Sydney, with both lights of the model. */
function look(orbit: Orbit, ms: number, site = SYDNEY) {
  const t = instant(ms),
    chunk = ephemeris.chunk(t.tdbSec),
    frame = observerFrame(site, t),
    seen = observeSatellite(orbit, chunk, frame, t);
  if (!seen) return undefined;
  const elevation = horizontal(seen.direction).elevation / DEG;
  // ENU of the site, from the centre of a round Earth under it: a third of a degree of the vertical is of no account here.
  const at: Vec3 = scale(seen.direction, seen.distanceKm) as Vec3;
  at[2] += R;
  const share = seen.sunlight.reduce((a, b) => a + b) / seen.sunlight.length;
  const sun: Vec3 = [0, 0, 0],
    earth: Vec3 = [0, 0, 0];
  chunk.positionInto(NAIF.sun, t.tdbSec, sun);
  chunk.positionInto(NAIF.earth, t.tdbSec, earth);
  return { seen, elevation, at, share, au: norm(sub(sun, earth)) / AU };
}
type Look = NonNullable<ReturnType<typeof look>>;
const lights = ({ seen, at, share }: Look) => ({
  sun: share * ball(seen.phaseAngle),
  earth: earthLight(at, seen.toSun, scale(seen.direction, -1)).ball,
});
const fixed = (v: number, n = 2) => v.toFixed(n).padStart(n + 4);

// ---- H: the figure, and G1 ----
console.log('\n== H: Caddy & Spitler 2025, figure 16');
const curve = await lightCurve(10);
const january = await orbitOver('2024-01-01', '2024-01-31');
const midnight = (day: number) => Date.UTC(2024, 0, day);
interface Candidate {
  day: number;
  zone: number;
  shift: number;
  off: number;
  worst: number;
}
const candidates: Candidate[] = [];
for (let day = 1; day <= 31; day++)
  for (const zone of [10, 11]) {
    const zero = midnight(day) + (10.25 - zone) * 3_600_000;
    const rough = look(january, zero + 180_000);
    if (!rough || rough.elevation < 5) continue;
    let best: Candidate | undefined;
    for (let shift = -90; shift <= 90; shift += 1) {
      const off = curve.map((b) => {
        const at = look(january, zero + (b.seconds + shift) * 1000);
        return at ? at.seen.phaseAngle / DEG - b.phase : 999;
      });
      const rms = Math.sqrt(off.reduce((s, v) => s + v * v, 0) / off.length);
      if (!best || rms < best.off) best = { day, zone, shift, off: rms, worst: Math.max(...off.map(Math.abs)) };
    }
    candidates.push(best!);
  }
candidates.sort((a, b) => a.off - b.off);
for (const c of candidates.slice(0, 5))
  console.log(`  January ${c.day}, UTC+${c.zone}, clock off by ${c.shift} s: phase off by ${fixed(c.off)}° r.m.s., ${fixed(c.worst)}° at most`);
const day = candidates[0]!;
const zero = midnight(day.day) + (10.25 - day.zone) * 3_600_000 + day.shift * 1000;
console.log(`G1: ${day.worst <= 3 && Math.abs(day.shift) <= 5 && (candidates[1]?.worst ?? 99) > 3 ? 'holds' : 'FAILS'}`);
out.day = { ...day, others: candidates.slice(1, 4) };

// ---- G2 ----
interface Row {
  s: number;
  m: number;
  phase: number;
  el: number;
  km: number;
  sun: number;
  earth: number;
  au: number;
}
const rows: Row[] = curve.map((b) => {
  const at = look(january, zero + b.seconds * 1000)!;
  return { s: b.seconds, m: b.magnitude, phase: at.seen.phaseAngle / DEG, el: at.elevation, km: at.seen.distanceKm, au: at.au, ...lights(at) };
});
/** S for a given A is a mean of magnitudes; A is looked for. */
function fit(data: readonly Row[], band: number, albedos: readonly number[]) {
  let best = { S: 0, A: 0, rms: Infinity };
  for (const A of albedos) {
    const off = data.map((q) => q.m - magnitudeOf(band, 1, Math.max(1e-9, q.sun + A * q.earth), q.km, q.au));
    const mean = off.reduce((a, b) => a + b) / off.length,
      rms = Math.sqrt(off.reduce((s, v) => s + (v - mean) ** 2, 0) / off.length);
    if (rms < best.rms) best = { S: 10 ** (-0.4 * mean), A, rms };
  }
  return best;
}
const both = fit(rows, SUN.r, Array.from({ length: 201 }, (_, i) => i / 100)),
  alone = fit(rows, SUN.r, [0]);
console.log('\n== The light of the day pass: time, s; elevation; range, km; phase; measured; model; only sunlight; at 1000 km');
for (const q of rows) {
  const model = magnitudeOf(SUN.r, both.S, q.sun + both.A * q.earth, q.km, q.au),
    plain = magnitudeOf(SUN.r, alone.S, Math.max(1e-9, q.sun), q.km, q.au);
  console.log(`  ${fixed(q.s, 0)} ${fixed(q.el, 1)} ${fixed(q.km, 0)} ${fixed(q.phase, 1)} ${fixed(q.m)} ${fixed(model)} ${fixed(plain)} ${fixed(q.m - 5 * Math.log10(q.km / 1000))}`);
}
console.log(`both lights: S ${both.S.toFixed(0)} m², A ${both.A}, ${both.rms.toFixed(3)} mag r.m.s.`);
console.log(`sunlight alone: S ${alone.S.toFixed(0)} m², ${alone.rms.toFixed(3)} mag r.m.s.`);
console.log(`G2: ${both.rms <= 0.3 && both.A >= 0.1 && both.A <= 0.7 ? 'holds' : 'FAILS'}`);
out.fit = { both, alone, rows };

// ---- The sky at night: G3, and what may be left out ----
console.log('\n== At night: 420 km up, over 10° high, sunlit, the Sun 6° to 18° under the horizon');
const HEIGHT = 420,
  EARTH_ALBEDO = 0.3,
  MOON = 10 ** (-0.4 * (-12.74 - SUN.V));
interface Place {
  phase: number;
  weight: number;
  sun: number;
  earth: number;
  moon: number;
  moonOfEarth: number;
  plate: number;
  plateSun: number;
}
const sky: Place[] = [];
for (let dip = 6; dip <= 18; dip += 3)
  for (let el = 10; el <= 90; el += 5)
    for (let az = 0; az <= 180; az += 10) {
      const o: Vec3 = [Math.cos(el * DEG) * Math.sin(az * DEG), Math.cos(el * DEG) * Math.cos(az * DEG), Math.sin(el * DEG)],
        sun: Vec3 = [0, Math.cos(dip * DEG), -Math.sin(dip * DEG)];
      const k = R * o[2],
        km = -k + Math.sqrt(k * k + (R + HEIGHT) ** 2 - R * R),
        at: Vec3 = [o[0] * km, o[1] * km, o[2] * km + R];
      const along = dot(at, sun);
      if (along < 0 && Math.sqrt(dot(at, at) - along * along) < R) continue;
      const back = scale(o, -1),
        moon = scale(sun, -1),
        phase = Math.acos(dot(sun, back)),
        light = earthLight(at, sun, back, 24, 48),
        moonlight = earthLight(at, moon, back, 24, 48);
      sky.push({
        phase: phase / DEG,
        weight: Math.cos(el * DEG),
        sun: ball(phase),
        earth: light.ball,
        moon: MOON * ball(Math.PI - phase),
        moonOfEarth: MOON * moonlight.ball,
        plate: light.plate,
        plateSun: Math.max(0, -dot(at, sun) / norm(at)),
      });
    }
const quantile = (v: number[], f: number) => [...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(f * v.length))]!;
const effect = (more: number, sun: number) => 2.5 * Math.log10(1 + more / sun);
console.log(`  ${sky.length} places. What each light adds to the ball, mag: median and worst`);
console.log('  phase   places   Earth (albedo 0.3)     full Moon             Earth under the Moon   model at 1000 km');
const bands = [];
for (let p = 0; p < 180; p += 10) {
  const some = sky.filter((q) => q.phase >= p && q.phase < p + 10);
  if (!some.length) continue;
  const say = (f: (q: Place) => number) => {
    const v = some.map((q) => effect(f(q), q.sun));
    return [quantile(v, 0.5), Math.max(...v)];
  };
  const earth = say((q) => EARTH_ALBEDO * q.earth),
    moon = say((q) => q.moon),
    low = say((q) => EARTH_ALBEDO * q.moonOfEarth);
  const m = quantile(some.map((q) => magnitudeOf(SUN.V, both.S, q.sun + both.A * q.earth, 1000)), 0.5);
  bands.push({ p, n: some.length, earth, moon, low, m });
  console.log(`  ${String(p).padStart(3)}–${String(p + 10).padEnd(3)} ${String(some.length).padStart(6)}   ${earth.map((v) => fixed(v, 3)).join(' ')}   ${moon.map((v) => v.toExponential(1)).join('  ')}   ${low.map((v) => v.toExponential(1)).join('  ')}   ${fixed(m)}`);
}
const plates = sky.map((q) => EARTH_ALBEDO * q.plate);
console.log(`  a plate that faces the Earth has of its light ${quantile(plates, 0.5).toFixed(4)} (median), ${Math.max(...plates).toFixed(4)} (most) of straight sunlight; of the Sun itself ${quantile(sky.map((q) => q.plateSun), 0.5).toFixed(4)} and ${Math.max(...sky.map((q) => q.plateSun)).toFixed(4)}`);
const near = sky.filter((q) => q.phase >= 85 && q.phase <= 95),
  toMagnitude = (q: Place) => magnitudeOf(SUN.V, both.S, q.sun + both.A * q.earth, 1000);
const at90 = near.reduce((s, q) => s + q.weight * toMagnitude(q), 0) / near.reduce((s, q) => s + q.weight, 0);
const wide = sky.filter((q) => q.phase >= 30 && q.phase <= 130),
  W = wide.reduce((s, q) => s + q.weight, 0),
  mp = wide.reduce((s, q) => s + q.weight * q.phase * DEG, 0) / W,
  mm = wide.reduce((s, q) => s + q.weight * toMagnitude(q), 0) / W;
const slope =
  wide.reduce((s, q) => s + q.weight * (q.phase * DEG - mp) * (toMagnitude(q) - mm), 0) /
  wide.reduce((s, q) => s + q.weight * (q.phase * DEG - mp) ** 2, 0);
console.log(`  at 1000 km and 90°: ${at90.toFixed(2)} (E: −1.29); slope ${slope.toFixed(2)} mag/rad (E: 0.42)`);
console.log(`G3, the level: ${at90 >= -3 && at90 <= -1 ? 'holds' : 'FAILS'}; the slope: ${Math.abs(slope - 0.4215) <= 0.5 ? 'holds' : 'FAILS'}`);
out.night = { bands, at90, slope };

// ---- Two corrections of 2 January: the edge of the shadow, and a body that is not a ball ----
console.log('\n== At the edge of the shadow: what the Moon adds when direct sunlight goes out');
interface Edge {
  phase: number;
  /** The share of the Sun at which the lights of the Moon add 0.05 mag; 0 if they never do before it has gone. */
  share: number;
  /** How much fainter the station is then than in the whole Sun, mag. */
  fainter: number;
  /** What the lit Earth and the Moon leave when the Sun has gone, mag fainter than in the whole Sun. */
  left: number;
}
const edge: Edge[] = [];
for (const albedo of [EARTH_ALBEDO]) {
  for (let dip = 6; dip <= 24; dip += 1)
    for (let az = 0; az <= 180; az += 10)
      for (let el = 10; el <= 90; el += 0.5) {
        const o: Vec3 = [Math.cos(el * DEG) * Math.sin(az * DEG), Math.cos(el * DEG) * Math.cos(az * DEG), Math.sin(el * DEG)],
          sun: Vec3 = [0, Math.cos(dip * DEG), -Math.sin(dip * DEG)],
          k = R * o[2],
          km = -k + Math.sqrt(k * k + (R + HEIGHT) ** 2 - R * R),
          at: Vec3 = [o[0] * km, o[1] * km, o[2] * km + R],
          along = dot(at, sun),
          over = Math.sqrt(dot(at, at) - along * along) - R;
        // The penumbra is some 20 km wide there.
        if (along > 0 || Math.abs(over) > 10) continue;
        const back = scale(o, -1),
          moon = scale(sun, -1),
          phase = Math.acos(dot(sun, back)),
          straight = ball(phase),
          low = albedo * earthLight(at, sun, back, 48, 96).ball,
          more = MOON * (ball(Math.PI - phase) + albedo * earthLight(at, moon, back, 24, 48).ball);
        const share = Math.max(0, (more / (10 ** (0.4 * 0.05) - 1) - low) / straight);
        edge.push({
          phase: phase / DEG,
          share,
          fainter: -2.5 * Math.log10((share * straight + low + more) / straight),
          left: -2.5 * Math.log10((low + more) / straight),
        });
      }
}
console.log(`  ${edge.length} places. Phase; places; share of the Sun where the Moon adds 0.05 mag, median and most; how much fainter it is then, least; what is left without the Sun, fainter by, median and least`);
for (let p = 0; p < 180; p += 20) {
  const some = edge.filter((q) => q.phase >= p && q.phase < p + 20);
  if (!some.length) continue;
  const mattering = some.filter((q) => q.share > 0);
  console.log(`  ${String(p).padStart(3)}–${String(p + 20).padEnd(3)} ${String(some.length).padStart(5)} (${mattering.length} where it ever does)  ${quantile(some.map((q) => q.share), 0.5).toExponential(1)} ${Math.max(...some.map((q) => q.share)).toExponential(1)}   ${mattering.length ? fixed(Math.min(...mattering.map((q) => q.fainter))) : '   —'}   ${fixed(quantile(some.map((q) => q.left), 0.5))} ${fixed(Math.min(...some.map((q) => q.left)))}`);
}
console.log('\n== A plate that faces the Earth, in the same places of the night sky as the table above');
for (const [from, to] of [[0, 60], [60, 80], [80, 100], [100, 180]] as const) {
  const some = sky.filter((q) => q.phase >= from && q.phase < to),
    dark = some.filter((q) => q.plateSun === 0),
    lit = some.filter((q) => q.plateSun > 0).map((q) => effect(EARTH_ALBEDO * q.plate, q.plateSun));
  console.log(`  ${from}–${to}: ${some.length} places, in ${dark.length} the Sun does not reach it at all and the Earth gives it up to ${Math.max(0, ...dark.map((q) => EARTH_ALBEDO * q.plate)).toFixed(4)} of straight sunlight; elsewhere the Earth adds ${lit.length ? `${fixed(quantile(lit, 0.5), 3)} mag, ${fixed(Math.max(...lit), 3)} at most` : '—'}`);
}

// ---- G ----
console.log('\n== G: Caddy, Spitler & Ellis 2024, figure 11, read by eye');
const G: readonly (readonly [number, number])[] = [
  [5, 4.7], [15, 4.4], [30, 4.0], [45, 3.7], [52, 3.45], [56, 2.5], [60, 2.8], [65, 1.95], [70, 1.85], [77, 1.75], [132, 1.4], [142, 1.3], [150, 1.4],
]; // prettier-ignore
const season = await orbitOver('2023-02-20', '2023-10-10', 4);
await ephemeris.prepare(instant(Date.UTC(2023, 5, 1)).tdbSec);
const found = [];
for (let ms = Date.UTC(2023, 1, 20, 2, 25); ms < Date.UTC(2023, 9, 10); ms += 86_400_000) {
  const high = [5, 77, 132, 150].map((s) => look(season, ms + s * 1000)?.elevation ?? -90);
  // Its colours: 25° at first, 46° when the telescope turned, 50° and 44° after.
  const off = Math.hypot(high[0]! - 26, high[1]! - 46, high[2]! - 50, high[3]! - 45);
  found.push({ ms, high, off });
}
found.sort((a, b) => a.off - b.off);
for (const f of found.slice(0, 4))
  console.log(`  ${new Date(f.ms).toISOString()}: elevations ${f.high.map((v) => v.toFixed(1)).join(' ')}, off by ${f.off.toFixed(1)}°`);
if (found[0]!.off < 8) {
  const offs = [];
  for (const [s, m] of G) {
    const at = look(season, found[0]!.ms + s * 1000)!,
      q = lights(at),
      model = magnitudeOf(SUN.g, both.S, q.sun + both.A * q.earth, at.seen.distanceKm, at.au);
    offs.push(m - model);
    console.log(`  ${fixed(s, 0)} ${fixed(at.elevation, 1)} ${fixed(at.seen.distanceKm, 0)} ${fixed(at.seen.phaseAngle / DEG, 1)} ${fixed(m)} ${fixed(model)}`);
  }
  const mean = offs.reduce((a, b) => a + b) / offs.length;
  console.log(`G3, the other day: measured − model ${mean.toFixed(2)} mag in the mean: ${Math.abs(mean) <= 0.5 ? 'holds' : 'FAILS (not binding)'}`);
  out.other = { date: new Date(found[0]!.ms).toISOString(), mean };
} else console.log('  its day was not found');

// ---- M ----
console.log('\n== M: Caddy et al. 2026, the pass of 11 June 2025, 18:50 local time');
const june = await orbitOver('2025-06-08', '2025-06-13');
await ephemeris.prepare(instant(Date.UTC(2025, 5, 11)).tdbSec);
for (let ms = Date.UTC(2025, 5, 11, 8, 30); ms < Date.UTC(2025, 5, 11, 9, 15); ms += 20_000) {
  const at = look(june, ms);
  if (!at || at.elevation < 5) continue;
  const q = lights(at),
    shown = q.sun + both.A * q.earth;
  console.log(`  ${new Date(ms).toISOString().slice(11, 19)} ${fixed(at.elevation, 1)} ${fixed(at.seen.distanceKm, 0)} km, phase ${fixed(at.seen.phaseAngle / DEG, 1)}, Sun ${fixed(at.seen.daylight, 2)} radii over the limb, share ${at.share.toExponential(2)}, model ${shown > 1e-9 ? fixed(magnitudeOf(SUN.V, both.S, shown, at.seen.distanceKm, at.au)) : '—'}`);
}
mkdirSync('lab/iss-light/out', { recursive: true });
writeFileSync('lab/iss-light/out/light.json', JSON.stringify(out, null, 1));
