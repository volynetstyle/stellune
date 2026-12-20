import { describe, expect, it, vi } from 'vitest';
import { verified } from '../src/asset.ts';
import { earthOrientation } from '../src/astro/earth.ts';
import { Ephemeris, NAIF } from '../src/astro/ephemeris.ts';
import { bodyFrame } from '../src/astro/bodies.ts';
import { matmul, rotX, rotZ, type Vec3 } from '../src/astro/vec.ts';
import { instant } from '../src/astro/time.ts';
import { tolerance } from '../spec/semantics.ts';
import { loadEphemeris } from './helpers.ts';

/** TDB − TT, USNO Circular 179 eq. 2.6 (Fairhead & Bretagnon 1990), about 10 µs over 1600–2200. T in TT centuries. */
const tdbMinusTt = (T: number) =>
  0.001657 * Math.sin(628.3076 * T + 6.2401) +
  0.000022 * Math.sin(575.3385 * T + 4.297) +
  0.000014 * Math.sin(1256.6152 * T + 6.1969) +
  0.000005 * Math.sin(606.9777 * T + 4.0212) +
  0.000005 * Math.sin(52.9691 * T + 0.4444) +
  0.000002 * Math.sin(21.3299 * T + 5.5431) +
  0.00001 * T * Math.sin(628.3076 * T + 4.249);

describe('time scales', () => {
  it('follows the leap-second table', () => {
    const t = instant(Date.UTC(2026, 0, 1));
    expect(t.ttSec - (Date.UTC(2026, 0, 1) - Date.UTC(2000, 0, 1, 12)) / 1000).toBeCloseTo(37 + 32.184, 6);
    expect(Math.abs(t.tdbSec - t.ttSec)).toBeLessThan(0.0017);
  });
  it(`TDB − TT within ${tolerance('time.scales') * 1e6} µs of the Fairhead & Bretagnon series, 1972–2100`, () => {
    let worst = 0;
    for (let ms = Date.UTC(1972, 0, 1); ms < Date.UTC(2100, 0, 1); ms += 86_400_000 * 1.37) {
      const t = instant(ms);
      worst = Math.max(worst, Math.abs(t.tdbSec - t.ttSec - tdbMinusTt(t.ttSec / 86400 / 36525)));
    }
    console.log(`TDB − TT: worst ${(worst * 1e6).toFixed(1)} µs`);
    expect(worst).toBeLessThan(tolerance('time.scales'));
  });
  it('is a function of the instant only', () => {
    expect(instant(1.7e12 + 0.5).ttSec - instant(1.7e12).ttSec).toBeCloseTo(0.0005, 6);
  });
  it('carries UT1 − UTC into the Earth rotation, even at the same TT (no stale sidereal time)', () => {
    const a = instant(1.7e12),
      b = instant(1.7e12, 0.25);
    expect((b.ut1Days - a.ut1Days) * 86400).toBeCloseTo(0.25, 6);
    expect(b.ttSec).toBe(a.ttSec);
    const turn = earthOrientation(b).gast - earthOrientation(a).gast;
    expect(turn / (Math.PI / 180 / 3600)).toBeCloseTo(0.25 * 15 * 1.00273781191135, 4); // arcseconds
  });
});

it('the expanded body frame agrees with the three passive rotations', () => {
  for (const [ra, dec, w] of [
    [0, 0, 0],
    [2, -0.5, 4],
    [-1, Math.PI / 2, 0.3],
  ] as const) {
    const ref = matmul(rotZ(w), matmul(rotX(Math.PI / 2 - dec), rotZ(Math.PI / 2 + ra)));
    bodyFrame(ra, dec, w)
      .flat()
      .forEach((v, i) => expect(v).toBeCloseTo(ref.flat()[i]!, 14));
  }
});

it('reuses the position output across centre chains without mutating previous states', async () => {
  const t = instant(Date.UTC(2026, 0, 1)).tdbSec;
  const chunk = await loadEphemeris().prepare(t);
  const out: Vec3 = [NaN, NaN, NaN];
  for (const id of [NAIF.moon, NAIF.earth, NAIF.sun, NAIF.venus, 0]) {
    const full = chunk.state(id, t);
    expect(chunk.positionInto(id, t, out)).toBe(out);
    expect(out).toEqual(full.position);
    chunk.positionInto(id, t + 1, out);
    expect(full.position).toEqual(chunk.state(id, t).position);
  }
});

it('shares an ephemeris read until its last waiter cancels and allows a fresh request', async () => {
  const { manifest } = loadEphemeris();
  const requests: { signal?: AbortSignal; fresh?: boolean; finish: (bytes: ArrayBuffer) => void }[] = [];
  const ephemeris = new Ephemeris(
    manifest,
    verified((_, signal, _priority, fresh) => new Promise((finish) => requests.push({ signal, fresh, finish }))),
  );
  const tdb = instant(Date.UTC(2026, 0, 1)).tdbSec;
  const first = new AbortController(),
    second = new AbortController();
  const a = ephemeris.prepare(tdb, first.signal);
  const b = ephemeris.prepare(tdb, second.signal);
  expect(requests).toHaveLength(1);

  first.abort();
  await expect(a).rejects.toHaveProperty('name', 'AbortError');
  expect(requests[0]!.signal?.aborted).toBe(false);
  second.abort();
  await expect(b).rejects.toHaveProperty('name', 'AbortError');
  expect(requests[0]!.signal?.aborted).toBe(true);

  const replacement = ephemeris.prepare(tdb);
  requests[0]!.finish(new ArrayBuffer(0));
  expect(ephemeris.ready(tdb)).toBeUndefined();
  requests[1]!.finish(new ArrayBuffer(0));
  // A bad copy may be one that is kept on the device: once more, past it.
  await vi.waitFor(() => expect(requests).toHaveLength(3));
  expect(requests.map((r) => !!r.fresh)).toEqual([false, false, true]);
  requests[2]!.finish(new ArrayBuffer(0));
  await expect(replacement).rejects.toThrow('failed its checksum');
  expect(requests).toHaveLength(3);
});
