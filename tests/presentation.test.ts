import { expect, it } from 'vitest';
import { Presentation } from '../src/app/runtime/presentation.ts';
import { sweeps } from '../src/app/runtime/stillness.ts';
import { DEG } from '../src/astro/vec.ts';
import { pointRadianceBound, twinkles, TWINKLES } from '../src/render/points.ts';

/** A display and a GPU that draws one frame at a time, each in `cost()` ms, and never starts one early. After a frame it is
 *  given as many of the `work.left` units as the policy allows, `unit()` ms each. */
function device(hz: number, cost: () => number, unit = () => 0) {
  const policy = new Presentation();
  const queue: { done: number; settle: () => void }[] = [];
  const frames: { at: number; latency: number; units: number }[] = [],
    work = { left: 0, awaited: false };
  let now = 0,
    busy = 0;
  return {
    policy,
    frames,
    work,
    run(ms: number, moving: boolean, still = 0) {
      frames.length = 0;
      for (let i = Math.round((ms * hz) / 1000); i > 0; i--) {
        now += 1000 / hz;
        while (queue.length && queue[0]!.done <= now) {
          const frame = queue.shift()!,
            at = now;
          now = frame.done;
          frame.settle();
          now = at;
        }
        if (!policy.due(now, moving, still, work.awaited && work.left > 0)) continue;
        const units = Math.min(work.left, policy.spare);
        work.left -= units;
        busy = Math.max(busy, now) + cost() + units * unit();
        frames.push({ at: now, latency: busy - now, units });
        let settle!: () => void;
        // The policy only calls then(), and the model must settle in its own time.
        const done = {
          then: (f: () => void) => {
            settle = f;
          },
        } as unknown as Promise<void>;
        policy.submitted(done, units, () => now);
        queue.push({ done: busy, settle });
      }
      return frames;
    },
  };
}
const fast = () => 4;

it('tracks changing refresh rates and presents on equal subdivisions', () => {
  const policy = new Presentation();
  let now = 0;
  for (const hz of [60, 90, 120, 60]) {
    for (const moving of [true, false]) {
      const frames: number[] = [];
      for (let i = 0; i < hz + 60; i++) {
        now += 1000 / hz;
        if (policy.due(now, moving) && i >= 60) frames.push(i);
      }
      const fps = moving ? (hz === 90 ? 45 : 60) : 30;
      expect(frames.length).toBe(fps);
      for (let i = 1; i < fps; i++) expect(frames[i]! - frames[i - 1]!).toBe(hz / fps);
    }
  }
});

it('draws as many pictures of a motion as a slow GPU finishes, and never queues more than two', () => {
  for (const [cost, fps] of [
    [10, 60],
    [24, 41],
    [50, 20],
  ] as const) {
    const d = device(60, () => cost);
    d.run(500, true);
    const frames = d.run(2000, true);
    expect(Math.abs(frames.length / 2 - fps), `${frames.length / 2} fps`).toBeLessThanOrEqual(2);
    for (const f of frames) expect(f.latency).toBeLessThanOrEqual(2 * cost + 1000 / 60);
  }
});

it('queues no more than two frames on a GPU that comes to need seconds for each', () => {
  let cost = 4;
  const d = device(60, () => cost);
  d.run(500, true);
  cost = 3000;
  const frames = d.run(20_000, true);
  expect(frames.length).toBeGreaterThanOrEqual(5);
  for (const f of frames) expect(f.latency).toBeLessThanOrEqual(2 * cost + 1000 / 60);
});

it('queues no more than two frames on a GPU that needs seconds from the first one on', () => {
  const d = device(60, () => 3000);
  d.policy.answers({ then: (f: () => void) => f() } as unknown as Promise<void>);
  for (const f of d.run(20_000, true)) expect(f.latency).toBeLessThanOrEqual(6000 + 1000 / 60);
});

it('gives a slow GPU more time at rest', () => {
  for (const [cost, fps] of [
    [20, 30],
    [35, 20],
    [58, 15],
  ] as const) {
    const d = device(60, () => cost);
    d.run(8000, false);
    const frames = d.run(2000, false);
    expect(Math.abs(frames.length / 2 - fps)).toBeLessThanOrEqual(1);
  }
});

it('holds a still picture for as long as it stays right', () => {
  const d = device(60, fast);
  d.run(1000, false);
  expect(d.run(1000, false, 250).length).toBe(4);
  expect(d.run(1000, false, 10).length).toBe(30);
  expect(d.run(1000, true, 250).length).toBe(60);
});

it('goes on when the browser never reports a frame', () => {
  const policy = new Presentation();
  let frames = 0;
  for (let now = 0; now < 5000; now += 1000 / 60) {
    if (!policy.due(now, false)) continue;
    frames++;
    policy.submitted(new Promise(() => {}), 0, () => now);
  }
  expect(frames).toBeGreaterThanOrEqual(5);
});

/** The skies of a place, and its tables: units of work that no frame waits for. */
const SKIES = 540,
  TABLES = 1200;

it('does other work in the time that the frames of a motion leave, and none of them is late by it', () => {
  // A frame and a unit on an Iris Xe, on a phone, and on one that has little to spare, ms.
  for (const [cost, unit, seconds] of [
    [2, 0.12, 0.4],
    [6, 0.5, 2],
    [9, 1.2, 6],
  ] as const) {
    const d = device(
      60,
      () => cost,
      () => unit,
    );
    d.run(500, true);
    d.work.left = SKIES;
    const frames = d.run(seconds * 1000, true);
    expect(d.work.left, `${cost} ms a frame`).toBe(0);
    expect(frames.length).toBe(seconds * 60);
    for (const f of frames) expect(f.latency).toBeLessThan(0.8 * (1000 / 60));
  }
});

