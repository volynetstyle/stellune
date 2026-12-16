import { expect, it } from 'vitest';
import { Presentation } from '../src/app/presentation.ts';
import { DEG } from '../src/astro/vec.ts';
import { pointRadianceBound, twinkles } from '../src/render/points.ts';

/** A display and a GPU that draws one frame at a time, each in `cost(scale)` ms, and never starts one early. */
function device(hz: number, cost: (scale: number, moving: boolean) => number, density = 3) {
  const policy = new Presentation();
  const queue: { done: number; settle: () => void }[] = [];
  const frames: { at: number; scale: number; latency: number }[] = [];
  let now = 0, busy = 0;
  return {
    policy, frames,
    run(ms: number, moving: boolean, still = 0) {
      frames.length = 0;
      for (let i = Math.round((ms * hz) / 1000); i > 0; i--) {
        now += 1000 / hz;
        while (queue.length && queue[0]!.done <= now) {
          const frame = queue.shift()!, at = now;
          now = frame.done;
          frame.settle();
          now = at;
        }
        if (!policy.due(now, moving, still, density)) continue;
        busy = Math.max(busy, now) + cost(policy.scale, moving);
        frames.push({ at: now, scale: policy.scale, latency: busy - now });
        let settle!: () => void;
        // The policy only calls then(), and the model must settle in its own time.
        const done = { then: (f: () => void) => { settle = f; } } as unknown as Promise<void>;
        policy.submitted(done, () => now);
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

it('starts each motion at reduced resolution, restores it slowly and at once on release', () => {
  const d = device(60, fast);
  expect(d.run(2000, true).every((f) => f.scale === 0.75)).toBe(true);
  expect(d.run(2000, true).at(-1)!.scale).toBe(0.85);
  expect(d.run(3000, true).at(-1)!.scale).toBe(1);
  expect(d.run(100, false)[0]!.scale).toBe(1);
  expect(d.run(100, true)[0]!.scale).toBe(0.75);
});

it('lowers the resolution of a motion that the GPU cannot follow, and never queues more than two frames', () => {
  // A phone's scene pass: 24 ms at three quarters of the display's resolution.
  const cost = (scale: number) => 2 + 39 * scale * scale;
  const d = device(60, cost);
  d.run(500, true);
  const frames = d.run(2000, true);
  expect(frames.every((f) => f.scale === 0.6)).toBe(true);
  expect(frames.length).toBeGreaterThan(110);
  for (const f of frames) expect(f.latency).toBeLessThanOrEqual(2 * cost(0.6) + 1000 / 60);
  // Trying again costs a moment at the start of the next motion, not a jump back to the old resolution.
  d.run(300, false);
  expect(d.run(1000, true).at(-1)!.scale).toBe(0.6);
});

it('does not take a slow clock for a slow GPU', () => {
  // 15 ms of 16.7: no frame is missed, so a sleepy GPU keeps its resolution.
  expect(device(60, () => 15).run(5000, true).every((f) => f.scale === 0.75)).toBe(true);
});

it('keeps one display pixel per CSS pixel in motion, or three quarters on a coarse display', () => {
  for (const [density, scale] of [[3, 0.5], [2, 0.5], [1.5, 0.75], [1, 0.75]] as const) {
    expect(device(60, () => 200, density).run(5000, true).at(-1)!.scale).toBe(scale);
  }
});

it('keeps the resolution at rest and gives a slow GPU more time', () => {
  for (const [cost, fps] of [[20, 30], [35, 20], [58, 15]] as const) {
    const d = device(60, () => cost);
    d.run(8000, false);
    const frames = d.run(2000, false);
    expect(frames.every((f) => f.scale === 1)).toBe(true);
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
    policy.submitted(new Promise(() => {}), () => now);
  }
  expect(frames).toBeGreaterThanOrEqual(5);
});

it('keeps drawing wherever a point can be seen to twinkle', () => {
  const up = [0, 0, 1] as const;
  const bound = (pixel: number, planets: Parameters<typeof pointRadianceBound>[2] = []) => pointRadianceBound(pixel, 1.5, planets, [...up], 1);
  // A phone at 70°, and Venus at 1° of field. Exposure and adapted luminance as measured by day and on a moonless night.
  const wide = (70 * DEG) / 2532, close = DEG / 2532;
  const venus = { direction: [...up] as [number, number, number], angularRadius: 1e-6, magnitude: -4.5, phaseAngle: 1 };
  const day = [3.5e-5, 5000] as const, night = [97, 2.1e-4] as const;
  expect(twinkles(bound(wide), ...night)).toBe(true);
  expect(twinkles(bound(wide), ...day)).toBe(false);
  expect(twinkles(bound(close, [venus]), ...day)).toBe(true);
});
