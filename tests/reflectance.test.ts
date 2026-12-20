import { expect, it } from 'vitest';
import { REFLECTANCE_BLUE, REFLECTANCE_GREEN, REFLECTANCE_RED } from '../src/physics/reflectance.ts';
import { BAND_CENTRE_NM, CIE_X, CIE_Y, CIE_Z } from '../src/physics/spectralData.ts';
import { XYZ_TO_SRGB } from '../src/render/display.ts';
import { mul } from '../src/astro/vec.ts';

const bases = [REFLECTANCE_RED, REFLECTANCE_GREEN, REFLECTANCE_BLUE];

it('keeps a grey albedo flat and every albedo physical', () => {
  for (let i = 0; i < 16; i++) {
    expect(Math.abs(bases.reduce((s, b) => s + b[i]!, 0) - 1)).toBeLessThan(1e-12);
    for (const b of bases) {
      expect(b[i]!).toBeGreaterThanOrEqual(-1e-12);
      expect(b[i]!).toBeLessThanOrEqual(1 + 1e-12);
    }
  }
});

it('reproduces the sRGB primaries under a D65-like light', () => {
  // A 6504 K Planck spectrum stands in for D65; white is normalized to (1, 1, 1) per channel.
  const light = BAND_CENTRE_NM.map((l) => 1 / (l ** 5 * Math.expm1(14387768.8 / (l * 6504))));
  const rgb = (r: readonly number[]) =>
    mul(
      XYZ_TO_SRGB,
      [CIE_X, CIE_Y, CIE_Z].map((c) => c.reduce((s, v, i) => s + v * r[i]! * light[i]!, 0)) as [number, number, number],
    );
  const white = rgb(bases[0]!.map(() => 1));
  bases.forEach((b, c) =>
    rgb(b).forEach((v, k) => expect(Math.abs(v / white[k]! - (k === c ? 1 : 0))).toBeLessThan(0.025)),
  );
});
