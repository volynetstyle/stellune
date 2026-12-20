import { describe, expect, it } from 'vitest';
import { atmosphereProfile, CLEAR_SKY, temperatureAt } from '../src/physics/atmosphere.ts';
import {
  REFRACTION_MAP_BELOW,
  refractionMap,
  refractionTable,
  type RefractionTable,
} from '../src/physics/refraction.ts';

const ARCMIN = Math.PI / 180 / 60;

// Original full-interval inverse, independent of the fast path's cell search and quadratic.
function referenceBisection(t: RefractionTable, trueElevation: number) {
  let lo = t.horizonApparent,
    hi = Math.PI / 2;
  if (lo - t.at(lo) > trueElevation) return NaN;
  for (let i = 0; i < 44; i++) {
    const mid = 0.5 * (lo + hi);
    if (mid - t.at(mid) < trueElevation) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

describe('atmosphere profile', () => {
  it('reproduces US1976 temperatures and pressures', () => {
    const p = atmosphereProfile(CLEAR_SKY);
    expect(temperatureAt(11, CLEAR_SKY)).toBeCloseTo(216.77, 0);
    expect(p.pressureAt(0)).toBeCloseTo(101325, 0);
    // US1976: 22632 Pa at 11 km geometric ≈ 11.019 km; 5474.9 Pa at 20 km geopotential.
    expect(p.pressureAt(11.019) / 22632).toBeCloseTo(1, 2);
    expect(p.pressureAt(20.063) / 5474.9).toBeCloseTo(1, 2);
  });
});

describe('refraction by ray integration', () => {
  const table = refractionTable(CLEAR_SKY, 6371, 0);

  it('maps a direction without its angles as the table bends it', () => {
    const f = Math.fround;
    for (const t of [table, refractionTable(CLEAR_SKY, 6371, 0.0017), refractionTable(CLEAR_SKY, 6371, 4.2)]) {
      const map = refractionMap(t),
        n = map.length / 2;
      // The table holds one value from the lowest ray to its next sample. The map smooths that step over its own cells.
      const sample = t.refraction.findIndex((r) => !Number.isNaN(r));
      const regular = t.apparent[sample + 2]!;
      let above = 0,
        below = 0,
        lowestCells = 0;
      for (let i = 0; i <= 200_000; i++) {
        // Even in √ of elevation, as the rays crowd where the bending changes.
        const lowest = -Math.sqrt(-t.horizonApparent),
          q = lowest + (i / 200_000) * (Math.sqrt(Math.PI / 2) - lowest);
        const e = q * Math.abs(q),
          z = f(Math.sin(e)),
          h = f(Math.cos(e));
        // scene.wgsl outsideAir, in f32.
        const s = f(Math.sign(z) * f(Math.sqrt(Math.abs(z))));
        const x = f(f(f(s + f(REFRACTION_MAP_BELOW)) / f(1 + REFRACTION_MAP_BELOW)) * (n - 1));
        const j = Math.min(n - 2, Math.floor(x)),
          w = f(x - j);
        const read = (c: number) => f(f(map[2 * j + c]! * f(1 - w)) + f(map[2 * j + 2 + c]! * w));
        const up = f(z + read(0)),
          out = f(h + f(h * read(1)));
        const error = Math.abs(Math.atan2(up, out) - (e - t.at(e))) * 206265;
        if (e <= regular) lowestCells = Math.max(lowestCells, error);
        else if (e <= 0) below = Math.max(below, error);
        else above = Math.max(above, error);
        expect(Math.abs(Math.hypot(up, out) - 1)).toBeLessThan(3e-7);
      }
      expect(above).toBeLessThan(0.1);
      // From a mountain the bending grows by 50″ in a cell of either grid, and their chords differ.
      expect(below).toBeLessThan(0.5);
      expect(lowestCells).toBeLessThan(2);
    }
  });
  it('matches the standard values at sea level, 10 °C-ish', () => {
    // Bennett / Saemundsson at 101.0 kPa, 10 °C: ≈ 34.5′ at the horizon, 5.3′ at 10°, 0.97′ at 45°. Our standard
    // atmosphere is 15 °C at 101.325 kPa (≈ 1.5 % less dense than 10 °C / 101.0 kPa) and has a real lapse rate.
    expect(table.at(0) / ARCMIN).toBeGreaterThan(30);
    expect(table.at(0) / ARCMIN).toBeLessThan(37);
    expect(table.at((10 * Math.PI) / 180) / ARCMIN).toBeCloseTo(5.2, 0);
    expect(table.at((45 * Math.PI) / 180) / ARCMIN).toBeCloseTo(0.96, 1);
    expect(table.at(Math.PI / 2)).toBeCloseTo(0, 8);
  });
  it('inverts', () => {
    for (const e of [0.001, 0.05, 0.4, 1.2]) expect(table.apparentOf(e - table.at(e))).toBeCloseTo(e, 7);
  });
  it('matches 44-step bisection for true elevations from the visible horizon to zenith', () => {
    for (const t of [table, refractionTable(CLEAR_SKY, 6371, 3)]) {
      const start = t.horizonApparent - t.at(t.horizonApparent);
      let worst = 0;
      for (let i = 0; i <= 4096; i++) {
        const h = start + (Math.PI / 2 - start) * (i / 4096);
        worst = Math.max(worst, Math.abs(t.apparentOf(h) - referenceBisection(t, h)));
      }
      expect(worst).toBeLessThan(1e-12);
    }
  });
  it('inverts every cell, including the horizon and the change of spacing at zero', () => {
    for (const t of [table, refractionTable(CLEAR_SKY, 6371, 3)]) {
      const h = t.horizonApparent;
      expect(t.apparentOf(h - t.at(h) - 1e-10)).toBeNaN();
      let worst = 0;
      for (let i = 1; i < t.apparent.length; i++) {
        const a = Math.max(h, t.apparent[i - 1]!),
          b = t.apparent[i]!;
        if (b < h) continue;
        for (const f of [0, 0.25, 0.5, 0.75, 1]) {
          const e = a + f * (b - a);
          worst = Math.max(worst, Math.abs(t.apparentOf(e - t.at(e)) - e));
        }
      }
      expect(worst).toBeLessThan(1e-12);
    }
  });
  it('lets an elevated observer see below the astronomical horizon', () => {
    const high = refractionTable(CLEAR_SKY, 6371, 3);
    expect(high.horizonApparent).toBeLessThan((-1.5 * Math.PI) / 180);
    expect(table.horizonApparent).toBeLessThanOrEqual(0.0001);
  });
});

describe('optical top of the atmosphere', () => {
  it('is derived from the medium, above the airglow layer and below the model ceiling', () => {
    const p = atmosphereProfile(CLEAR_SKY);
    console.log(`optical top ${p.topKm} km; density ratio there ${p.densityRatioAt(p.topKm).toExponential(2)}`);
    expect(p.topKm).toBeGreaterThan(100);
    expect(p.topKm).toBeLessThan(250);
    // continuous at the hydrostatic/thermosphere join
    expect(p.densityRatioAt(86.01) / p.densityRatioAt(85.99)).toBeCloseTo(1, 2);
  });
});
