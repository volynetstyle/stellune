// When conditions hold (src/app/objects/where.ts), against functions whose answers are known.
import { describe, expect, it } from 'vitest';
import { where, type Condition } from '../src/app/objects/where.ts';

const EXACT = 1e-3;
const wave = (level: number, speed = 1, late = 0): Condition => ({
  at: (t) => Math.sin(speed * (t - late)) - level,
  bend: speed ** 2,
});
/** Counts how often a condition is asked. */
const counted = ({ at, bend }: Condition) => {
  const counter = { asked: 0, bend, at: (t: number) => (counter.asked++, at(t)) };
  return counter;
};

describe('where conditions hold', () => {
  it('finds the crossings of a wave', () => {
    const parts = where([wave(0.5)], 0, 2 * Math.PI, EXACT);
    expect(parts.map(({ is }) => is)).toEqual(['no', 'edge', 'yes', 'edge', 'no']);
    for (const [i, crossing] of [
      [1, Math.PI / 6],
      [3, (5 * Math.PI) / 6],
    ] as const) {
      const { from, to } = parts[i]!;
      expect(from).toBeLessThanOrEqual(crossing);
      expect(to).toBeGreaterThanOrEqual(crossing);
      expect(to - from).toBeLessThan(3 * EXACT);
    }
  });

  it('says nothing that is false, and leaves no gap', () => {
    let seed = 1;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let run = 0; run < 200; run++) {
      const conditions = Array.from({ length: 1 + (run % 3) }, () => {
        const waves = Array.from({ length: 3 }, () => [random(), 1 + 6 * random(), 6 * random()] as const),
          level = 2 * random() - 1;
        return {
          at: (t: number) => waves.reduce((sum, [a, speed, late]) => sum + a * Math.sin(speed * t + late), level),
          bend: waves.reduce((sum, [a, speed]) => sum + a * speed ** 2, 0),
        };
      });
      const parts = where(conditions, 0, 10, EXACT);
      let end = 0,
        wrong = 0;
      for (const { from, to, is } of parts) {
        expect(from).toBe(end);
        end = to;
        for (let i = 0; i <= 50; i++) {
          const holds = conditions.every(({ at }) => at(from + ((to - from) * i) / 50) > 0);
          if ((is === 'yes' && !holds) || (is === 'no' && holds)) wrong++;
        }
      }
      expect(end).toBe(10);
      expect(wrong, `run ${run}`).toBe(0);
      expect(parts.some(({ is }) => is === 'unknown')).toBe(false);
    }
  });

  it('does not pass over a touch', () => {
    // Over the level for less than the shortest stretch, just at it, and just under it.
    for (const above of [1e-8, 0, -1e-9]) {
      const parts = where([wave(1 - above)], 0.1, 6, EXACT);
      expect(parts.map(({ is }) => is)).toEqual(['no', 'edge', 'no']);
      expect(parts[1]!.from).toBeLessThanOrEqual(Math.PI / 2);
      expect(parts[1]!.to).toBeGreaterThanOrEqual(Math.PI / 2);
    }
  });

  it('asks little of a flat top as well', () => {
    const top = counted(wave(1)),
      crossing = counted(wave(0.5));
    where([top], 0.1, 6, EXACT);
    where([crossing], 0.1, 6, EXACT);
    expect(top.asked).toBeLessThan(200);
    expect(crossing.asked).toBeLessThan(200);
  });

  it('asks the later conditions only where the earlier ones leave it open', () => {
    const never = counted({ at: () => -1, bend: 0 }),
      dear = counted(wave(0));
    expect(where([never, dear], 0, 10, EXACT)).toEqual([{ from: 0, to: 10, is: 'no' }]);
    expect(dear.asked).toBe(0);
  });

  it('does not halve what has no values', () => {
    const blind = counted({ at: () => NaN, bend: 1 });
    expect(where([blind], 0, 10, EXACT)).toEqual([{ from: 0, to: 10, is: 'unknown' }]);
    expect(blind.asked).toBe(2);
    // What is known to fail fails whatever the other is.
    const parts = where([wave(0), blind], 0.1, 6, EXACT);
    expect(parts.at(-1)).toMatchObject({ to: 6, is: 'no' });
    expect(parts.some(({ is }) => is === 'yes')).toBe(false);
    expect(parts.some(({ is }) => is === 'unknown')).toBe(true);
  });
});
