import { describe, expect, it } from 'vitest';
import { mul } from '../src/astro/vec.ts';
import { backingSize, meterGrid, XYZ_TO_P3, XYZ_TO_SRGB } from '../src/render/display.ts';
import { CIE_X, CIE_Y, CIE_Z, SOLAR_IRRADIANCE } from '../src/physics/spectralData.ts';
import { tolerance } from '../spec/semantics.ts';

describe('screen presentation', () => {
  it('keeps native samples at fractional and high pixel ratios and respects both device limits', () => {
    expect(backingSize(375 * 3, 812 * 3, 8192)).toEqual({ width: 1125, height: 2436 });
    expect(backingSize(999 * 1.25, 550 * 1.25, 8192)).toEqual({ width: 1249, height: 688 });
    expect(backingSize(9600, 5400, 8192)).toEqual({ width: 8192, height: 4608 });
    expect(backingSize(5400, 9600, 8192)).toEqual({ width: 4608, height: 8192 });
    expect(backingSize(0, 0, 8192)).toEqual({ width: 1, height: 1 });
  });

  it('pools the adaptation over the same part of the retina on every device and fits its buffers', () => {
    const pooling = 0.131 / 0.0213160;  // CSS pixels, W3C's reference pixel of 1/96″ at 28″
    for (const [width, height] of [[390, 844], [1280, 720], [2560, 1440], [3840, 2160]] as const) for (const ratio of [1, 1.5, 3]) {
      const grid = meterGrid(width * ratio, height * ratio, height);
      // The mean over a cell and the Gaussian between cells together have the variance of the pooling.
      expect(Math.sqrt(grid.sigma ** 2 + 1 / 12) * grid.cell / ratio).toBeCloseTo(pooling, 3);
      expect(grid.columns * grid.rows).toBeLessThanOrEqual(131072);
      expect(Math.ceil(grid.columns / 8) * Math.ceil(grid.rows / 8)).toBeLessThanOrEqual(4096);
      expect(grid.columns * grid.cell).toBeGreaterThanOrEqual(width * ratio);
    }
    expect(meterGrid(1, 1, 1)).toMatchObject({ columns: 1, rows: 1 });
  });

  it('keeps the D65 neutral axis and black in both output spaces', () => {
    for (const matrix of [XYZ_TO_SRGB, XYZ_TO_P3]) {
      expect(mul(matrix, [0, 0, 0])).toEqual([0, 0, 0]);
      for (const linear of mul(matrix, [0.95047, 1, 1.08883])) expect(Math.abs(linear - 1)).toBeLessThan(tolerance('display.encoding'));
    }
    // The sRGB red primary in the wider Display P3 space, CSS Color 4.
    const p3 = mul(XYZ_TO_P3, [0.4123908, 0.212639, 0.0193308]);
    [0.82246, 0.03319, 0.01708].forEach((v, i) => expect(Math.abs(p3[i]! - v)).toBeLessThan(tolerance('display.encoding', 'primaries')));
  });
});

it('preserves extraterrestrial illuminance and chromaticity through the 16 spectral bands', () => {
  // Reference: ASTM G173-03 ETR × CIE 1931 2° XYZ integrated on the original 0.5/1 nm grid, 380–780 nm.
  const integrate = (cmf: readonly number[]) =>
    683 * cmf.reduce((sum, value, i) => sum + value * SOLAR_IRRADIANCE[i]!, 0);
  const X = integrate(CIE_X), Y = integrate(CIE_Y), Z = integrate(CIE_Z);
  expect(Math.abs(Y / 133100.007 - 1)).toBeLessThan(tolerance('spectrum.bands'));
  expect(Math.abs(X / (X + Y + Z) - 0.3233964)).toBeLessThan(tolerance('spectrum.bands', 'chromaticity'));
  expect(Math.abs(Y / (X + Y + Z) - 0.3326988)).toBeLessThan(tolerance('spectrum.bands', 'chromaticity'));
});
