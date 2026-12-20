import { expect, test } from 'vitest';
import { grid, oracle } from '../checks/lambert.ts';

test('a full Lambert disc centred on a corner puts π/6 into each quadrant', () => {
  const d = { x: 0, y: 0, phase: 0, angle: 0, r: 0.7 };
  const { q } = oracle(d, 16);
  const lit = q.filter((v) => v > 0);
  expect(lit.length).toBe(4);
  for (const v of lit) expect(v).toBeCloseTo(Math.PI / 6, 10);
});

test('quarter phase illuminates the sunward half and integrates to 2/3', () => {
  for (const angle of [0, Math.PI, -Math.PI / 2, Math.PI / 2]) {
    const d = { x: 0, y: 0, phase: Math.PI / 2, angle, r: 3 };
    const { width, left, top } = grid(d);
    const { q } = oracle(d, 32);
    expect(q.reduce((a, b) => a + b)).toBeCloseTo(2 / 3, 7);
    q.forEach((v, p) => {
      const toward =
        (left + (p % width) + 0.5) * Math.cos(angle) - (top + Math.floor(p / width) + 0.5) * Math.sin(angle);
      if (toward < 0) expect(v).toBeLessThan(1e-12);
    });
  }
});
