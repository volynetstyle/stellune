// satellite.place, satellite.direction, satellite.sunlight and satellite.pass: the space station on the ground's axes against
// NASA's own word on its files, in the sky against JPL Horizons, in the shadow of the Earth against the rays of spec/eclipse.ts,
// and its passes against a look every second and NASA's list of sightings.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { shadowReference } from '../spec/eclipse.ts';
import { tolerance } from '../spec/semantics.ts';
import {
  earthOrientation,
  EME2000_TO_GCRS,
  horizontal,
  observerFrame,
  type EarthOrientationParameters,
  type Site,
} from '../src/astro/earth.ts';
import { C_KM_S } from '../src/astro/apparent.ts';
import { NAIF } from '../src/astro/ephemeris.ts';
import { Orbit, readOrbit } from '../src/astro/orbit.ts';
import { passes, timesAbove, type Pass } from '../src/astro/passes.ts';
import { observeSatellite } from '../src/astro/satellite.ts';
import { instant } from '../src/astro/time.ts';
import { DEG, dot, matmul, mul, sub, transpose, unit, type Vec3 } from '../src/astro/vec.ts';
import { nearShadowAngles, shadowInto } from '../src/physics/eclipse.ts';
import { loadEphemeris, projectPath, separationArcsec } from './helpers.ts';

type Row = readonly number[];
interface Fixture {
  ascending: {
    publication: string;
    utc: string;
    longitudeDeg: number;
    nodes: Row[];
  }[];
  horizons: {
    eop: Required<EarthOrientationParameters>[];
    nodes: Row[];
    sites: Record<string, { site: Site; samples: (readonly [number, number, number, number])[] }>;
  };
  cities: Record<string, Site>;
  sightings: {
    list: { city: string; utc: string; minutes: string; highest: number; enters: string; exits: string }[];
  };
}
const fixture = JSON.parse(readFileSync(projectPath('tests/fixtures/iss.json'), 'utf8')) as Fixture;
const ephemeris = loadEphemeris();
await ephemeris.prepare(instant(Date.UTC(2026, 11, 30)).tdbSec);

const orbitOf = (rows: Row[]) =>
  new Orbit([{ from: rows[0]![0]!, to: rows.at(-1)![0]!, published: 0, nodes: Float64Array.from(rows.flat()) }]);
const bytes = readFileSync(projectPath('tests/fixtures/iss.sorb'));
const station = new Orbit(readOrbit(new Uint8Array(bytes).buffer));

describe('satellite.place', () => {
  it(`crosses the equator where and when NASA says, within ${tolerance('satellite.place')} m`, () => {
    // NASA takes UTC for UT1 there and leaves the pole where it is, so that is done here as well. With UT1 and the pole of the
    // IERS its longitudes would be up to 58 m away, each by as much as the Earth turns in UT1 − UTC.
    for (const { publication, utc, longitudeDeg, nodes } of fixture.ascending) {
      const orbit = orbitOf(nodes);
      const fixedAt = (ms: number) => {
        const t = instant(ms),
          state: Vec3 = [0, 0, 0];
        orbit.stateInto(t.ttSec, state);
        return mul(matmul(earthOrientation(t).gcrsToEarth, EME2000_TO_GCRS), state);
      };
      const ms = Date.parse(`${utc}Z`),
        [x, y, z] = fixedAt(ms);
      const longitude = Math.atan2(y, x) / DEG,
        aside = (((longitude - longitudeDeg + 540) % 360) - 180) * DEG * Math.hypot(x, y) * 1000;
      expect(Math.hypot(aside, z * 1000), publication).toBeLessThan(tolerance('satellite.place'));
    }
    expect(fixture.ascending.length).toBeGreaterThan(8);
  });
});

