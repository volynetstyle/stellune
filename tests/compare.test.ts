// The judgement of the benchmarks (checks/compare.ts): it finds a change that is there and invents none.
import { describe, expect, it } from 'vitest';
import { judge, judgeAll, type Measured } from '../checks/compare.ts';

const run = (old: number, now: number, again = old, more: Partial<Measured> = {}): Measured => ({
  name: 'frame',
  unit: 'ms',
  old,
  now,
  again,
  ...more,
});

describe('a timed quantity', () => {
  it('has changed when every run says so beyond its own noise', () => {
    expect(judge([run(1, 1.2, 1.02), run(2, 2.5, 1.98), run(1.1, 1.3)])).toMatchObject({ verdict: 'more', runs: 3 });
    expect(judge([run(1, 0.8), run(2, 1.5, 2.1), run(1.1, 0.9)]).verdict).toBe('less');
  });
  it('has not when the old build differs from itself by as much', () => {
    const judged = judge([run(1, 1.1, 1.3), run(1, 1.1, 1.3), run(1, 1.1, 1.3)]);
    expect(judged.verdict).toBe('same');
    expect(judged.noise).toBeCloseTo(0.3 / 1.15);
  });
  it('is unclear when the runs disagree', () => {
    expect(judge([run(1, 1.2), run(1, 1.01), run(1, 1.2)]).verdict).toBe('unclear');
    expect(judge([run(1, 1.2), run(1, 0.8), run(1, 1.2)]).verdict).toBe('unclear');
  });
  it('is the same within three per cent, however quiet the machine', () => {
    expect(judge([run(100, 102), run(100, 102), run(100, 102)]).verdict).toBe('same');
  });
  it('finds a tenth more in noise of a few per cent, and nothing in the noise alone', () => {
    // A fixed sequence: the test says the same each time.
    let seed = 1;
    const noise = () => 1 + 0.04 * (((seed = (seed * 48271) % 2147483647) / 2147483647) * 2 - 1);
    const verdicts = (factor: number) =>
      Array.from(
        { length: 200 },
        () => judge(Array.from({ length: 3 }, () => run(noise(), factor * noise(), noise()))).verdict,
      );
    expect(verdicts(1).filter((v) => v === 'more' || v === 'less').length).toBeLessThanOrEqual(2);
    expect(verdicts(1.15).filter((v) => v === 'more').length).toBeGreaterThan(190);
  });
});

it('takes any difference of an exact quantity for a change', () => {
  expect(judge([run(1000, 1001, undefined, { exact: true })]).verdict).toBe('more');
  expect(judge([run(1000, 1000, undefined, { exact: true })])).toMatchObject({ verdict: 'same', change: 0 });
});

it('says nothing of what is about zero, and finds what begins there', () => {
  const least = { least: 100 };
  expect(judge([run(0, 60, 20, least), run(-10, 40, 0, least)]).verdict).toBe('same');
  expect(judge([run(0, 900, 20, least), run(0, 800, 0, least)])).toMatchObject({ verdict: 'more' });
});

it('keeps the quantities apart', () => {
  const other = { ...run(1, 1), name: 'heap' };
  expect(judgeAll([run(1, 2), other, run(1, 2)]).map((j) => [j.name, j.runs, j.verdict])).toEqual([
    ['frame', 2, 'more'],
    ['heap', 1, 'same'],
  ]);
});
