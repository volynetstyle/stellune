import { expect, it } from 'vitest';
import { isNow, SCALE, speedText, Tape } from '../src/app/timeline/tape.ts';

const noon = Date.UTC(2026, 7, 28, 12);
const at = (x: number, time: number) => ({ x, y: 0, time });
function tape(rate = 0, calm = false) {
  const state = { utcMs: noon, rate };
  return { state, tape: new Tape(state, () => calm) };
}
/** A finger that goes `speed` px per ms for 160 ms, with the frames of a 60 Hz display. */
function drag(t: Tape, speed: number) {
  t.press(1, at(200, 0), true);
  for (let time = 8; time <= 160; time += 8) {
    t.move(1, [at(200 + speed * time, time)]);
    if (time % 16 === 0) t.step(time + 2);
  }
}

it('tells a speed that is not the clock’s, and the sky of now from another one', () => {
  expect([0, 1, 60, 600, 3600, 86400, 5400, -1].map(speedText)).toEqual([
    '',
    '',
    '60×',
    '600×',
    '1h/s',
    '24h/s',
    '1.5h/s',
    '−1×',
  ]);
  expect([
    isNow(noon - 59_000, 1, noon),
    isNow(noon - 61_000, 1, noon),
    isNow(noon, 0, noon),
    isNow(noon, 60, noon),
  ]).toEqual([true, false, false, false]);
});

it('keeps the moment that was taken under the finger', () => {
  const { tape: t, state } = tape(1);
  drag(t, -1);
  t.step(400); // The finger rests: no prediction is left.
  // The first move beyond a tap is where it was taken.
  const taken = (noon - state.utcMs) / SCALE;
  expect(taken).toBeCloseTo(-(160 - 8), 6);
  expect(state.rate).toBe(0);
});

it('goes through midnight and ends with the ephemeris', () => {
  const { tape: t, state } = tape();
  t.nudge(13 * 60);
  expect(new Date(state.utcMs).getUTCDate()).toBe(29);
  state.utcMs = Date.UTC(2100, 0, 1) - 60_000;
  t.nudge(600);
  expect(new Date(state.utcMs).getUTCFullYear()).toBe(2099);
});

it('goes on when thrown, evenly slower, and a touch stops it', () => {
  const { tape: t, state } = tape();
  drag(t, -1);
  t.release(1, 162);
  expect(t.active).toBe(true);
  const let0 = state.utcMs,
    steps: number[] = [];
  for (let now = 178, before = let0; now < 500; now += 16, before = state.utcMs) {
    t.step(now);
    steps.push(state.utcMs - before);
  }
  for (let i = 1; i < steps.length; i++) expect(steps[i]!).toBeLessThan(steps[i - 1]!);
  expect(steps.at(-1)!).toBeGreaterThan(0);
  t.press(2, at(50, 500), true);
  const caught = state.utcMs;
  t.step(516);
  t.release(2, 520);
  t.step(900);
  expect(state.utcMs).toBe(caught);
  expect(t.active).toBe(false);
});

it('does not stop time for a tap, nor move it after the finger for those who ask for less motion', () => {
  const tapped = tape(60);
  tapped.tape.press(1, at(200, 0), true);
  tapped.tape.move(1, [at(203, 10)]);
  tapped.tape.release(1, 40);
  expect(tapped.state).toEqual({ utcMs: noon, rate: 60 });
  const { tape: t, state } = tape(0, true);
  drag(t, -1);
  t.release(1, 162);
  const released = state.utcMs;
  t.step(300);
  expect(state.utcMs).toBe(released);
});