describe('satellite.direction', () => {
  // Its vectors are in the ICRF; an orbit here is on the axes of a NASA file.
  const turn = transpose(EME2000_TO_GCRS);
  const orbit = orbitOf(
    fixture.horizons.nodes.map(([t, x, y, z, vx, vy, vz]) => [
      t!,
      ...mul(turn, [x!, y!, z!]),
      ...mul(turn, [vx!, vy!, vz!]),
    ]),
  );
  const [early, , late] = fixture.horizons.eop,
    day = Date.UTC(2026, 11, 30);
  const eopAt = (ms: number) => {
    const f = (ms - day) / 86_400_000,
      mix = (k: 'dut1' | 'xp' | 'yp') => early![k] + (late![k] - early![k]) * f;
    return { dut1: mix('dut1'), xp: mix('xp'), yp: mix('yp') };
  };
  for (const [name, { site, samples }] of Object.entries(fixture.horizons.sites))
    it(`${name}: within ${tolerance('satellite.direction')}″ of Horizons, and a metre of its range`, () => {
      let apart = 0,
        range = 0;
      for (const [ms, azimuth, elevation, km] of samples) {
        const eop = eopAt(ms),
          t = instant(ms, eop.dut1),
          chunk = ephemeris.chunk(t.tdbSec),
          frame = observerFrame(site, t, eop);
        const { direction, distanceKm } = observeSatellite(orbit, chunk, frame, t)!;
        // Horizons has the site where the pole has moved it to, but of its horizon and its north it turns the meridian alone, by
        // what the pole does to the longitude. Its latitude stays, and north is where the axis of the instant points. What is
        // seen from there is up to 1″ away, and so ours is put on the same axes.
        const lambda = site.longitude * DEG,
          turned = (eop.xp * Math.sin(lambda) + eop.yp * Math.cos(lambda)) * Math.tan(site.latitude * DEG),
          axes = observerFrame({ ...site, longitude: site.longitude + turned / 3600 }, t, { dut1: eop.dut1 }).gcrsToEnu,
          theirs = horizontal(mul(matmul(axes, transpose(frame.gcrsToEnu)), direction));
        apart = Math.max(apart, separationArcsec(theirs.azimuth / DEG, theirs.elevation / DEG, azimuth, elevation));
        // It measures from where the observer is now to where the satellite was as the light left, on axes that do not go with
        // the Earth, which has gone on in the meantime: that makes up to 240 m, one part in ten thousand.
        const { velocity } = chunk.state(NAIF.earth, t.tdbSec),
          ahead = dot(mul(frame.gcrsToEnu, velocity), direction) / C_KM_S;
        range = Math.max(range, Math.abs(distanceKm * (1 - ahead) - km) * 1000);
      }
      expect(samples.length).toBeGreaterThan(10);
      expect(apart).toBeLessThan(tolerance('satellite.direction'));
      expect(range).toBeLessThan(1);
    });

  it('is not given where the orbit is not known', () => {
    const t = instant(Date.UTC(2027, 1, 1));
    const { site } = fixture.horizons.sites.kyiv!;
    expect(observeSatellite(orbit, ephemeris.chunk(t.tdbSec), observerFrame(site, t), t)).toBeUndefined();
  });
});

const AU = 149597870.7;

