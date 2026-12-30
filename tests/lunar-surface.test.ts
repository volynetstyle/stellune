// The Moon's surface: the law against the lab's (lab/moon-surface/law.py on the branch of that name, 22fffa0), its table
// against the law, and the disc's integral, computed over the law itself, against ROLO.
import { describe, expect, it } from 'vitest';
import type { Mat3, Vec3 } from '../src/astro/vec.ts';
import { DEG } from '../src/astro/vec.ts';
import {
  between,
  lunarFacingTable,
  lunarReflection,
  lunarSurfaceTable,
  SURFACE_LONGITUDES,
  surfaceRowInto,
} from '../src/physics/lunarSurface.ts';
import { lunarPhotometry } from '../src/physics/moon.ts';
import { moonLevels } from '../src/render/moonMap.ts';

const cos = (deg: number) => Math.cos(deg * DEG);
/** The table's reading over Lommel–Seeliger at a place of the unit disc: x toward the Sun, y across. */
function read(table: Float32Array, x: number, y: number, g: number) {
  const row = new Float64Array(SURFACE_LONGITUDES);
  surfaceRowInto(row, table, Math.asin(y));
  return between(row, (Math.atan2(x, Math.sqrt(1 - x * x - y * y)) + Math.PI / 2 - g) / (Math.PI - g));
}

describe('the law of the lunar surface', () => {
  it('is the one judged in the lab', () => {
    for (const [i, e, g, value] of [
      [30, 0, 30, 0.024627157490664627],
      [5, 5, 0, 0.060174974528301714],
      [60, 30, 60, 0.012638694300050508],
      [70, 40, 90, 0.007285031905711865],
      [20, 60, 50, 0.02524247458118609],
    ] as const)
      expect(lunarReflection(cos(i), cos(e), g * DEG) / value).toBeCloseTo(1, 6);
  });

  it('obeys reciprocity: the light and the eye may change places', () => {
    for (const [i, e, g] of [
      [20, 60, 50],
      [70, 40, 90],
      [10, 80, 75],
    ] as const) {
      const [a, b] = [
        lunarReflection(cos(i), cos(e), g * DEG) / cos(i),
        lunarReflection(cos(e), cos(i), g * DEG) / cos(e),
      ];
      expect(a / b).toBeCloseTo(1, 9);
    }
  });

  it('is read from its table within 1.5 % at any point away from the edges of the lit disc (0.7 % over 1′, law.py)', () => {
    for (const deg of [0.3, 1.55, 5, 14, 30, 60, 90, 120, 150]) {
      const g = deg * DEG,
        table = lunarSurfaceTable(g);
      let worst = 0;
      for (let y = 0; y < 0.96; y += 0.05)
        for (let x = -0.97; x < 0.97; x += 0.02) {
          const mu = Math.sqrt(1 - x * x - y * y),
            mu0 = x * Math.sin(g) + mu * Math.cos(g);
          if (!(mu > 0.1 && mu0 > 0.1)) continue;
          const law = (lunarReflection(mu0, mu, g) * (mu0 + mu)) / mu0;
          worst = Math.max(worst, Math.abs(read(table, x, y, g) / law - 1));
        }
      expect(worst, `${deg}°`).toBeLessThan(0.015);
    }
    for (let e = 0; e < 85; e += 3) {
      const law = lunarReflection(cos(e), cos(e), 0) * 2;
      expect(Math.abs(between(lunarFacingTable, e / 90) / law - 1)).toBeLessThan(0.015);
    }
  });

  it('has finite positive tables from full to new Moon', () => {
    for (const deg of [0, 1e-4, 90, 179, 179.9, 179.9999])
      for (const v of lunarSurfaceTable(deg * DEG)) expect(v > 0 && Number.isFinite(v)).toBe(true);
  });
});

it("the disc's integral over the law itself gives back ROLO's level", () => {
  const axes: Mat3 = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  for (const deg of [2, 7, 45, 90, 130]) {
    const g = deg * DEG,
      toSun: Vec3 = [Math.cos(g), Math.sin(g), 0];
    const p = lunarPhotometry(
      {
        direction: [-1, 0, 0],
        enuToMoon: axes,
        toSun,
        phaseAngle: g,
        earthSunDistanceAu: 1,
        sunMoonDistanceAu: 1,
        earthshine: new Array<number>(16).fill(0),
      },
      { width: 1, height: 1, luminance: new Float32Array([1]) },
    );
    // Equal areas of the disc, 800 across: k ∫ a F μ₀/(μ₀ + μ) dx dy.
    let sum = 0,
      earth = 0;
    const n = 800;
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const x = ((i + 0.5) * 2) / n - 1,
          y = ((j + 0.5) * 2) / n - 1,
          r2 = x * x + y * y;
        if (r2 >= 1) continue;
        const mu = Math.sqrt(1 - r2),
          mu0 = x * Math.sin(g) + mu * Math.cos(g);
        if (mu0 > 0) sum += lunarReflection(mu0, mu, g) * (2 / n) ** 2;
        // Earthshine comes from the observer's own direction, whatever the phase.
        if (deg === 45) earth += lunarReflection(mu, mu, 0) * (2 / n) ** 2;
      }
    // Within the table's error and both grids': 0.5 %.
    expect(Math.abs((p.kSun[6]! * sum) / p.reflectance[6]! - 1), `${deg}°`).toBeLessThan(0.005);
    if (deg === 45) expect(Math.abs((p.kEarth[6]! * earth) / p.opposition[6]! - 1)).toBeLessThan(0.005);
  }
});

it('the map of the surface is decoded to its reflectance, and its mip levels average that', () => {
  const codes = [0, 255, 128, 128, 0, 0, 255, 255];
  const rgba = Uint8ClampedArray.from(codes.flatMap((c) => [c, c, c, 255]));
  const { levels } = moonLevels(rgba, 4, 2);
  expect(levels.map((l) => [l.width, l.height])).toEqual([
    [4, 2],
    [2, 1],
    [1, 1],
  ]);
  const half = (h: number) => 2 ** ((h >> 10) - 15) * (1 + (h & 1023) / 1024);
  const reflectance = (c: number) => 0.3784805616198869 * 6.561899518748561 ** (c / 255);
  levels[0]!.data.forEach((h, i) => expect(half(h) / reflectance(codes[i]!)).toBeCloseTo(1, 2.9));
  const left = (3 * reflectance(0) + reflectance(255)) / 4;
  expect(half(levels[1]!.data[0]!) / left).toBeCloseTo(1, 2.9);
});
