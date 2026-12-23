import { describe, expect, it } from 'vitest';
import { fromDaylight, outline, type Outline } from '../tools/landscape/daylight.mts';

// A sky of radiance 1 and a ground of known albedo under hills: E = π, so the ground's radiance is its albedo.
const W = 512,
  H = 256,
  ALBEDO = [0.3, 0.2, 0.1];
const hills = (azimuth: number) => 6 + 4 * Math.sin((azimuth * Math.PI) / 90);
const rgb = new Float32Array(W * H * 3);
for (let y = 0; y < H; y++)
  for (let x = 0; x < W; x++) {
    const ground = 90 - ((y + 0.5) / H) * 180 < hills(((x + 0.5) / W) * 360);
    for (let c = 0; c < 3; c++) rgb[(y * W + x) * 3 + c] = ground ? ALBEDO[c]! : 1;
  }
const image = { W, H, rgb };
const shape: Outline = { step: { luminance: 0.15, colour: 0.25 }, floor: -1, openings: 0 };
const PIXEL = 180 / H;

describe('a landscape photographed by day', () => {
  it('parts the ground from the sky along the hills', () => {
    const { coverage } = outline(image, shape);
    for (let x = 0; x < W; x++) {
      const top = hills(((x + 0.5) / W) * 360);
      for (let y = 0; y < H; y++) {
        const above = 90 - ((y + 0.5) / H) * 180 - top;
        if (above > 2 * PIXEL) expect(coverage[y * W + x]).toBe(0);
        if (above < -4 * PIXEL) expect(coverage[y * W + x]).toBe(1);
      }
    }
  });

  it('has no sky below the floor, read around the circle', () => {
    const { coverage } = outline(image, {
      ...shape,
      floor: [
        [90, 40],
        [270, 20],
      ],
    });
    const at = (azimuth: number, elevation: number) =>
      coverage[Math.floor(((90 - elevation) / 180) * H) * W + Math.floor((azimuth / 360) * W)];
    expect([at(90, 38), at(90, 43), at(0, 27), at(0, 33), at(270, 18), at(270, 23)]).toEqual([1, 0, 1, 0, 1, 0]);
  });

  it('gives the albedo under the photograph’s own sky, turned to true north', async () => {
    const band = await fromDaylight(image, 90, shape);
    // The hills take a little of the sky: E is the photograph's, over its whole upper hemisphere.
    const E = [0, 0, 0];
    for (let y = 0; y < H / 2; y++)
      for (let x = 0; x < W; x++)
        for (let c = 0; c < 3; c++)
          E[c]! += (rgb[(y * W + x) * 3 + c]! * Math.sin(((y + 0.5) / H) * 2 * Math.PI) * Math.PI ** 2) / (H * W);
    const row = H - 1 - band.firstRow;
    for (let c = 0; c < 3; c++) expect(band.albedo[row * W * 3 + c]).toBeCloseTo((Math.PI * ALBEDO[c]!) / E[c]!, 5);
    expect(band.north).toBe(0);
    // The photograph's highest hill, at 45° from its left edge, stands at 135° from north.
    const open = (azimuth: number) => {
      const x = Math.floor((azimuth / 360) * band.W);
      let y = 0;
      while (!band.coverage[y * band.W + x]) y++;
      return 90 - ((band.firstRow + y) / H) * 180;
    };
    expect(open(135)).toBeGreaterThan(9);
    expect(open(225)).toBeLessThan(4);
  });
});