describe('satellite.sunlight', () => {
  it(`is within ${tolerance('satellite.sunlight')} of the reference around the Earth, from 200 to 36 000 km up`, () => {
    const angles = { sun: 0, earth: 0, separation: 0 },
      out = new Float64Array(16);
    let worst = 0,
      partial = 0;
    const sun: Vec3 = [AU, 0, 0];
    for (const radius of [6578, 6790, 7400, 12000, 42164])
      for (const pole of [
        [0, 0, 1],
        unit([0.4, 0, 0.917]),
        unit([0.2, 0.69, 0.69]),
        unit([-0.39, 0.5, 0.77]),
      ] as Vec3[])
        for (let around = 0; around < 360; around += 30) {
          const side: Vec3 = [0, Math.cos(around * DEG), Math.sin(around * DEG)];
          /** A place behind the Earth, by the angle from the axis of the shadow. */
          const place = (angle: number): Vec3 => [
            -radius * Math.cos(angle),
            radius * Math.sin(angle) * side[1],
            radius * Math.sin(angle) * side[2],
          ];
          const anglesAt = (angle: number) => {
            const p = place(angle);
            return nearShadowAngles(
              { earth: [-p[0], -p[1], -p[2]], sun: [sun[0] - p[0], sun[1] - p[1], sun[2] - p[2]], pole },
              angles,
            );
          };
          // Where the centre of the Sun is on the limb.
          let low = 0,
            high = Math.PI / 2;
          for (let i = 0; i < 50; i++) {
            const middle = (low + high) / 2,
              a = anglesAt(middle);
            if (a.separation > a.earth) high = middle;
            else low = middle;
          }
          for (const step of [-1.1, -0.9, -0.6, -0.3, 0, 0.3, 0.6, 0.9, 1.1]) {
            const angle = low + (step * 696000) / AU;
            shadowInto(anglesAt(angle), out);
            const reference = shadowReference({ point: place(angle), sun, earth: [0, 0, 0], pole });
            for (let b = 0; b < 16; b++) worst = Math.max(worst, Math.abs(out[b]! - reference[b]!));
            if (reference[6]! > 0 && reference[6]! < 1) partial++;
          }
        }
    expect(partial).toBeGreaterThan(1000);
    expect(worst).toBeLessThan(tolerance('satellite.sunlight'));
  }, 120_000);
});