it('gives more of a motion to what the reader waits for, and still no frame of it is late', () => {
  // An Iris Xe in a view that turns, and a landscape: 1.8 s with the share of other work.
  const d = device(
    60,
    () => 8,
    () => 0.8,
  );
  d.run(500, true);
  d.work.left = 476;
  d.work.awaited = true;
  const frames = d.run(1400, true);
  expect(d.work.left).toBe(0);
  expect(frames.length).toBe(84);
  for (const f of frames) expect(f.latency).toBeLessThan(0.9 * (1000 / 60));
});

it('gives a GPU that is too slow for its frames so little that they are hardly fewer', () => {
  const d = device(
    60,
    () => 40,
    () => 2.5,
  );
  d.run(1000, true);
  const alone = d.run(4000, true).length;
  d.work.left = Infinity;
  const frames = d.run(4000, true);
  expect(Math.max(...frames.map((f) => f.units))).toBe(1);
  expect(frames.length / alone).toBeGreaterThan(0.9);
});

it('gives less as soon as the GPU slows down, as a hot one does', () => {
  let unit = 0.3,
    cost = 4;
  const d = device(
    60,
    () => cost,
    () => unit,
  );
  d.run(500, true);
  d.work.left = Infinity;
  d.run(1000, true);
  unit *= 2.5;
  cost *= 2;
  const [first, ...frames] = d.run(4000, true);
  expect(first!.latency).toBeGreaterThan(1000 / 60);
  for (const f of frames) if (f.at - first!.at > 120) expect(f.latency).toBeLessThan(1000 / 60);
});

it('has a place that is waited for ready soon, by fewer frames at rest where the GPU is slow', () => {
  for (const [cost, unit, seconds] of [
    [2, 0.12, 0.8],
    [15, 2.5, 6],
  ] as const) {
    const d = device(
      60,
      () => cost,
      () => unit,
    );
    d.run(3000, false);
    d.work.left = TABLES;
    d.work.awaited = true;
    // A touch may come at any time, and is seen in the next frame.
    for (const f of d.run(seconds * 1000, false)) expect(f.latency).toBeLessThanOrEqual(1000 / 20);
    expect(d.work.left, `${cost} ms a frame`).toBe(0);
    d.run(1000, false);
    expect(d.run(1000, false).length).toBe(30);
  }
});

it('learns anew what it may give when the reader comes to wait for other work', () => {
  let unit = 0.46;
  const d = device(
    60,
    () => 6,
    () => unit,
  );
  d.work.left = Infinity;
  d.run(2000, false);
  // From the skies at 30 Hz to the tables, a third dearer, at 60.
  unit = 0.61;
  d.work.awaited = true;
  for (const f of d.run(2000, false)) expect(f.latency).toBeLessThanOrEqual(1000 / 30);
});

it('takes fast time for a motion, and the sky at its own pace for rest', () => {
  const phone = (70 * DEG) / 2532,
    close = (0.1 * DEG) / 2532;
  expect([0, 1, 60, 600, 3600, -3600].map((rate) => sweeps(rate, phone))).toEqual([
    false,
    false,
    false,
    true,
    true,
    true,
  ]);
  // An object that is followed stays where it is, however close.
  expect(sweeps(1, close)).toBe(false);
});

it('keeps drawing wherever a point can be seen to twinkle', () => {
  const up = [0, 0, 1] as const;
  const bound = (pixel: number, planets: Parameters<typeof pointRadianceBound>[2] = []) =>
    pointRadianceBound(pixel, 1.5, planets, [...up], 1);
  // A phone at 70°, and Venus at 1° of field. Exposure and adapted luminance as measured by day and on a moonless night.
  const wide = (70 * DEG) / 2532,
    close = DEG / 2532;
  const venus = { direction: [...up] as [number, number, number], angularRadius: 1e-6, magnitude: -4.5, phaseAngle: 1 };
  const day = [3.5e-5, 5000] as const,
    night = [97, 2.1e-4] as const;
  expect(twinkles(bound(wide), ...night)).toBe(true);
  expect(twinkles(bound(wide), ...day)).toBe(false);
  expect(twinkles(bound(close, [venus]), ...day)).toBe(true);
});

it('rests by day beside a planet that is bright and too large to twinkle', () => {
  const up = [0, 0, 1] as [number, number, number],
    close = DEG / 2532;
  const planet = (arcsec: number) => ({
    direction: up,
    angularRadius: arcsec / 206265,
    magnitude: -4.5,
    phaseAngle: 1,
  });
  // No star beside it but a faint one: by day also Sirius is seen to twinkle so close.
  const bound = (arcsec: number, widest?: number) =>
    pointRadianceBound(close, 1.5, [planet(arcsec)], up, 1, 12, widest);
  // The shader has no scintillation for it (points.wgsl), and the storage scale counts it as before.
  expect(twinkles(bound(20, TWINKLES), 3.5e-5, 5000)).toBe(false);
  expect(twinkles(bound(1, TWINKLES), 3.5e-5, 5000)).toBe(true);
  expect(bound(20)).toBeGreaterThan(bound(20, TWINKLES));
});
