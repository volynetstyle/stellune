// moon.eclipseShadow and moon.eclipseContacts. The Float64 reference (spec/eclipse.ts) is judged on its own first: an
// analytic overlap, its convergence and the properties every shadow has. Then the producer is judged against it, and
// the contacts against the reference and, as a peer, the NASA Canon.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { shadowReference, SOLID_EARTH as REFERENCE_EARTH, type ShadowGeometry } from '../spec/eclipse.ts';
import { tolerance } from '../spec/semantics.ts';
import { C_KM_S } from '../src/astro/apparent.ts';
import { MOON_RADIUS_KM } from '../src/astro/bodies.ts';
import { earthOrientation, WGS84_A_KM } from '../src/astro/earth.ts';
import { NAIF, type EphemerisChunk } from '../src/astro/ephemeris.ts';
import { observeSky, shadowGeometry, type Sky } from '../src/astro/sky.ts';
import { instant } from '../src/astro/time.ts';
import { cross, dot, matmul, mul, scale, unit } from '../src/astro/vec.ts';
import {
  shadowAngles,
  shadowFromTable,
  shadowInto,
  shadowTableInto,
  SHADOW_NODES,
  SOLID_EARTH,
  type Occulter,
} from '../src/physics/eclipse.ts';
import { lunarReflection } from '../src/physics/lunarSurface.ts';
import { createLighting, ECLIPSE_CADENCE_MS, updateLighting } from '../src/render/state.ts';
import { loadEphemeris, projectPath } from './helpers.ts';

const AU = 149597870.7,
  MOON_KM = 384400;
const SPHERE = { equatorialKm: 6371, polarKm: 6371 };
/** The Sun on +x, the point behind the Earth at offset y from the axis, the pole along +z unless given. */
const behind = (y: number, z = 0, pole: [number, number, number] = [0, 0, 1]): ShadowGeometry => ({
  point: [-MOON_KM, y, z],
  sun: [AU, 0, 0],
  earth: [0, 0, 0],
  pole,
});

/**
 * A uniform Sun behind a spherical Earth of 6371 km: S = 1 − the overlap of two spherical caps over the solar cap
 * (Tovchigrechko & Vakser 2001, eq. 3), evaluated with 50 digits (mpmath) because in double precision the formula
 * loses some 1e-7 to cancellation. Offsets y in km from the shadow axis, the point 384 400 km behind the Earth.
 */
const CAPS: readonly (readonly [number, number])[] = [
  [4800, 0.0256885608197],
  [5400, 0.186697893393],
  [6300, 0.498853500324],
  [7200, 0.798288401134],
  [7800, 0.950048838288],
];

describe('moon.eclipseShadow reference', () => {
  it('a uniform Sun behind a spherical Earth: the overlap of two spherical caps', () => {
    for (const [y, expected] of CAPS) {
      const s = shadowReference(behind(y), SPHERE, { intensity: () => 1 })[6]!;
      expect(Math.abs(s - expected), `y ${y}`).toBeLessThan(1e-9);
    }
  });

  it('converges: doubling the nodes and samples moves no band by more than 1e-7 across the penumbra', () => {
    for (let y = 4400; y <= 8400; y += 125) {
      const coarse = shadowReference(behind(y, 900), REFERENCE_EARTH, { nodes: 48, samples: 128 });
      const fine = shadowReference(behind(y, 900), REFERENCE_EARTH, { nodes: 96, samples: 256 });
      for (let b = 0; b < 16; b++) expect(Math.abs(coarse[b]! - fine[b]!), `y ${y} band ${b}`).toBeLessThan(1e-7);
    }
  });

  it('is 1 outside the penumbra, 0 in the umbra, and falls monotonically between', () => {
    expect(shadowReference(behind(9000)).every((s) => s === 1)).toBe(true);
    expect(shadowReference(behind(0)).every((s) => s === 0)).toBe(true);
    expect(shadowReference(behind(4000)).every((s) => s === 0)).toBe(true);
    let last = 0;
    for (let y = 4400; y <= 8400; y += 200) {
      const s = shadowReference(behind(y))[6]!;
      expect(s).toBeGreaterThanOrEqual(last);
      last = s;
    }
  });

  it('the deep penumbra keeps the reddened limb of the Sun', () => {
    // Just outside the umbra only a sliver of the limb remains: the red share is larger than the blue.
    const s = shadowReference(behind(4750));
    expect(s[0]!).toBeGreaterThan(0);
    expect(s[15]! / s[0]!).toBeGreaterThan(1.1);
  });

  it('the oblate Earth casts a narrower shadow across its pole than across its equator', () => {
    // At the same distance from the axis, a point toward the pole sees more of the Sun than one in the equator.
    const equator = shadowReference(behind(5000, 0))[6]!;
    const toPole = shadowReference(behind(0, 5000))[6]!;
    expect(toPole).toBeGreaterThan(equator);
    // A pole along the shadow axis leaves a circular silhouette of the equatorial radius.
    const along = shadowReference(behind(0, 5000, [1, 0, 0]))[6]!;
    const across = shadowReference(behind(5000, 0, [1, 0, 0]))[6]!;
    expect(Math.abs(along - across)).toBeLessThan(1e-9);
  });
});

