import { describe, expect, it } from 'vitest';
import { ICRS_TO_GALACTIC } from '../src/astro/sky.ts';
import type { Vec3 } from '../src/astro/vec.ts';
import { bessel, LightMap, rowArea } from '../tools/sky-light.mts';

const W = 256,
  H = 128,
  DEG = Math.PI / 180;
const towards = (l: number, b: number): Vec3 => [Math.cos(b) * Math.cos(l), Math.cos(b) * Math.sin(l), Math.sin(b)];
const icrs = (g: Vec3) =>
  [0, 1, 2].map((i) => ICRS_TO_GALACTIC.reduce((s, row, j) => s + row[i]! * g[j]!, 0)) as unknown as Vec3;

describe('the light of a star spread over the sky', () => {
  it.each([
    ['on the equator of the map', 0, 0],
    ['at 60°', 200, 60],
    ['beside a pole', 77, 87.9],
    ['beside the other', 300, -89.3],
  ])('is a Gaussian on the sphere %s, and all of it is there', (_, l, b) => {
    const map = new LightMap(W, H),
      at = map.pixel(icrs(towards(l * DEG, b * DEG)));
    map.add(at, 3, 5, 5 * 180);
    const { light, colour } = map.finish();
    // The star lies in the middle of its pixel.
    const direction = (i: number) =>
      towards((0.5 - ((i % W) + 0.5) / W) * 2 * Math.PI, (0.5 - (Math.floor(i / W) + 0.5) / H) * Math.PI);
    const star = direction(at),
      sigma = (0.6 * 8 * Math.PI) / H,
      peak = (5 * DEG ** 2) / (2 * Math.PI * sigma ** 2);
    let sum = 0,
      worst = 0;
    for (let i = 0; i < W * H; i++) {
      sum += light[i]! * rowArea(Math.floor(i / W), W, H);
      const cos = direction(i).reduce((s, x, k) => s + x * star[k]!, 0);
      worst = Math.max(worst, Math.abs(light[i]! / peak - Math.exp((cos - 1) / sigma ** 2)));
      if (light[i]! > 1e-3 * peak) expect(colour[i]).toBeCloseTo(180, 2);
    }
    expect(sum).toBeCloseTo(5, 5);
    // The rows beside a pole hold a little less than their middle says.
    expect(worst).toBeLessThan(0.002);
  });

  it('has the waves of exp(κ (cos Δl − 1)), also of one too narrow for its places', () => {
    const share = new Float64Array(33);
    for (const kappa of [1e-5, 0.3, 40, 5000]) {
      const most = bessel(kappa, share);
      for (const m of [0, 1, 7, 31, 32]) {
        let sum = 0;
        for (let i = 0; i < 64; i++)
          sum += Math.exp(kappa * (Math.cos((2 * Math.PI * i) / 64) - 1)) * Math.cos((2 * Math.PI * i * m) / 64);
        expect(m > most ? 0 : share[m]).toBeCloseTo(sum / 64, 9);
      }
    }
  });
});
