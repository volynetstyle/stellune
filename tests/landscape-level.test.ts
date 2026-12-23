import { describe, expect, it } from 'vitest';
import { level, lowering, photographed } from '../tools/landscape/level.mts';
import type { Band } from '../tools/landscape/output.mts';

// Land that rises to 14° in the south and to 2° in the north, with a tree 10° wide and 30° tall over it in the east.
const W = 2048,
  H = W / 2,
  STEP = 180 / H;
const land = (azimuth: number) => 8 - 6 * Math.cos((azimuth * Math.PI) / 180);
const isTree = (azimuth: number) => azimuth >= 85 && azimuth < 95;
const top = (azimuth: number) => land(azimuth) + (isTree(azimuth) ? 30 : 0);

/** Column 0 begins at `north`; the albedo is the elevation in the photograph, to tell where a pixel came from. */
function photograph(north: number): Band {
  const firstRow = Math.floor(45 / STEP),
    rows = H - firstRow;
  const albedo = new Float32Array(W * rows * 3),
    coverage = new Float32Array(W * rows);
  for (let x = 0; x < W; x++) {
    const azimuth = (north + ((x + 0.5) * 360) / W) % 360;
    for (let y = 0; y < rows; y++) {
      const elevation = 90 - (firstRow + y + 0.5) * STEP;
      albedo.fill(elevation, (y * W + x) * 3, (y * W + x) * 3 + 3);
      coverage[y * W + x] = elevation < top(azimuth) ? 1 : 0;
    }
  }
  return { W, firstRow, north, albedo, coverage };
}
const skyline = ({ W, firstRow, north, coverage }: Band, azimuth: number) => {
  const x = Math.floor((((azimuth - north + 360) % 360) / 360) * W);
  let y = 0;
  while (coverage[y * W + x]! < 0.5) y++;
  return 90 - (firstRow + y) * STEP;
};

describe('the ground of a photograph', () => {
  it.each([0, 200])('is lowered to the horizon, and a tree keeps its height (column 0 at %i°)', (north) => {
    const { band, least, most } = level(photograph(north), [[80, 100]]);
    for (let azimuth = 0.5; azimuth < 360; azimuth += 1)
      if (!isTree(azimuth)) {
        expect(skyline(band, azimuth)).toBeGreaterThan(-0.5);
        expect(skyline(band, azimuth)).toBeLessThan(1);
      }
    expect(skyline(band, 90) - skyline(band, 82)).toBeGreaterThan(29);
    expect(skyline(band, 90)).toBeLessThan(31);
    expect(least).toBeGreaterThan(1);
    expect(most).toBeLessThan(14.5);
  });

  it('stays where it is at the nadir and is nowhere folded', () => {
    expect(photographed(-90, 20)).toBe(-90);
    expect(photographed(0, 20)).toBe(20);
    for (let e = -90; e < 40; e += 0.25) expect(photographed(e + 0.25, 20)).toBeGreaterThan(photographed(e, 20));
    const { band } = level(photograph(0), [[80, 100]]);
    const rows = H - band.firstRow;
    // From 20° of elevation down: above the photograph there is no colour.
    const from = Math.ceil(70 / STEP) - band.firstRow;
    for (let x = 0; x < W; x += 64)
      for (let y = from; y < rows; y++)
        expect(band.albedo[(y * W + x) * 3]).toBeLessThan(band.albedo[((y - 1) * W + x) * 3]!);
  });

  it('leaves a level place alone, and what stands over the horizon in one narrow place', () => {
    const flat = new Array<number>(4096).fill(0);
    expect(Math.max(...lowering(flat))).toBe(0);
    const pole = flat.map((_, i) => (i < 40 ? 25 : 0));
    expect(Math.max(...lowering(pole))).toBeLessThan(0.01);
  });
});
