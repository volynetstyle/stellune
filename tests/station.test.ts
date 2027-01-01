// The space station as the planetarium shows it: the estimate of its light (src/physics/stationLight.ts), its passes as the card
// tells them against NASA's list of sightings, its path, and what of its files is believed.
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { digest } from '../src/asset.ts';
import {
  ABOVE,
  findPasses,
  offBy,
  pathOf,
  upcoming,
  type StationPass,
  type Watch,
} from '../src/app/objects/stationPass.ts';
import type { Site } from '../src/astro/earth.ts';
import { Orbit, readOrbit } from '../src/astro/orbit.ts';
import { instant } from '../src/astro/time.ts';
import { DEG, norm } from '../src/astro/vec.ts';
import { SPREAD, stationMagnitude } from '../src/physics/stationLight.ts';
import { readWeeks } from '../src/services/orbits.ts';
import { loadEphemeris, projectPath } from './helpers.ts';

const { cities, sightings } = JSON.parse(readFileSync(projectPath('tests/fixtures/iss.json'), 'utf8')) as {
  cities: Record<string, Site>;
  sightings: { list: { city: string; utc: string; highest: number }[] };
};
const bytes = new Uint8Array(readFileSync(projectPath('tests/fixtures/iss.sorb'))).buffer;
const orbit = new Orbit(readOrbit(bytes)),
  ephemeris = loadEphemeris();
await ephemeris.prepare(instant(Date.UTC(2026, 11, 30)).tdbSec);

const HOUR = 3_600_000,
  from = Date.UTC(2026, 11, 29),
  to = from + 96 * HOUR;
const watch = (city: string): Watch => ({ orbit, ephemeris, site: cities[city]!, dut1: 0 });
const at = (magnitude: number | undefined) => magnitude ?? NaN;

describe('the estimate of its light', () => {
  const light = { phaseAngle: 90 * DEG, distanceKm: 1000, daylight: 50 };

  it('is the mean of the six measured passes, and they lie within its spread', () => {
    expect(stationMagnitude(light)).toBeCloseTo(-0.67, 6);
    // V at 1000 km: by phase, the least and the most of what was measured there (lab/iss-light/PARANAL.md).
    for (const [phase, least, most] of [
      [42.5, -1.68, -0.91],
      [67.5, -1.46, -1.4],
      [92.5, -1.21, -0.37],
      [107.5, -0.98, 0.15],
      [127.5, -0.51, -0.51],
    ] as const) {
      const v = at(stationMagnitude({ ...light, phaseAngle: phase * DEG }));
      expect(Math.max(v - least, most - v), `${phase}°`).toBeLessThan(SPREAD);
    }
  });

  it('follows the distance, and nothing outside the phases that were measured', () => {
    expect(at(stationMagnitude({ ...light, distanceKm: 500 })) - at(stationMagnitude(light))).toBeCloseTo(-1.505, 3);
    const v = (phase: number) => stationMagnitude({ ...light, phaseAngle: phase * DEG });
    expect(v(170)).toBe(v(130));
    expect(v(5)).toBe(v(25));
  });

  it('goes out without a step as the Sun sets for it', () => {
    let last = at(stationMagnitude(light));
    for (let daylight = 5; daylight > -0.95; daylight -= 0.01) {
      const v = at(stationMagnitude({ ...light, daylight }));
      expect(v).toBeGreaterThanOrEqual(last);
      expect(v - last).toBeLessThan(0.2);
      last = v;
    }
    expect(stationMagnitude({ ...light, daylight: -1 })).toBeUndefined();
  });
});

