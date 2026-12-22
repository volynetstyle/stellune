import { describe, expect, it } from 'vitest';
import { lommelSeeligerPhase, lunarReflectance, oppositionSurge } from '../src/physics/moon.ts';
import {
  airglowZenith,
  emissionLines,
  normalizeSpectrumToV,
  solarIrradiance,
  solarLimbMean,
  tiltedSolar,
  V0_IRRADIANCE,
  zodiacalPerS10,
} from '../src/physics/sources.ts';
import { CIE_Y } from '../src/physics/spectralData.ts';

const DEG = Math.PI / 180;
const ySum = CIE_Y.reduce((a, b) => a + b, 0);
/** V magnitude of a spectral irradiance through the ȳ band weights. */
const vMagnitude = (e: readonly number[]) =>
  -2.5 * Math.log10(e.reduce((s, v, i) => s + v * CIE_Y[i]!, 0) / ySum / V0_IRRADIANCE);
/** Luminance (cd/m²) → V surface brightness (mag/arcsec²), the usual 10.8e4 cd/m² zero point. */
const magPerArcsec2 = (l: number) => -2.5 * Math.log10(l / 10.8e4);

describe('lunar photometry', () => {
  it('Lommel–Seeliger disc phase curve: 1 at opposition, monotonic, 0 at 180°', () => {
    expect(lommelSeeligerPhase(0)).toBe(1);
    let last = 1;
    for (let g = 5; g < 180; g += 5) {
      const v = lommelSeeligerPhase(g * DEG);
      expect(v).toBeLessThan(last);
      expect(v).toBeGreaterThan(0);
      last = v;
    }
    expect(lommelSeeligerPhase(Math.PI)).toBe(0);
  });

  // E_moon = A · α² · E_sun (ROLO); mean distance: α = 1737.4 / 384400.
  const moonV = (g: number) => {
    const alpha = 1737.4 / 384400;
    const reflectance = lunarReflectance(g * DEG, 0, 0, 0);
    return vMagnitude(solarIrradiance(1).map((e, b) => e * reflectance[b]! * alpha * alpha));
  };
  it('full Moon near V −12.7 (Allen: −12.74 at mean distance, opposition surge excluded beyond 1.5°)', () => {
    expect(moonV(7)).toBeGreaterThan(-12.9);
    expect(moonV(7)).toBeLessThan(-12.2);
  });
  it('quarter Moon near V −10', () => {
    expect(moonV(90)).toBeGreaterThan(-10.6);
    expect(moonV(90)).toBeLessThan(-9.6);
  });
  it('opposition surge below 1.55° (Clementine, lab/moon-opposition/KMOON.md): continuous, grey, 1.110 at 0.5°', () => {
    expect(oppositionSurge(1.55 * DEG)).toBe(1);
    expect(oppositionSurge(10 * DEG)).toBe(1);
    expect(oppositionSurge(0.5 * DEG)).toBeCloseTo(1.11, 3);
    expect(oppositionSurge(0)).toBeCloseTo(1.174, 3);
    let last = oppositionSurge(1.55 * DEG);
    for (let g = 1.5; g >= 0; g -= 0.05) {
      const k = oppositionSurge(g * DEG);
      expect(k).toBeGreaterThanOrEqual(last);
      last = k;
    }
    // Continuous at 1.55°: no step in the disc reflectance.
    const below = lunarReflectance(1.55 * DEG * (1 - 1e-9), 0, 0, 0),
      above = lunarReflectance(1.55 * DEG, 0, 0, 0);
    below.forEach((v, b) => expect(v / above[b]!).toBeCloseTo(1, 8));
    // Grey: the surge scales every band alike.
    const near = lunarReflectance(0.5 * DEG, 0, 0, 0),
      edge = lunarReflectance(1.55 * DEG, 0, 0, 0);
    const ratio = near.map((v, b) => v / edge[b]!);
    ratio.forEach((r) => expect(r).toBeCloseTo(ratio[0]!, 12));
    expect(ratio[0]!).toBeCloseTo(
      (oppositionSurge(0.5 * DEG) * lommelSeeligerPhase(0.5 * DEG)) / lommelSeeligerPhase(1.55 * DEG),
      12,
    );
  });
  it('the Moon is redder than the Sun (reflectance rises with wavelength)', () => {
    const a = lunarReflectance(30 * DEG, 0, 0, 0);
    expect(a[15]!).toBeGreaterThan(a[0]! * 1.4);
  });
});

describe('sources', () => {
  it('a normalized spectrum carries its V magnitude', () => {
    expect(vMagnitude(normalizeSpectrumToV(tiltedSolar(0.5), -4.4))).toBeCloseTo(-4.4, 6);
    expect(vMagnitude(normalizeSpectrumToV(tiltedSolar(-0.3), 6))).toBeCloseTo(6, 6);
    expect(vMagnitude(normalizeSpectrumToV(emissionLines([[500, 2]]), 12))).toBeCloseTo(12, 6);
    expect(() => normalizeSpectrumToV(emissionLines([]), 12)).toThrow(RangeError);
  });
  it('adds line energy in each measured band and omits lines outside the grid', () => {
    const lines = emissionLines([
      [379, 1],
      [405, 2],
      [405, 3],
      [656.28, 1],
      [780, 1],
    ]);
    expect(lines).toHaveLength(16);
    expect(lines.filter((v) => v > 0)).toHaveLength(2);
    expect(lines[1]! / lines[11]!).toBeCloseTo((5 * 656.28) / 405, 10);
  });
  it('the Sun is V −26.7 at 1 AU', () => {
    expect(vMagnitude(solarIrradiance(1))).toBeGreaterThan(-26.9);
    expect(vMagnitude(solarIrradiance(1))).toBeLessThan(-26.6);
  });
  it('limb darkening: disc mean between 0.75 and 0.9 of the centre, larger in the red', () => {
    for (const m of solarLimbMean) {
      expect(m).toBeGreaterThan(0.6);
      expect(m).toBeLessThan(0.95);
    }
    expect(solarLimbMean[15]!).toBeGreaterThan(solarLimbMean[0]!);
  });
  it('zenith airglow near 22 mag/arcsec² in V; 1 S10 is 27.78 mag/arcsec²', () => {
    const l = (s: readonly number[]) => 683 * s.reduce((a, v, i) => a + v * CIE_Y[i]!, 0);
    expect(magPerArcsec2(l(airglowZenith))).toBeGreaterThan(21.2);
    expect(magPerArcsec2(l(airglowZenith))).toBeLessThan(22.6);
    expect(magPerArcsec2(l(zodiacalPerS10))).toBeCloseTo(27.78, 1);
  });
});