// ---- the producer (src/physics/eclipse.ts, src/astro/sky.ts shadowGeometry) against the reference and the Canon ----

type V = [number, number, number];
const unitV = (v: readonly number[]) => {
  const l = Math.hypot(v[0]!, v[1]!, v[2]!);
  return [v[0]! / l, v[1]! / l, v[2]! / l] as V;
};

/**
 * What the producer may differ from the reference at a point. The full sweep measured 4.1e-4; the consumers below are
 * held to the rest of the tolerance against the producer.
 */
const PRODUCER_BOUND = 5e-4;

describe('moon.eclipseShadow producer', () => {
  it(`is within ${PRODUCER_BOUND} of the reference across the penumbra, any way the pole leans`, () => {
    // The full sweep (3 distances, 6 poles, 20 304 points) gave 4.1e-4; this is a quarter of it, the worst poles.
    const poles = [unitV([0, 1, 1]), unitV([0.5, 0.612, 0.612])];
    const angles = { sun: 0, earth: 0, separation: 0 },
      out = new Array<number>(16).fill(0);
    let worst = 0;
    for (const D of [384400, 406700])
      for (const pole of poles)
        for (let r = 4300; r <= 8700; r += 200)
          for (let deg = 0; deg < 360; deg += 45) {
            const y = r * Math.cos((deg * Math.PI) / 180),
              z = r * Math.sin((deg * Math.PI) / 180);
            const reference = shadowReference({ point: [-D, y, z], sun: [AU, 0, 0], earth: [0, 0, 0], pole });
            shadowInto(shadowAngles({ earth: [D, -y, -z], sun: [AU + D, -y, -z], pole }, [0, 0, 0], angles), out);
            for (let b = 0; b < 16; b++) worst = Math.max(worst, Math.abs(out[b]! - reference[b]!));
          }
    expect(worst).toBeLessThan(PRODUCER_BOUND);
  });
});

const KYIV = { latitude: 50.4501, longitude: 30.5234, height: 179 };
const UNIFORM = { width: 1, height: 1, luminance: new Float32Array([1]) };

/**
 * The share of the Sun's term of a uniform disc that the shadow leaves, with the producer's S at every sample of an
 * n × n grid: Lommel–Seeliger weights, as the disc is lit.
 */
