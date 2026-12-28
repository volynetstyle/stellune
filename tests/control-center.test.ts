import { describe, expect, it } from 'vitest';
import { fit, pack, Reach, span, type Size } from '../src/app/ui/control-center/grid.ts';
import { Spring, type Law } from '../src/app/ui/control-center/spring.ts';

const box = (x: number, w = 101) => ({ x, y: 0, w, h: 101 });
const tiles = (...sizes: Size[]) => sizes.map((size) => ({ size }));

describe('the grid', () => {
  it('takes the columns there is room for, an even number, and gets smaller below four', () => {
    expect([320, 440, 665, 666, 891, 892, 4000].map((w) => fit(w).columns)).toEqual([4, 4, 4, 6, 6, 8, 8]);
    expect(fit(220)).toEqual({ columns: 4, scale: 0.5 });
    expect(fit(4000, 4)).toEqual({ columns: 4, scale: 1 });
    for (let w = 1; w < 1200; w++) {
      const { columns, scale } = fit(w);
      expect(span(columns) * scale).toBeLessThanOrEqual(w + 1e-9);
    }
  });
  it('gives each tile the first free place, and no two the same', () => {
    const list = tiles([2, 2], [1, 1], [2, 1], [1, 1], [4, 1], [1, 1]);
    for (const columns of [4, 6, 8]) {
      const slots = [...pack(list, columns).values()],
        cells = slots.flatMap((s) => s.cells);
      expect(new Set(cells).size).toBe(cells.length);
      for (const s of slots) expect(s.x + s.w).toBeLessThanOrEqual(span(columns));
    }
    // The last goes back into the hole that the wide one could not fill.
    const slots = [...pack(list, 4).values()];
    expect(slots.map((s) => [s.x / 113, s.y / 113])).toEqual([[0, 0], [2, 0], [2, 1], [3, 0], [0, 2], [0, 3]]); // prettier-ignore
  });
  it('knows the size a hand means, and does not flicker between two', () => {
    const square: Size = [2, 2],
      strip: Size = [4, 1],
      reach = new Reach([square, strip]);
    expect(reach.nearest(span(2), span(2), square)).toBe(square);
    expect(reach.nearest(span(4), span(1), square)).toBe(strip);
    const w = (span(2) + span(4)) / 2,
      h = (span(1) + span(2)) / 2;
    expect(reach.nearest(w, h, square)).toBe(square);
    expect(reach.nearest(w, h, strip)).toBe(strip);
    expect(reach.width(1e6)).toBe(span(4) + 14);
    expect(reach.width(300)).toBe(300);
  });
});

describe('a spring', () => {
  const laws: Law[] = [
    { k: 210, damping: 0.78 },
    { k: 2600, damping: 1 },
  ];
  it.each(laws)('moves the same at any frame rate: %o', (law) => {
    const run = (n: number) => {
      const s = new Spring(box(0));
      s.aim(box(200, 300));
      for (let i = 0; i < n; i++) s.step(0.1 / n, law);
      return [s.x.now, s.x.v, s.w.now];
    };
    const one = run(1);
    for (const n of [3, 6, 14]) run(n).forEach((v, i) => expect(v).toBeCloseTo(one[i]!, 6));
  });
  it.each(laws)('solves its equation: %o', ({ k, damping }) => {
    const s = new Spring(box(0));
    s.aim(box(200));
    let x = 0,
      v = 0;
    const dt = 1e-6;
    for (let i = 0; i < 50_000; i++) {
      v += (k * (200 - x) - 2 * damping * Math.sqrt(k) * v) * dt;
      x += v * dt;
    }
    s.step(0.05, { k, damping });
    expect(s.x.now).toBeCloseTo(x, 1);
    expect(s.x.v / v).toBeCloseTo(1, 2);
  });
  it('comes to rest exactly at its place', () => {
    const s = new Spring(box(0));
    s.aim(box(200));
    let frames = 0;
    while (s.step(1 / 60, laws[0]!)) expect(++frames).toBeLessThan(120);
    expect([s.x.now, s.x.v]).toEqual([200, 0]);
  });
});
