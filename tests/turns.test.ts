import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Turns, UNATTENDED, inTurns, type Give, type Parts } from '../src/render/turns.ts';

const page = { hidden: false };
beforeEach(() => {
  vi.useFakeTimers();
  page.hidden = false;
  vi.stubGlobal('document', page);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const idle = () => Promise.resolve();

/** Work of so many units, a unit or more at a time, and what it was given. */
function work(units: number, least = 1) {
  const given: number[] = [];
  function* parts(): Parts {
    let left = units,
      room = yield 0;
    while (left > 0) {
      const part = Math.min(left, Math.max(least, Math.floor(room)));
      left -= part;
      given.push(part);
      room = yield part;
    }
  }
  return { given, parts };
}
/** After a frame: all that follows from it but the next one. */
const after = async (turns: Turns, units: number) => {
  const given = turns.give(units);
  await vi.advanceTimersByTimeAsync(0);
  return given;
};

it('gives work after the frames, as much as each leaves time for, and to all who wait in turn', async () => {
  const turns = new Turns(idle),
    a = work(10),
    b = work(6),
    ended: string[] = [];
  const begin = ({ parts }: ReturnType<typeof work>, name: string) =>
    inTurns(parts(), { most: UNATTENDED, rest: idle, pace: turns.pace }).then(() => ended.push(name));
  void begin(a, 'a');
  void begin(b, 'b');
  await vi.advanceTimersByTimeAsync(0);
  expect([a.given, b.given, turns.any]).toEqual([[], [], true]);
  expect(await after(turns, 0)).toBe(0);
  expect(await after(turns, 3)).toBe(3);
  expect([a.given, b.given]).toEqual([[3], []]);
  expect(await after(turns, 4)).toBe(4);
  expect([a.given, b.given]).toEqual([[3], [4]]);
  // Nobody waits any more for what is done, and the rest of the time goes to the other.
  expect(await after(turns, 100)).toBe(9);
  expect(await after(turns, 100)).toBe(0);
  expect([a.given, b.given, ended, turns.any]).toEqual([[3, 7], [4, 2], ['a', 'b'], false]);
});

it('gives no more at a time than the work allows, whatever time there is', async () => {
  const turns = new Turns(idle),
    { given, parts } = work(10);
  void inTurns(parts(), { most: 4, rest: idle, pace: turns.pace });
  await vi.advanceTimersByTimeAsync(0);
  for (let i = 0; i < 4; i++) await after(turns, 100);
  expect(given).toEqual([4, 4, 2]);
});

it('counts whole units, and tells work that the frames hold up from work that they do not', async () => {
  const turns = new Turns(idle);
  /** Asks for so many turns, and takes no more than so much in each. */
  const begin = async (count: number, most: number) => {
    for (let i = 0; i < count; i++) await turns.pace((units) => Math.min(units, most));
  };
  // A map: many turns, and less than half a unit in each. The skies have what is left.
  void begin(3, 0.3);
  await vi.advanceTimersByTimeAsync(0);
  expect([await after(turns, 1), turns.any, turns.held]).toEqual([0, true, false]);
  // A landscape takes whatever there is, until there is more than it needs.
  void begin(3, 6);
  await vi.advanceTimersByTimeAsync(0);
  expect([await after(turns, 2), turns.any, turns.held]).toEqual([2, true, true]);
  expect([await after(turns, 9), turns.any, turns.held]).toEqual([6, true, false]);
  expect([await after(turns, 1), turns.any, turns.held]).toEqual([1, false, false]);
  expect([await after(turns, 1), turns.any, turns.held]).toEqual([0, false, false]);
});

it('goes on by itself while nothing is drawn, and at once on a page that nobody sees', async () => {
  const turns = new Turns(idle),
    { given, parts } = work(120);
  const done = inTurns(parts(), { most: UNATTENDED, rest: idle, pace: turns.pace });
  await vi.advanceTimersByTimeAsync(400);
  await after(turns, 1);
  // A frame has just been drawn: it waits for another for the whole time again.
  await vi.advanceTimersByTimeAsync(400);
  expect(given).toEqual([1]);
  await vi.advanceTimersByTimeAsync(300);
  expect(given).toEqual([1, 50]);
  page.hidden = true;
  await vi.advanceTimersByTimeAsync(1100);
  await done;
  expect(given).toEqual([1, 50, 50, 19]);
});

it('without frames does one portion after another, each once the last is done', async () => {
  const { given, parts } = work(9);
  let finish = () => {};
  const done = inTurns(parts(), { most: 4, rest: () => new Promise<void>((resolve) => (finish = resolve)) });
  await vi.advanceTimersByTimeAsync(0);
  expect(given).toEqual([4]);
  finish();
  await vi.advanceTimersByTimeAsync(0);
  expect(given).toEqual([4, 4]);
  for (let i = 0; i < 3; i++) {
    finish();
    await vi.advanceTimersByTimeAsync(0);
  }
  await done;
  expect(given).toEqual([4, 4, 1]);
});

it('stops when it is no longer wanted, and gives the time to the others', async () => {
  const turns = new Turns(idle),
    abort = new AbortController(),
    a = work(10),
    b = work(10);
  const dropped = inTurns(a.parts(), { most: 4, rest: idle, signal: abort.signal, pace: turns.pace });
  const refused = expect(dropped).rejects.toThrow('left');
  void inTurns(b.parts(), { most: 4, rest: idle, pace: turns.pace });
  await vi.advanceTimersByTimeAsync(0);
  await after(turns, 1);
  abort.abort(new Error('left'));
  expect(await after(turns, 8)).toBe(4);
  await refused;
  expect([a.given, b.given]).toEqual([[1], [4]]);
});

it('tells of a failure whoever asked for the work, and not the frame', async () => {
  const turns = new Turns(idle),
    { given, parts } = work(2);
  const fails: Give = () => {
    throw new Error('refused');
  };
  const failed = expect(turns.pace(fails)).rejects.toThrow('refused');
  void inTurns(parts(), { most: 4, rest: idle, pace: turns.pace });
  await vi.advanceTimersByTimeAsync(0);
  expect(await after(turns, 5)).toBe(2);
  await failed;
  expect(given).toEqual([2]);
});