function fineShare(sky: Sky, n: number) {
  const toMoon = matmul(sky.moon.enuToBody, sky.gcrsToEnu),
    shadow = sky.shadow!;
  const state = {
    earth: mul(toMoon, shadow.earth),
    sun: mul(toMoon, shadow.sun),
    pole: mul(toMoon, shadow.pole),
  };
  const toObserver = unit(mul(sky.moon.enuToBody, scale(sky.moon.direction, -1))),
    toSun = mul(sky.moon.enuToBody, sky.moon.toSun);
  const e1 = unit(cross(toObserver, cross(toSun, toObserver))),
    e2 = cross(toObserver, e1),
    g = Math.acos(dot(toObserver, unit(toSun)));
  const angles = { sun: 0, earth: 0, separation: 0 },
    s = new Array<number>(16).fill(0),
    sum = new Array<number>(16).fill(0);
  let whole = 0;
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const x = ((i + 0.5) * 2) / n - 1,
        y = ((j + 0.5) * 2) / n - 1;
      if (x * x + y * y >= 1) continue;
      const mu = Math.sqrt(1 - x * x - y * y);
      const normal = [0, 1, 2].map((k) => x * e1[k]! + y * e2[k]! + mu * toObserver[k]!) as V;
      const mu0 = dot(normal, toSun);
      if (mu0 <= 0) continue;
      const w = lunarReflection(mu0, mu, g);
      shadowInto(shadowAngles(state, scale(normal, MOON_RADIUS_KM), angles), s);
      whole += w;
      for (let b = 0; b < 16; b++) sum[b]! += w * s[b]!;
    }
  return sum.map((v) => v / whole);
}

describe('moon.eclipseShadow consumers', () => {
  it('leave the uneclipsed Moon exactly as it was', async () => {
    // The full moon of the invariant frames, 17 h after the partial eclipse of 2026 Aug 28.
    const ms = Date.UTC(2026, 7, 28, 21);
    await ephemeris.prepare(instant(ms).tdbSec);
    const l = updateLighting(createLighting(), observeSky(ephemeris, KYIV, ms), UNIFORM);
    expect([...l.moonSunShare]).toEqual(new Array(16).fill(1));
    expect(l.moonGlare).toEqual(l.moonPhotometry!.glare);
  });

  it('leave earthshine only in totality, until eclipse.limb', async () => {
    const ms = Date.parse('2025-03-14T06:58:43Z');
    await ephemeris.prepare(instant(ms).tdbSec);
    const l = updateLighting(createLighting(), observeSky(ephemeris, KYIV, ms), UNIFORM);
    expect([...l.moonSunShare]).toEqual(new Array(16).fill(0));
    const projected = Math.sin(l.moon.angularRadius) ** 2;
    for (let b = 0; b < 16; b++)
      expect(l.moon.irradiance[b]).toBe(projected * (l.moonPhotometry!.opposition[b]! * l.earthshine[b]!));
  });

  it(`integrate the disc within ${tolerance('moon.eclipseShadow')} of the reference: patches, and a cadence of ${ECLIPSE_CADENCE_MS} ms where the flux falls fastest`, async () => {
    const start = Date.parse('2025-03-14T03:50:00Z');
    await ephemeris.prepare(instant(start).tdbSec);
    const sky = (ms: number) => observeSky(ephemeris, KYIV, ms);
    const error = (share: Float64Array, fine: number[]) => Math.max(...fine.map((v, b) => Math.abs(share[b]! - v)));
    let worst = 0;
    // Through the eclipse, each instant integrated afresh.
    for (let ms = start; ms <= Date.parse('2025-03-14T10:10:00Z'); ms += 20 * 60_000) {
      const at = sky(ms);
      worst = Math.max(worst, error(updateLighting(createLighting(), at, UNIFORM).moonSunShare, fineShare(at, 160)));
    }
    // At the umbral contacts the flux falls fastest (2.6e-4 per second): the shadow kept for one cadence.
    for (const contact of ['2025-03-14T05:09:33Z', '2025-03-14T08:47:48Z'])
      for (let t0 = Date.parse(contact) - 30_000; t0 <= Date.parse(contact) + 30_000; t0 += 15_000) {
        const l = updateLighting(createLighting(), sky(t0), UNIFORM);
        for (const f of [0, 0.25, 0.5, 0.75, 0.999]) {
          const at = sky(t0 + f * ECLIPSE_CADENCE_MS);
          updateLighting(l, at, UNIFORM);
          expect(l.moonShadowMs).toBe(t0);
          worst = Math.max(worst, error(l.moonSunShare, fineShare(at, 160)));
        }
      }
    expect(worst + PRODUCER_BOUND).toBeLessThan(tolerance('moon.eclipseShadow'));
  }, 120_000);
});