describe('satellite.pass', () => {
  const eop = fixture.horizons.eop[0]!,
    from = Date.UTC(2026, 11, 29, 12),
    to = from + 86_400_000;
  /** The elevation, and the share of the Sun's light by the reference, which shares no code with what is tested. */
  const look = (site: Site, ms: number) => {
    const t = instant(ms, eop.dut1),
      chunk = ephemeris.chunk(t.tdbSec),
      frame = observerFrame(site, t, eop);
    return { seen: observeSatellite(station, chunk, frame, t)!, t, chunk, frame };
  };
  const elevation = (site: Site, ms: number) => horizontal(look(site, ms).seen.direction).elevation;
  const sunlit = (site: Site, ms: number) => {
    const { chunk, t, frame } = look(site, ms);
    const state: Vec3 = [0, 0, 0];
    station.stateInto(t.ttSec, state);
    // On axes that go with the Earth its light comes from where the Sun was against the Earth, both as the light left.
    const then = t.tdbSec - 499,
      sun = chunk.state(NAIF.sun, then).position,
      earth = chunk.state(NAIF.earth, then).position;
    return shadowReference({
      point: mul(EME2000_TO_GCRS, state),
      sun: sub(sun, earth),
      earth: [0, 0, 0],
      pole: frame.orientation.gcrsToEarth[2],
    })[6]!;
  };

  for (const [name, { site }] of Object.entries(fixture.horizons.sites))
    for (const above of [0, 10])
      it(`${name}, over ${above}°: finds what a look every second finds, within ${tolerance('satellite.pass')} s`, () => {
        const found = passes({ orbit: station, ephemeris, site, eop, above: above * DEG }, from, to);
        const crossings: number[] = [],
          highest: number[] = [];
        let before = elevation(site, from) - above * DEG,
          top = before;
        for (let ms = from + 1000; ms <= to; ms += 1000) {
          const now = elevation(site, ms) - above * DEG;
          if (now >= 0 !== before >= 0) {
            crossings.push(ms - (1000 * now) / (now - before));
            if (now < 0) highest.push(top);
            top = now;
          }
          top = Math.max(top, now);
          before = now;
        }
        const edges = found.flatMap(({ rise, set }) => [rise?.utcMs, set?.utcMs]).filter((t) => t !== undefined);
        expect(edges).toHaveLength(crossings.length);
        const worst = Math.max(0, ...edges.map((t, i) => Math.abs(t - crossings[i]!) / 1000));
        expect(worst).toBeLessThan(tolerance('satellite.pass'));
        // A look every second is at most half a second from the top, where the height is flat.
        for (const { rise, highest: at, set } of found)
          if (rise && set)
            expect(Math.min(...highest.map((h) => Math.abs(h + above * DEG - at.elevation)))).toBeLessThan(0.1 * DEG);
      }, 120_000);

  it('finds the times above as the passes have them, where nobody asks for more', () => {
    for (const { site } of Object.values(fixture.horizons.sites))
      for (const above of [-1, 10]) {
        const search = { orbit: station, ephemeris, site, eop, above: above * DEG },
          whole = passes(search, from, to).map(({ rise, set }) => [rise?.utcMs ?? from, set?.utcMs ?? to] as const),
          times = timesAbove(search, from, to);
        expect(times).toHaveLength(whole.length);
        times.forEach((time, i) =>
          time.forEach((t, k) => expect(Math.abs(t - whole[i]![k]!)).toBeLessThanOrEqual(250)),
        );
      }
  });

  it('has it in sunlight exactly while more than half of the Sun shines on it', () => {
    const end = to + 4 * 86_400_000;
    const edges = { in: 0, out: 0 };
    for (const name of ['kyiv', 'quito']) {
      const { site } = fixture.horizons.sites[name]!;
      for (const { rise, set, sunlit: lit } of passes({ orbit: station, ephemeris, site, eop, above: 0 }, from, end))
        for (const stretch of lit)
          stretch.forEach((edge, i) => {
            if ([rise?.utcMs, set?.utcMs, from, end].includes(edge)) return;
            edges[i ? 'out' : 'in']++;
            // The Sun takes eight or nine seconds to go over the limb.
            const [dark, half, whole] = [-6, 0, 6].map((s) => sunlit(site, edge + (i ? -s : s) * 1000));
            expect([dark, whole]).toEqual([0, 1]);
            expect(Math.abs(half! - 0.5)).toBeLessThan(0.01);
          });
    }
    expect(edges.in).toBeGreaterThan(3);
    expect(edges.out).toBeGreaterThan(3);
  });

  it(`agrees with NASA's list of sightings within ${tolerance('satellite.pass', 'sightings')} s of the minute`, () => {
    const byCity = new Map<string, Pass[]>();
    const start = Date.UTC(2026, 11, 28, 13),
      end = Date.UTC(2027, 0, 3, 23, 50);
    let worst = 0,
      compared = 0;
    for (const { city, utc, highest } of fixture.sightings.list) {
      // Whether a pass just reaches 10° depends on the place in the city, which NASA does not tell.
      if (highest < 11) continue;
      const site = fixture.cities[city]!,
        said = Date.parse(utc);
      let list = byCity.get(city);
      if (!list)
        byCity.set(city, (list = passes({ orbit: station, ephemeris, site, eop, above: 10 * DEG }, start, end)));
      // The stretch over 10° in sunlight that begins nearest to the minute it says.
      const ours = list
        .flatMap((pass) => pass.sunlit.map(([a, b]) => ({ a, b, top: pass.highest })))
        .sort((p, q) => Math.abs(p.a - said) - Math.abs(q.a - said))[0]!;
      worst = Math.max(worst, (said - ours.a) / 1000, (ours.a - said) / 1000 - 60);
      compared++;
      // It gives whole degrees.
      if (ours.top.utcMs > ours.a && ours.top.utcMs < ours.b)
        expect(Math.abs(ours.top.elevation / DEG - highest), `${city} ${utc}`).toBeLessThan(1.5);
    }
    expect(compared).toBeGreaterThan(50);
    expect(worst).toBeLessThan(tolerance('satellite.pass', 'sightings'));
  });
});
