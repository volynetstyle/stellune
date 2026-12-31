import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FAINT_BINS, FAINT_FROM, FAINT_STEP } from '../src/astro/archive.ts';
import { colourTemperature, visual } from '../src/astro/gaia.ts';
import { LEVEL_LIGHT, levelLight, levelS10, milkyWayLevels, STARLIGHT } from '../src/render/milkyWayMap.ts';
import { seenByEye, Undrawn } from '../src/render/starlight.ts';

/** A normal half float. */
const fromHalf = (h: number) => 2 ** ((h >> 10) - 15) * (1 + (h & 1023) / 1024);
const text = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

describe('the light of the stars that are not drawn', () => {
  const camera = { eye: false, darkSkyLimit: 6.5 },
    eye = { eye: true, darkSkyLimit: 6.5 };

  it('is all that the points of the view leave', () => {
    const undrawn = new Undrawn();
    // V < 9 whole, a quarter of the next level on its way, the last not asked for.
    expect(undrawn.update([1, 1, 1, 0.75, 0], [], camera)).toBe(true);
    expect([...undrawn.share]).toEqual([0, 0, 0.25, 1]);
    expect(undrawn.update([1, 1, 1, 0.75, 0], [], camera)).toBe(false);
    expect(undrawn.update([1, 1, 1, 1, 1], [], camera)).toBe(true);
    expect([...undrawn.share]).toEqual([0, 0, 0, 0]);
  });

  it('has the stars that the eye does not see, though they are drawn', () => {
    expect(seenByEye(0, 3, 6.5)).toBeGreaterThan(0.9999);
    expect(seenByEye(9, 10.5, 6.5)).toBeLessThan(0.0001);
    // Half of the light at the threshold itself.
    expect(seenByEye(6.499, 6.501, 6.5)).toBeCloseTo(0.5, 2);
    const undrawn = new Undrawn();
    undrawn.update([1, 1, 1, 1, 1], [], eye);
    expect(undrawn.share[0]).toBeGreaterThan(0.7);
    expect(undrawn.share[0]).toBeLessThan(0.95);
    for (const k of [1, 2, 3]) expect(undrawn.share[k]).toBeGreaterThan(0.998);
  });
});

describe('the light of the stars of the archive', () => {
  const light = Array.from({ length: FAINT_BINS }, () => 0);
  // Half at V 8.25, half at V 16.25.
  light[(8 - FAINT_FROM) / FAINT_STEP] = light[(16 - FAINT_FROM) / FAINT_STEP] = 3;

  it('is taken from the scene as far as they are drawn', () => {
    const undrawn = new Undrawn();
    expect(undrawn.faint).toBe(1);
    undrawn.update([1, 1, 1, 1, 1, 0.5], light, { eye: false, darkSkyLimit: 6.5 });
    expect(undrawn.faint).toBe(0.5);
    undrawn.update([1, 1, 1, 1, 1, 1], light, { eye: false, darkSkyLimit: 6.5 });
    expect(undrawn.faint).toBe(0);
    undrawn.update([1, 1, 1, 1, 1, 1], light, { eye: true, darkSkyLimit: 12 });
    expect(undrawn.faint).toBeCloseTo(0.5, 3);
    undrawn.update([1, 1, 1, 0, 0, 0], light, { eye: false, darkSkyLimit: 6.5 });
    expect(undrawn.faint).toBe(1);
  });
});

describe('the pictures of the starlight', () => {
  it('keep S10 and its colour through every size of the map', () => {
    const { floor, decades, cool } = STARLIGHT;
    const at = (code: number) => floor * 10 ** ((decades * code) / 255),
      warmth = (code: number) => cool[0] + ((cool[1] - cool[0]) * code) / 255;
    const rgba = [100, 40, 0, 255, 200, 250, 0, 255];
    const [first, last] = milkyWayLevels(rgba, 2, 1);
    const [a, b] = [at(100), at(200)];
    expect(fromHalf(first!.data[0]!) / a).toBeCloseTo(1, 2);
    expect(fromHalf(last!.data[0]!) / ((a + b) / 2)).toBeCloseTo(1, 2);
    expect(fromHalf(last!.data[1]!) / ((a * warmth(40) + b * warmth(250)) / 2)).toBeCloseTo(1, 2);
  });

  it('give each level of the survey a channel', () => {
    const { width, height } = LEVEL_LIGHT,
      size = width * height;
    const rgba = new Uint8Array(16 * size);
    for (let k = 0; k < 4; k++) rgba.fill(50 * k + 20, 4 * k * size, 4 * (k + 1) * size);
    const none = new Uint8Array(16 * size),
      texels = levelLight(none, rgba),
      both = levelLight(rgba, rgba);
    for (const texel of [0, size - 1])
      for (let k = 0; k < 4; k++)
        for (const [seen, s10] of [
          [texels, levelS10(50 * k + 20, 'gaia')],
          [both, levelS10(50 * k + 20, 'gaia') + levelS10(50 * k + 20, 'hyg')],
        ] as const)
          expect(fromHalf(seen[4 * texel + k]!) / s10).toBeCloseTo(1, 2);
    expect(() => levelLight(none, rgba.subarray(4))).toThrow();
  });

  it('have the same colours of the levels in the shader', () => {
    const [, colours] = /LEVEL_MIRED = vec4f\(([^)]*)\)/.exec(text('src/render/shaders/scene.wgsl'))!;
    expect(colours!.split(',').map(Number)).toEqual([...LEVEL_LIGHT.cool]);
  });
});

it('makes V and the colour of a source the same way for a point and for the map', () => {
  // The harvest sums two thousand million sources where they are, in SQL.
  const sql = text('tools/harvest-gaia.sh');
  const table = (name: string) =>
    new RegExp(`SET VARIABLE ${name} = list_concat\\(\\[([^\\]]*)\\]`).exec(sql)![1]!.split(',').map(Number);
  const v = table('vg'),
    colour = table('bv');
  expect(v).toHaveLength(33);
  for (let i = 0; i < 33; i++) {
    const seen = visual(0, -0.45 + 0.1 * i + 1e-9);
    expect(seen.v).toBeCloseTo(v[i]!, 4);
    expect(seen.temperature / colourTemperature(colour[i]!)).toBeCloseTo(1, 4);
  }
});
