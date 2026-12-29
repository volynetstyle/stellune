// The glass of the time bar over any sky (src/app/timeline/glass.ts).
import { expect, it } from 'vitest';
import { contrast } from '../src/app/sky/tint.ts';
import { density, GLASS, INK, TARGET } from '../src/app/timeline/glass.ts';

it('keeps the darkest ink of the bar readable over any sky, and is no denser than that takes', () => {
  let last = 0;
  for (let sky = 0; sky <= 1; sky += 0.01) {
    const dense = density(sky),
      over = (alpha: number) => contrast(INK, sky + (GLASS - sky) * alpha);
    expect(dense).toBeGreaterThanOrEqual(last);
    expect(dense).toBeLessThan(0.9);
    expect(over(dense)).toBeGreaterThanOrEqual(TARGET - 1e-6);
    if (dense) expect(over(dense - 0.021)).toBeLessThan(TARGET);
    last = dense;
  }
});

it('leaves the night to the stylesheet', () => {
  expect(density(0)).toBe(0);
  expect(density(0.15)).toBe(0);
  expect(density(1)).toBeGreaterThan(0.8);
});
