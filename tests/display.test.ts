import { describe, expect, it } from 'vitest';
import { mul } from '../src/astro/vec.ts';
import {
  backingSize,
  earthshineOnDisc,
  METER_CELLS,
  METER_GRIDS,
  METER_SUMS,
  meterGrid,
  POOLING,
  surroundingsSeen,
  veilAtCentre,
  WHITE_CELLS,
  WHITE_GRIDS,
  WHITE_SUMS,
  whiteGrid,
  whitesSize,
  XYZ_TO_P3,
  XYZ_TO_SRGB,
} from '../src/render/display.ts';
import { CIE_X, CIE_Y, CIE_Z, SOLAR_IRRADIANCE } from '../src/physics/spectralData.ts';
import { tolerance } from '../spec/semantics.ts';

describe('screen presentation', () => {
  it('finds the mean earthshine of the disc in the light of the whole Moon', () => {
    // A disc of reflectance 0.1 under 8 W m⁻² nm⁻¹ has a radiance of 0.8/π; the Moon sends 2 in each band.
    const light = {
      moon: { irradiance: CIE_Y.map(() => 2) },
      moonPhotometry: { opposition: CIE_Y.map(() => 0.1) },
      earthshine: Float64Array.from(CIE_Y, () => 8),
    } as unknown as Parameters<typeof earthshineOnDisc>[0];
    expect(earthshineOnDisc(light)).toBeCloseTo(0.4 / Math.PI, 12);
    expect(earthshineOnDisc({ ...light, moonPhotometry: undefined })).toBe(0);
  });

  it('has the stray light of the Moon at the middle of its disc', () => {
    // CIE 146 at 0.25° from a point, softened by 0.1° (display.wgsl strayLight).
    const t = Math.hypot(0.25, 0.1),
      point = 10 / t ** 3 + 5.128 / t ** 2 + 0.05128 / t + 0.00125,
      radius = (0.25 * Math.PI) / 180;
    expect(veilAtCentre([[1, 0, 1]], radius)).toBeCloseTo(point, 6);
    expect(
      veilAtCentre(
        [
          [1, 0, 0.5],
          [0, -1, 0.5],
          [0, 0, 0],
        ],
        radius,
      ),
    ).toBeCloseTo(point, 6);
  });

  it('keeps native samples at fractional and high pixel ratios and respects both device limits', () => {
    expect(backingSize(375 * 3, 812 * 3, 8192)).toEqual({ width: 1125, height: 2436 });
    expect(backingSize(999 * 1.25, 550 * 1.25, 8192)).toEqual({ width: 1249, height: 688 });
    expect(backingSize(9600, 5400, 8192)).toEqual({ width: 8192, height: 4608 });
    expect(backingSize(5400, 9600, 8192)).toEqual({ width: 4608, height: 8192 });
    expect(backingSize(0, 0, 8192)).toEqual({ width: 1, height: 1 });
  });

  it('pools the adaptation over the same part of the retina on every device and fits its buffers', () => {
    for (const [width, height] of [
      [390, 844],
      [1280, 720],
      [2560, 1440],
      [3840, 2160],
    ] as const)
      for (const ratio of [1, 1.5, 3]) {
        const fine = meterGrid(width * ratio, height * ratio, height),
          { columns, rows, cell, degrees } = fine;
        expect(Number.isInteger(cell)).toBe(true);
        // W3C's reference pixel, 1/96″ at 28″, whatever the device.
        expect((degrees * ratio) / cell).toBeCloseTo(0.0213154, 6);
        expect(degrees).toBeLessThan((width < 3000 ? 0.6 : 0.8) * POOLING);
        const grids = (g: { columns: number; rows: number }) =>
          [1, 4, 16].reduce((sum, scale) => sum + Math.ceil(g.columns / scale) * Math.ceil(g.rows / scale), 0);
        expect(columns * rows).toBeLessThanOrEqual(METER_CELLS);
        expect(grids(fine)).toBeLessThanOrEqual(METER_GRIDS);
        expect(Math.ceil(columns / 8) * Math.ceil(rows / 8)).toBeLessThanOrEqual(METER_SUMS);
        expect(columns * cell).toBeGreaterThanOrEqual(width * ratio);
        // The coarser grid of the colours, of whole cells of the fine one.
        const white = whiteGrid(fine);
        expect(Number.isInteger(white.merged)).toBe(true);
        expect(white.cell).toBe(cell * white.merged);
        expect(white.columns * white.cell).toBeGreaterThanOrEqual(width * ratio);
        expect((white.columns - 1) * white.cell).toBeLessThan(width * ratio);
        if (width < 2000) expect(white.degrees).toBeLessThanOrEqual(0.84 * POOLING);
        expect(grids(white)).toBeLessThanOrEqual(WHITE_GRIDS);
        // Its map keeps its size while the browser's zoom changes the grid.
        const [most, high] = whitesSize(width * ratio, height * ratio);
        for (const zoom of [0.5, 1, 2, 5]) {
          const { columns, rows } = whiteGrid(meterGrid(width * ratio, height * ratio, height / zoom));
          expect(columns).toBeLessThanOrEqual(most);
          expect(rows).toBeLessThanOrEqual(high);
        }
        expect(white.columns * white.rows).toBeLessThanOrEqual(WHITE_CELLS);
        expect(Math.ceil(white.columns / 8) * Math.ceil(white.rows / 8)).toBeLessThanOrEqual(WHITE_SUMS);
      }
    expect(meterGrid(1, 1, 1)).toMatchObject({ columns: 1, rows: 1 });
  });

  it('replaces the surroundings by the eyepiece as the retina fills up, with no step in the zoom', () => {
    const height = 900,
      natural = 2 * Math.atan(Math.tan(((height / 2) * 0.0213154 * Math.PI) / 180));
    expect(surroundingsSeen(1, height)).toBe(1);
    expect(surroundingsSeen(natural * 1.1, height)).toBe(1);
    let last = 1;
    for (let fov = natural; fov > 1e-4; fov /= 1.02) {
      const share = surroundingsSeen(fov, height);
      expect(share).toBeLessThanOrEqual(last);
      expect(last - share).toBeLessThan(0.05);
      last = share;
    }
    expect(last).toBeLessThan(1e-6);
    // Half the field of view holds a quarter of the sky.
    expect(surroundingsSeen(0.01, height) / surroundingsSeen(0.02, height)).toBeCloseTo(0.25, 4);
  });

  it('keeps the D65 neutral axis and black in both output spaces', () => {
    for (const matrix of [XYZ_TO_SRGB, XYZ_TO_P3]) {
      expect(mul(matrix, [0, 0, 0])).toEqual([0, 0, 0]);
      for (const linear of mul(matrix, [0.95047, 1, 1.08883]))
        expect(Math.abs(linear - 1)).toBeLessThan(tolerance('display.encoding'));
    }
    // The sRGB red primary in the wider Display P3 space, CSS Color 4.
    const p3 = mul(XYZ_TO_P3, [0.4123908, 0.212639, 0.0193308]);
    [0.82246, 0.03319, 0.01708].forEach((v, i) =>
      expect(Math.abs(p3[i]! - v)).toBeLessThan(tolerance('display.encoding', 'primaries')),
    );
  });
});

it('preserves extraterrestrial illuminance and chromaticity through the 16 spectral bands', () => {
  // Reference: ASTM G173-03 ETR × CIE 1931 2° XYZ integrated on the original 0.5/1 nm grid, 380–780 nm.
  const integrate = (cmf: readonly number[]) =>
    683 * cmf.reduce((sum, value, i) => sum + value * SOLAR_IRRADIANCE[i]!, 0);
  const X = integrate(CIE_X),
    Y = integrate(CIE_Y),
    Z = integrate(CIE_Z);
  expect(Math.abs(Y / 133100.007 - 1)).toBeLessThan(tolerance('spectrum.bands'));
  expect(Math.abs(X / (X + Y + Z) - 0.3233964)).toBeLessThan(tolerance('spectrum.bands', 'chromaticity'));
  expect(Math.abs(Y / (X + Y + Z) - 0.3326988)).toBeLessThan(tolerance('spectrum.bands', 'chromaticity'));
});