describe('moon.eclipseShadow on the GPU', () => {
  it(`its table, read at each point's own angles, stays within the tolerance less the producer's bound`, () => {
    // Points over the Moon's near side, the Moon anywhere across the penumbra: the table is made for its centre.
    const angles = { sun: 0, earth: 0, separation: 0 },
      centre = { sun: 0, earth: 0, separation: 0 };
    const exact = new Float64Array(16),
      read = new Float64Array(16),
      table = new Float32Array(SHADOW_NODES * 16);
    let worst = 0;
    for (const D of [356500, 406700])
      for (const pole of [unitV([0, 0, 1]), unitV([0.5, 0.612, 0.612])])
        for (let r = 2000; r <= 9500; r += 250)
          for (let deg = 0; deg < 360; deg += 60) {
            const y = r * Math.cos((deg * Math.PI) / 180),
              z = r * Math.sin((deg * Math.PI) / 180);
            const state = { earth: [D, -y, -z] as V, sun: [AU + D, -y, -z] as V, pole };
            shadowTableInto(shadowAngles(state, [0, 0, 0], centre), table);
            for (let i = 1; i <= 4; i++)
              for (let k = 0; k < 8; k++) {
                const th = (i * Math.PI) / 9,
                  ph = (k * Math.PI) / 4;
                const p = scale(
                  [Math.cos(th), Math.sin(th) * Math.cos(ph), Math.sin(th) * Math.sin(ph)],
                  MOON_RADIUS_KM,
                );
                shadowInto(shadowAngles(state, p, angles), exact);
                shadowFromTable(table, angles, read);
                for (let b = 0; b < 16; b++) worst = Math.max(worst, Math.abs(exact[b]! - read[b]!));
              }
          }
    // Measured 1.6e-4.
    expect(worst + PRODUCER_BOUND).toBeLessThan(tolerance('moon.eclipseShadow'));
  });

  it("is given the geometry and table on the Moon's axes, as the shader reads them", async () => {
    const ms = Date.parse('2025-03-14T05:30:00Z');
    await ephemeris.prepare(instant(ms).tdbSec);
    const sky = observeSky(ephemeris, KYIV, ms);
    const l = updateLighting(createLighting(), sky, UNIFORM);
    expect(l.moonShadowActive).toBe(true);
    const g = l.moonShadow;
    const onMoon = {
      earth: [g[0]!, g[1]!, g[2]!] as V,
      sun: [g[4]!, g[5]!, g[6]!] as V,
      pole: [g[8]!, g[9]!, g[10]!] as V,
    };
    expect([g[3], g[7], g[11], g[12]]).toEqual(
      [SOLID_EARTH.equatorialKm, SOLID_EARTH.polarKm, 695700, MOON_RADIUS_KM].map(Math.fround),
    );
    // The same points, from the sky's own geometry in the GCRS.
    const toGcrs = matmul(sky.moon.enuToBody, sky.gcrsToEnu);
    const angles = { sun: 0, earth: 0, separation: 0 },
      exact = new Float64Array(16),
      read = new Float64Array(16);
    let worst = 0,
      shaded = 0;
    for (let i = 0; i < 400; i++) {
      const th = Math.acos(1 - (2 * (i + 0.5)) / 400),
        ph = i * 2.399963;
      const n: V = [Math.sin(th) * Math.cos(ph), Math.sin(th) * Math.sin(ph), Math.cos(th)];
      const gcrs = [0, 1, 2].map(
        (k) => (toGcrs[0][k]! * n[0] + toGcrs[1][k]! * n[1] + toGcrs[2][k]! * n[2]) * MOON_RADIUS_KM,
      ) as V;
      shadowInto(shadowAngles(sky.shadow!, gcrs, angles), exact);
      shadowFromTable(g, shadowAngles(onMoon, scale(n, MOON_RADIUS_KM), angles), read, 16);
      for (let b = 0; b < 16; b++) worst = Math.max(worst, Math.abs(exact[b]! - read[b]!));
      if (exact[6]! < 1) shaded++;
    }
    expect(shaded).toBeGreaterThan(50);
    expect(worst + PRODUCER_BOUND).toBeLessThan(tolerance('moon.eclipseShadow'));
  });
});

