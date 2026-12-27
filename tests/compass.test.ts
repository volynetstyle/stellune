import { expect, it } from 'vitest';
import { Attention } from '../src/app/timeline/attention.ts';
import { degrees, field, firstMark, height, nearest, sideOf, STEP } from '../src/app/timeline/compass.ts';

/** The marks within `reach` degrees of an azimuth, as drawCompass goes through them. */
function marks(azimuth: number, reach: number) {
  const found: { offset: number; side?: string }[] = [];
  for (let i = firstMark(azimuth, reach); i * STEP <= azimuth + reach; i++)
    found.push({ offset: i * STEP - azimuth, side: sideOf(i) });
  return found;
}
const sides = (azimuth: number, reach = 90) =>
  marks(azimuth, reach)
    .filter((m) => m.side)
    .map((m) => [m.side, m.offset]);

it('has the side it looks at in the middle, and the east to the right of the north', () => {
  expect(sides(0)).toEqual([
    ['W', -90],
    ['NW', -45],
    ['N', 0],
    ['NE', 45],
    ['E', 90],
  ]);
  expect(sides(180, 45)).toEqual([
    ['SE', -45],
    ['S', 0],
    ['SW', 45],
  ]);
});

it('has four dots between two sides', () => {
  expect(marks(0, 45).map((m) => m.offset)).toEqual([-45, -36, -27, -18, -9, 0, 9, 18, 27, 36, 45]);
});

it('goes through the north without a jump', () => {
  const before = marks(359.75, 90),
    after = marks(0.25, 90);
  expect(before.find((m) => m.side === 'N')!.offset).toBeCloseTo(0.25);
  expect(after.find((m) => m.side === 'N')!.offset).toBeCloseTo(-0.25);
  expect(sides(360)).toEqual(sides(0));
  expect(sides(-90)).toEqual(sides(270));
});

it('reads whole degrees, never 360', () => {
  expect([327.2, 359.7, 0.2, -10, 720].map(degrees)).toEqual(['327°', '0°', '0°', '350°', '0°']);
});

it('reads the elevation with its sign and the field of view in two figures', () => {
  expect([20.4, 0.3, -0.4, -5.6, 90].map(height)).toEqual(['+20°', '0°', '0°', '−6°', '+90°']);
  expect([115.4, 42.2, 9.96, 4, 0.42, 0.05, 0.002].map(field)).toEqual([
    '115°',
    '42°',
    '10°',
    '4.0°',
    '0.42°',
    '0.050°',
    '0.0020°',
  ]);
});

it('names the nearest side at rest', () => {
  expect([0, 22, 23, 327, 338, 359, -50].map(nearest)).toEqual(['N', 'N', 'NE', 'NW', 'N', 'N', 'NW']);
});

/** The level after each frame of 60 Hz from `from` to `to` ms, the value going at `speed` a second. */
function run(a: Attention, from: number, to: number, speed: number, start = 0, held = false) {
  for (let t = from; t <= to; t += 16) a.step((((start + (speed * t) / 1000) % 360) + 360) % 360, t, held);
  return a.level;
}

it('is whole in a turn, also through the north, and goes after it', () => {
  const a = new Attention(0.5, 360);
  expect(run(a, 0, 800, 20, 350)).toBe(1);
  const rest = 350 + (20 * 800) / 1000;
  expect(run(a, 816, 1600, 0, rest)).toBe(1);
  expect(a.active).toBe(true);
  expect(run(a, 1616, 2600, 0, rest)).toBe(0);
  expect(a.active).toBe(false);
});

it('does not take the turn of the sky for a turn of the view', () => {
  const a = new Attention(0.5, 360);
  expect(run(a, 0, 60_000, 15 / 3600)).toBe(0);
  // A resting page draws seldom, and a second draw may follow at once.
  a.step(0.5, 90_000);
  a.step(0.51, 90_001);
  expect([a.level, a.active]).toEqual([0, false]);
});

it('stays under a hand without frames of its own, and is seen once at first', () => {
  const held = new Attention(0.5);
  expect(run(held, 0, 400, 0, 0, true)).toBe(1);
  expect(held.active).toBe(false);
  held.step(0, 5000);
  expect(held.active).toBe(true);
  const intro = new Attention(0.5, 360, 4000);
  expect(run(intro, 0, 3900, 0)).toBe(1);
  expect(run(intro, 3916, 4800, 0)).toBe(0);
});