const now = async () => {};
describe('its passes', () => {
  it('has those of the list of NASA among the ones that are seen', async () => {
    for (const city of ['Vienna', 'Toronto', 'Quito']) {
      const found = (await findPasses(watch(city), from, to, Infinity, now)).filter((pass) => pass.seen);
      // Whether one just reaches 10° depends on the place in the city.
      for (const { utc, highest } of sightings.list.filter((s) => s.city === city && s.highest > 11)) {
        const said = Date.parse(utc);
        if (said > to - HOUR) continue;
        const ours = found.find(({ seen }) => Math.abs(seen!.from.utcMs - said) < 90_000);
        expect(ours, `${city} ${utc}`).toBeDefined();
        // Nobody has measured these. It is fainter than Venus at its best, and plainly seen.
        expect(ours!.seen!.magnitude).toBeGreaterThan(-5);
        expect(ours!.seen!.magnitude).toBeLessThan(3);
      }
    }
  });

  it('tells each once, whole, in the order of time, however the search is cut', async () => {
    const all = await findPasses(watch('Kiev'), from, to, Infinity, now),
      later = await findPasses(watch('Kiev'), from + 1.3 * HOUR, to, Infinity, now);
    expect(all.length).toBeGreaterThan(10);
    for (const [i, pass] of all.entries()) {
      expect(pass.highest.elevation).toBeGreaterThanOrEqual(ABOVE);
      expect(pass.to.utcMs).toBeGreaterThan(pass.from.utcMs);
      if (i) expect(pass.from.utcMs).toBeGreaterThan(all[i - 1]!.to.utcMs);
      expect(!!pass.seen).toBe(!pass.unseen);
    }
    const times = (passes: StationPass[]) =>
      passes.filter((p) => p.from.utcMs > from + 2 * HOUR).map((p) => p.highest.utcMs);
    const same = times(all);
    expect(times(later)).toHaveLength(same.length);
    times(later).forEach((ms, i) => expect(Math.abs(ms - same[i]!)).toBeLessThan(500));
  });

  it('ends the search once enough of them are seen', async () => {
    const some = await findPasses(watch('Toronto'), from, to, 1, now);
    expect(some.filter((pass) => pass.seen).length).toBeGreaterThanOrEqual(1);
    expect(some.at(-1)!.to.utcMs).toBeLessThan(from + 24 * HOUR);
  });

  it('shows the one that goes on, and else the next that is seen', async () => {
    const all = await findPasses(watch('Toronto'), from, to, Infinity, now),
      hidden = all.find((pass) => !pass.seen)!;
    expect(upcoming(all, hidden.highest.utcMs)).toBe(hidden);
    const after = hidden.to.utcMs + HOUR / 2;
    expect(upcoming(all, after)).toBe(all.find((pass) => pass.seen && pass.to.utcMs > after));
    expect(upcoming([], from)).toBeUndefined();
  });

  it('draws its path from horizon to horizon, with every minute on it', async () => {
    const pass = (await findPasses(watch('Toronto'), from, to, 1, now)).find((p) => p.seen)!,
      path = pathOf(watch('Toronto'), pass);
    expect(path[0]!.utcMs).toBeLessThan(pass.from.utcMs);
    expect(path.at(-1)!.utcMs).toBeGreaterThan(pass.to.utcMs);
    for (const end of [path[0]!, path.at(-1)!]) expect(Math.abs(end.direction[2])).toBeLessThan(0.03);
    for (const { direction } of path) expect(norm(direction)).toBeCloseTo(1, 9);
    expect(path.filter(({ utcMs }) => utcMs % 60_000 === 0).length).toBeGreaterThan(8);
    expect(path.some(({ lit }) => lit)).toBe(true);
  });

  it('says more doubt of an older forecast', () => {
    const day = 24 * HOUR;
    expect([0, 3 * day, 7 * day, 14 * day].map(offBy)).toEqual([2, 5, 25, 120]);
  });
});

describe('its files', () => {
  const sha256 = 'a'.repeat(64),
    week = { file: 'iss-2026-12-28-abc.sorb', start: 1, end: 2, bytes: 10, sha256 };
  const manifest = (...chunks: unknown[]) => ({ frame: 'EME2000', chunks });
  afterEach(() => vi.unstubAllGlobals());

  it('takes from a manifest only what one can hold', () => {
    const early = { ...week, start: 0, end: 1 };
    expect(readWeeks(manifest(week, early))).toEqual([early, week]);
    for (const bad of [
      { ...week, file: '../elsewhere.sorb' },
      { ...week, bytes: 1e9 },
      { ...week, sha256: 'abc' },
      { ...week, end: 1 },
      null,
    ])
      expect(readWeeks(manifest(bad, week))).toEqual([week]);
    for (const nothing of [undefined, {}, manifest(), { ...manifest(week), frame: 'ITRF' }])
      expect(() => readWeeks(nothing)).toThrow();
  });

  it('reads the weeks of a time once, tries again when the branch has changed, and refuses other bytes', async () => {
    vi.resetModules();
    const { readWay } = await import('../src/services/orbits.ts');
    const good = {
      ...week,
      start: orbit.pieces[0]!.from,
      end: orbit.pieces.at(-1)!.to,
      bytes: bytes.byteLength,
      sha256: await digest(bytes),
    };
    const asked: string[] = [];
    let file = 'iss-old.sorb';
    vi.stubGlobal('fetch', async (url: string) => {
      const name = url.split('/').at(-1)!;
      asked.push(name);
      if (name === 'manifest.json') {
        const answer = Response.json(manifest({ ...good, file }));
        file = 'iss-new.sorb';
        return answer;
      }
      return name === 'iss-new.sorb' ? new Response(bytes.slice(0)) : new Response(null, { status: 404 });
    });
    const t = instant(from).ttSec;
    expect((await readWay(t, t + 1))!.pieces).toHaveLength(orbit.pieces.length);
    expect(asked).toEqual(['manifest.json', 'iss-old.sorb', 'manifest.json', 'iss-new.sorb']);
    await readWay(t, t + 1);
    expect(asked).toHaveLength(4);
    expect(await readWay(0, 1)).toBeUndefined();
  });
});