const canon = JSON.parse(readFileSync(projectPath('tests/fixtures/eclipse-canon.json'), 'utf8')) as {
  danjon: number;
  eclipses: { name: string; deltaT: number; contactsUT: Record<string, string> }[];
};
const J2000_TT_MS = Date.UTC(2000, 0, 1, 12);
const ephemeris = loadEphemeris();

/** The Moon's centre when the light that reaches the geocentre at `t` left it, and the geocentre at `t`. */
function geocentric(chunk: EphemerisChunk, tdb: number) {
  const earth = chunk.positionInto(NAIF.earth, tdb, [0, 0, 0]) as V;
  const moon: V = [0, 0, 0];
  let light = 0;
  for (let i = 0; i < 4; i++) {
    chunk.positionInto(NAIF.moon, tdb - light, moon);
    light = Math.hypot(moon[0] - earth[0], moon[1] - earth[1], moon[2] - earth[2]) / C_KM_S;
  }
  return { earth, moon, light };
}

/** Points of the lunar limb seen from the geocentre: normals tangent to the line of sight, as offsets in km. */
function limb(earth: V, moon: V, count: number, around?: { at: number; width: number }) {
  const u = unitV([earth[0] - moon[0], earth[1] - moon[1], earth[2] - moon[2]]);
  const L = Math.hypot(earth[0] - moon[0], earth[1] - moon[1], earth[2] - moon[2]);
  const a = unitV(Math.abs(u[2]) < 0.9 ? [-u[1], u[0], 0] : [0, -u[2], u[1]]);
  const b: V = [u[1] * a[2] - u[2] * a[1], u[2] * a[0] - u[0] * a[2], u[0] * a[1] - u[1] * a[0]];
  const k = MOON_RADIUS_KM / L,
    s = Math.sqrt(1 - k * k);
  return Array.from({ length: count }, (_, i) => {
    const psi = around ? around.at + around.width * (count > 1 ? i / (count - 1) - 0.5 : 0) : (i * 2 * Math.PI) / count;
    return {
      psi,
      p: [0, 1, 2].map((j) => MOON_RADIUS_KM * (k * u[j]! + s * (Math.cos(psi) * a[j]! + Math.sin(psi) * b[j]!))) as V,
    };
  });
}

/** The producer's contact: the root of a margin over the limb (radians; negative inside), bisected to 10 ms. */
async function producerContact(name: string, guessMs: number, occulter: Occulter) {
  const chunk = await ephemeris.prepare(instant(guessMs).tdbSec);
  const angles = { sun: 0, earth: 0, separation: 0 };
  const margin = (ms: number) => {
    const t = instant(ms);
    const { earth, moon, light } = geocentric(chunk, t.tdbSec);
    const state = shadowGeometry(chunk, t.tdbSec - light, earthOrientation(t).gcrsToEarth[2]);
    let low = Infinity,
      high = -Infinity,
      at = 0,
      atHigh = 0;
    for (const { psi, p } of limb(earth, moon, 1440)) {
      shadowAngles(state, p, angles, occulter);
      const m =
        name[0] === 'P' ? angles.separation - angles.sun - angles.earth : angles.separation + angles.sun - angles.earth;
      if (m < low) [low, at] = [m, psi];
      if (m > high) [high, atHigh] = [m, psi];
    }
    return name === 'U2' || name === 'U3' ? { value: high, psi: atHigh } : { value: low, psi: at };
  };
  let lo = guessMs - 900e3,
    hi = guessMs + 900e3;
  const inside = margin(lo).value < 0;
  expect(margin(hi).value < 0, `${name} is bracketed`).not.toBe(inside);
  while (hi - lo > 10) {
    const mid = (lo + hi) / 2;
    if (margin(mid).value < 0 === inside) lo = mid;
    else hi = mid;
  }
  const ms = (lo + hi) / 2;
  return { ms, psi: margin(ms).psi, chunk };
}

