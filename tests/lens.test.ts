import { expect, it } from 'vitest';
import { compileLens } from '../src/astro/scene.ts';
import { ARCSEC, DEG, norm } from '../src/astro/vec.ts';
import { cross, solveLens } from '../src/physics/lens.ts';
import { normalizeSpectrumToV, tiltedSolar } from '../src/physics/sources.ts';

const images = solveLens(cross);

it('recovers CASTLES offsets relative to G in arcsec west and north', () => {
  expect(images).toHaveLength(4);
  for (const [x, y] of [
    [-0.075, -0.939],
    [0.598, 0.758],
    [-0.71, 0.271],
    [0.791, -0.411],
  ] as const)
    expect(Math.min(...images.map((p) => Math.hypot(p.west - x, p.north - y)))).toBeLessThan(0.016);
});

it('magnifies by the differential image/source area ratio', () => {
  const h = 1e-6;
  function derivative(axis: 'west' | 'north') {
    const plus = solveLens({ ...cross, [axis]: cross[axis] + h });
    const minus = solveLens({ ...cross, [axis]: cross[axis] - h });
    return plus.map((p, i) => ({
      x: (p.west - minus[i]!.west) / (2 * h),
      y: (p.north - minus[i]!.north) / (2 * h),
    }));
  }
  const dx = derivative('west'),
    dy = derivative('north');
  const areas = dx.map((p, i) => p.x * dy[i]!.y - p.y * dy[i]!.x);
  expect(areas.filter((a) => a < 0)).toHaveLength(2);
  images.forEach((p, i) => expect(p.gain).toBeCloseTo(Math.abs(areas[i]!), 6));
});

it('orders relative arrivals B, A, D, C and yields one image far outside the caustic', () => {
  const ordered = [...images].sort((a, b) => a.delay - b.delay);
  expect(ordered.map((p) => Math.round(p.delay / 3600))).toEqual([0, 3, 9, 22]);
  expect(ordered.map((p) => Math.round(p.west * 10))).toEqual([6, -1, 8, -7]);
  expect(solveLens({ ...cross, west: 5 })).toHaveLength(1);
});

it('compiles each ray to an ICRS point with the same gain in every band', () => {
  const points = compileLens(cross);
  expect(points).toHaveLength(images.length + 1);
  const source = normalizeSpectrumToV(tiltedSolar(-1), cross.magnitude);
  const ra = cross.ra * DEG,
    dec = cross.dec * DEG;
  images.forEach(({ west, north, gain }, i) => {
    const point = points[i]!;
    const [x, y, z] = point.direction;
    expect(norm(point.direction)).toBeCloseTo(1, 12);
    expect((x * Math.sin(ra) - y * Math.cos(ra)) / ARCSEC).toBeCloseTo(west, 4);
    expect((Math.asin(z) - dec) / ARCSEC).toBeCloseTo(north, 4);
    expect(point.intrinsicFwhm).toBe(0);
    source.forEach((flux, band) => expect(point.spectrum[band]! / flux).toBeCloseTo(gain, 10));
  });
});

it('keeps one centred foreground profile when the number of images changes', () => {
  const foreground = compileLens(cross).at(-1)!;
  const single = compileLens({ ...cross, west: 5 });
  expect(single).toHaveLength(2);
  expect(single[1]).toEqual(foreground);
  const [x, y, z] = foreground.direction;
  expect(Math.atan2(y, x) / DEG + 360).toBeCloseTo(cross.ra, 10);
  expect(Math.asin(z) / DEG).toBeCloseTo(cross.dec, 10);
  expect(foreground.spectrum).toEqual(normalizeSpectrumToV(tiltedSolar(1), cross.galaxyMagnitude));
  const alpha = foreground.intrinsicFwhm / (2 * Math.sqrt(Math.cbrt(2) - 1));
  expect(1 - (1 + (cross.halfLight / alpha) ** 2) ** -2).toBeCloseTo(0.5, 10);
});