/**
 * The reference's own geometry at a UTC instant, by its own light-time iteration: the Moon's limb point, the Earth
 * when sunlight passed it, the Sun when that light left.
 */
function referenceGeometry(chunk: EphemerisChunk, ms: number, psi: number): ShadowGeometry {
  const t = instant(ms);
  const { earth, moon, light } = geocentric(chunk, t.tdbSec);
  const tm = t.tdbSec - light;
  const { p } = limb(earth, moon, 1, { at: psi, width: 0 })[0]!;
  const point: V = [moon[0] + p[0], moon[1] + p[1], moon[2] + p[2]];
  const e: V = [0, 0, 0],
    s: V = [0, 0, 0];
  let te = tm,
    ts = tm;
  for (let i = 0; i < 3; i++) {
    chunk.positionInto(NAIF.earth, te, e);
    te = tm - Math.hypot(e[0] - point[0], e[1] - point[1], e[2] - point[2]) / C_KM_S;
  }
  for (let i = 0; i < 4; i++) {
    chunk.positionInto(NAIF.sun, ts, s);
    ts = te - Math.hypot(s[0] - e[0], s[1] - e[1], s[2] - e[2]) / C_KM_S;
  }
  return { point, sun: s, earth: e, pole: earthOrientation(t).gcrsToEarth[2] as V };
}

describe('moon.eclipseContacts', () => {
  const tdOf = (iso: string, deltaT: number) => (Date.parse(`${iso}Z`) - J2000_TT_MS) / 1000 + deltaT;

  for (const e of canon.eclipses)
    it(`${e.name}: the solid Earth's contacts change the reference's shadow within ${tolerance('moon.eclipseContacts')} s`, async () => {
      const step = tolerance('moon.eclipseContacts') * 1000;
      for (const [name, iso] of Object.entries(e.contactsUT)) {
        const { ms, psi, chunk } = await producerContact(name, Date.parse(`${iso}Z`), SOLID_EARTH);
        // Before and after, the reference must say different things about the limb around the producer's point.
        const say = (at: number) =>
          [-0.02, -0.01, 0, 0.01, 0.02].map((d) => shadowReference(referenceGeometry(chunk, at, psi + d)));
        const zero = (s: number[]) => s.every((v) => v === 0),
          full = (s: number[]) => s.every((v) => v === 1);
        const [before, after] = [say(ms - step), say(ms + step)];
        const entering = name.endsWith('1') || name === 'U2';
        if (name[0] === 'P') {
          expect(before.every(full), name).toBe(entering);
          expect(after.every(full), name).toBe(!entering);
        } else if (name === 'U2' || name === 'U3') {
          expect(zero(before[2]!), name).toBe(name === 'U3');
          expect(zero(after[2]!), name).toBe(name === 'U2');
        } else {
          expect(before.some(zero), name).toBe(!entering);
          expect(after.some(zero), name).toBe(entering);
        }
      }
    }, 120_000);

  it(`agrees with the NASA Canon under its Danjon rule within ${tolerance('moon.eclipseContacts', 'canon')} s (peer)`, async () => {
    const danjon = { equatorialKm: WGS84_A_KM * canon.danjon, polarKm: WGS84_A_KM * canon.danjon };
    let worst = 0;
    for (const e of canon.eclipses)
      for (const [name, iso] of Object.entries(e.contactsUT)) {
        const { ms } = await producerContact(name, Date.parse(`${iso}Z`), danjon);
        worst = Math.max(worst, Math.abs(instant(ms).ttSec - tdOf(iso, e.deltaT)));
      }
    expect(worst).toBeLessThan(tolerance('moon.eclipseContacts', 'canon'));
  }, 120_000);
});
