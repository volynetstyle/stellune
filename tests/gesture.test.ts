import { describe, expect, it } from 'vitest';
import { aim, Gesture, grip, resample, speed, type Sample } from '../src/app/input/gesture.ts';
import { DEG } from '../src/astro/vec.ts';
import { MAX_FOV, MIN_FOV, project, unproject } from '../src/render/projection.ts';

const size = { cssWidth: 390, cssHeight: 844 };
const W = size.cssWidth,
  H = size.cssHeight;
const sky = (elevation = 20, fov = 70) => ({ view: { azimuth: 3, elevation: elevation * DEG, fov: fov * DEG } });
const at = (x: number, y: number, time: number): Sample => ({ x, y, time });
const turned = (a: number, b: number) => Math.abs(a - b - 2 * Math.PI * Math.round((a - b) / (2 * Math.PI)));
/** The pixel distance between a direction and where it should be. */
const off = (state: ReturnType<typeof sky>, direction: ReturnType<typeof unproject>, x: number, y: number) => {
  const p = project(direction, state.view, W, H)!;
  return Math.hypot(p[0] - x, p[1] - y);
};

describe('aim', () => {
  it('keeps the point that was taken under the finger, at every field of view and over the zenith', () => {
    for (const fov of [0.1, 5, 70, 120])
      for (const elevation of [-40, 10, 50, 75]) {
        const state = sky(elevation, fov),
          held = grip(state.view, 190, 300, size);
        for (const [x, y] of [
          [198, 300],
          [198, 340],
          [190, 420],
          [180, 260],
          [190, 300],
        ] as const) {
          aim(state.view, held, x, y, size);
          // The view stops at the zenith and does not turn over.
          const stopped = state.view.elevation > 89.89 * DEG;
          expect(stopped).toBe(fov === 120 && elevation === 75 && y === 420);
          if (!stopped) expect(off(state, held.direction, x, y), `${fov}° at ${elevation}°`).toBeLessThan(1e-4);
        }
        expect(state.view.elevation / DEG).toBeCloseTo(elevation, 6);
        expect(turned(state.view.azimuth, 3)).toBeLessThan(1e-6);
      }
  });

  it('stays where it is most nearly right when no view without roll has the point there', () => {
    const state = sky(50, 120),
      held = grip(state.view, 195, 100, size);
    for (let x = 195; x <= 390; x += 5) aim(state.view, held, x, 100, size);
    expect(state.view.elevation / DEG).toBeLessThan(80);
    // The finger comes back, and so does the view.
    for (let x = 390; x >= 195; x -= 5) aim(state.view, held, x, 100, size);
    expect(off(state, held.direction, 195, 100)).toBeLessThan(1e-4);
    expect(state.view.elevation / DEG).toBeCloseTo(50, 6);
  });
});

describe('resample', () => {
  const steady = [0, 8, 16, 24].map((t) => at(t, 2 * t, t));
  it('finds the finger between samples or shortly past the last', () => {
    expect(resample(steady, 20)).toEqual(at(20, 40, 20));
    expect(resample(steady, 26)).toEqual(at(26, 52, 26));
    // Never further than half the time between the last two.
    expect(resample(steady, 35)).toEqual(at(28, 56, 28));
    expect(resample([at(0, 0, 0), at(18, 0, 18)], 35).x).toBeCloseTo(26);
  });
  it('does not guess from one sample, from two at once, from distant ones, or for a finger that stopped', () => {
    expect(resample([at(5, 5, 5)], 25)).toEqual(at(5, 5, 5));
    expect(resample([at(0, 0, 0), at(9, 0, 1)], 4).x).toBe(9);
    expect(resample([at(0, 0, 0), at(9, 0, 30)], 35).x).toBe(9);
    expect(resample(steady, 45)).toEqual(at(24, 48, 24));
  });
});

describe('a finger on the screen', () => {
  /** The steps on the screen of a finger at 1 px per ms, with samples that reach the page `late`, and how far behind it is. */
  const drag = (touchHz: number, displayHz: number, late: number, touch = true) => {
    const state = sky(0, 40),
      gesture = new Gesture(state, size, () => false),
      places: number[] = [];
    const scale = H / 2 / Math.tan(20 * DEG);
    gesture.press(1, at(W / 2, H / 2, 0), touch);
    let now = 1000 / displayHz,
      t = 1000 / touchHz,
      behind = 0;
    for (; now < 600; now += 1000 / displayHz) {
      for (; t <= now - late; t += 1000 / touchHz) gesture.move(1, [at(W / 2 + t, H / 2, t)]);
      gesture.step(now);
      const x = scale * Math.tan(3 - state.view.azimuth);
      if (now > 250) {
        places.push(x);
        behind += now - x;
      }
    }
    const steps = places.slice(1).map((x, i) => x - places[i]!);
    return { spread: Math.max(...steps) - Math.min(...steps), behind: behind / places.length };
  };
  it('moves the sky evenly whatever the rates and the delay are, and no later than its last samples', () => {
    for (const late of [1, 8, 15])
      for (const [touch, display] of [
        [90, 60],
        [120, 60],
        [125, 60],
        [60, 90],
      ] as const) {
        const even = drag(touch, display, late),
          raw = drag(touch, display, late, false),
          name = `${touch}/${display} Hz ${late} ms`;
        expect(even.spread, name).toBeLessThan(1.5);
        expect(even.behind, name).toBeLessThan(raw.behind + 1);
      }
    expect(drag(90, 60, 8, false).spread).toBeGreaterThan(11);
  });
  it('is shown where it stopped', () => {
    const state = sky(),
      gesture = new Gesture(state, size, () => false),
      { direction } = grip(state.view, 100, 400, size);
    gesture.press(1, at(100, 400, 0), true);
    for (let t = 8; t <= 80; t += 8) {
      gesture.move(1, [at(100 + t, 400, t)]);
      gesture.step(t + 6);
    }
    let now = 86;
    while (gesture.active) gesture.step((now += 16));
    expect(now).toBeLessThan(150);
    expect(off(state, direction, 180, 400)).toBeLessThan(1e-4);
  });
});

describe('speed', () => {
  it('is that of the last tenth of a second', () => {
    const samples = [at(0, 0, 0), ...[300, 310, 320, 330, 340, 350].map((t) => at(2 * t, -t, t))];
    const [vx, vy] = speed(samples, 355);
    expect(vx).toBeCloseTo(2);
    expect(vy).toBeCloseTo(-1);
  });
  it('is none for a finger that rested or never moved', () => {
    const samples = [at(0, 0, 0), at(20, 0, 10), at(40, 0, 20)];
    expect(speed(samples, 61)).toEqual([0, 0]);
    expect(speed(samples.slice(0, 1), 5)).toEqual([0, 0]);
    // Only what came after a rest counts.
    expect(speed([at(0, 0, 0), at(90, 0, 10), at(90, 0, 70), at(100, 0, 80)], 80)[0]).toBeCloseTo(1);
  });
});

/** A flick of `v` px per ms, then frames at `hz` until the sky rests. */
function flick(v: number, hz: number, { calm = false, rest = 0, taken = false, frames = Infinity, length = 80 } = {}) {
  const state = sky(),
    gesture = new Gesture(state, size, () => calm);
  gesture.press(1, at(195, 400, 0), true);
  for (let t = 8; t <= length; t += 8) gesture.move(1, [at(195 + v * t, 400, t)]);
  gesture.step(length);
  gesture.release(1, length + rest, taken);
  const released = { ...state.view };
  let now = length + rest,
    drawn = 0;
  for (; gesture.active && drawn < frames; drawn++) gesture.step((now += 1000 / hz));
  return { state, gesture, released, time: now - length - rest, now };
}

describe('a released sky', () => {
  it('glides to the same place at every frame rate, and rests within two seconds', () => {
    const [slow, fast] = [flick(1, 24), flick(1, 144)] as const;
    expect(turned(fast.state.view.azimuth, fast.released.azimuth) / DEG).toBeGreaterThan(15);
    expect(turned(slow.state.view.azimuth, fast.state.view.azimuth)).toBeLessThan(0.1 * DEG);
    expect(fast.time).toBeLessThan(2000);
  });
  it('goes on as if the finger had not been lifted', () => {
    const state = sky(0, 40),
      gesture = new Gesture(state, size, () => false),
      places: number[] = [];
    gesture.press(1, at(W / 2, H / 2, 0), true);
    let t = 0;
    for (let now = 16; now < 260; now += 1000 / 60) {
      for (t += 1000 / 120; t <= now - 10; t += 1000 / 120) gesture.move(1, [at(W / 2 + t, H / 2, t)]);
      t -= 1000 / 120;
      if (now > 180 && now < 197) gesture.release(1, t + 4);
      gesture.step(now);
      places.push((H / 2 / Math.tan(20 * DEG)) * Math.tan(3 - state.view.azimuth));
    }
    const steps = places
      .slice(1)
      .map((x, i) => x - places[i]!)
      .slice(6);
    for (const [i, step] of steps.entries()) if (i) expect(step / steps[i - 1]!, `${steps}`).toBeGreaterThan(0.9);
    for (const step of steps) expect(step).toBeLessThan(18);
  });
  it.each([
    ['rested first', 1, { rest: 60 }],
    ['was taken away by the system', 1, { taken: true }],
    ['hardly moved', 0.04, {}],
    ['only tapped', 0.15, { length: 32 }],
    ['may not move by itself', 1, { calm: true }],
  ] as const)('stays when the finger %s', (_, v, options) => {
    const { state, released, time } = flick(v, 60, options);
    expect(time).toBe(0);
    expect(state.view).toEqual(released);
  });
  it('is caught by a touch, and gives way to whatever else turns the view', () => {
    const caught = flick(1, 60, { frames: 5 });
    const held = { ...caught.state.view };
    caught.gesture.press(2, at(100, 100, caught.now + 5), true);
    caught.gesture.step(caught.now + 20);
    expect(caught.state.view).toEqual(held);
    const led = flick(1, 60, { frames: 5 });
    led.state.view.azimuth = 1;
    led.gesture.step(led.now + 16);
    expect(led.gesture.active).toBe(false);
    expect(led.state.view.azimuth).toBe(1);
  });
  it('goes no further than a screen, or half a turn near the zenith', () => {
    const { state, released } = flick(20, 60, { length: 24 });
    expect(turned(state.view.azimuth, released.azimuth) / DEG).toBeLessThan(80);
    const near = sky(88),
      gesture = new Gesture(near, size, () => false);
    gesture.press(1, at(195, 420, 0), true);
    for (let t = 8; t <= 40; t += 8) gesture.move(1, [at(195 + t / 5, 420, t)]);
    gesture.release(1, 40);
    const from = near.view.azimuth;
    let sum = 0,
      last = from;
    for (let now = 45; gesture.active; now += 5) {
      gesture.step(now);
      sum += turned(near.view.azimuth, last);
      last = near.view.azimuth;
    }
    expect(sum).toBeLessThan(Math.PI);
  });
});

describe('two fingers', () => {
  it('zoom by the ratio of their distances around their middle, both at once', () => {
    const state = sky(),
      gesture = new Gesture(state, size, () => false);
    gesture.press(1, at(150, 400, 0), true);
    gesture.press(2, at(240, 400, 1), true);
    expect(gesture.press(3, at(0, 0, 2), true)).toBe(false);
    const middle = unproject(195, 400, state.view, W, H);
    for (let i = 1; i <= 10; i++) {
      gesture.move(1, [at(150 - 5 * i, 400 + i, 8 * i)]);
      gesture.move(2, [at(240 + 5 * i, 400 + i, 8 * i)]);
    }
    gesture.release(1, 85);
    expect(state.view.fov / DEG).toBeCloseTo((70 * 90) / 190);
    expect(off(state, middle, 195, 410)).toBeLessThan(1e-4);
    // Lifting one after the other is no flick.
    gesture.release(2, 95);
    expect(gesture.active).toBe(false);
  });
});

describe('a wheel', () => {
  const run = (hz: number, calm = false) => {
    const state = sky(),
      gesture = new Gesture(state, size, () => calm);
    const direction = unproject(300, 200, state.view, W, H),
      steps: number[] = [];
    gesture.wheel(300, 200, 100, 0, 1000);
    for (let now = 1003; gesture.active; now += 1000 / hz) {
      const { fov } = state.view;
      gesture.step(now);
      steps.push(state.view.fov / fov);
      expect(off(state, direction, 300, 200)).toBeLessThan(1e-3);
    }
    return { fov: state.view.fov / DEG, steps };
  };
  it('zooms by the same factor as ever, over several frames and around the cursor', () => {
    for (const hz of [30, 60, 144]) expect(run(hz).fov).toBeCloseTo(70 * Math.exp(0.15), 3);
    const { steps } = run(60);
    expect(steps[0]).toBeGreaterThan(1.02);
    expect(Math.max(...steps)).toBeLessThan(1.045);
    expect(steps.length).toBeLessThan(35);
    expect(run(60, true).steps).toHaveLength(1);
  });
  it('is not eased on a trackpad, in a swipe whose later steps are large', () => {
    const state = sky(),
      gesture = new Gesture(state, size, () => false);
    let sum = 0;
    for (const [i, delta] of [2, 9, 40, 60, 35, 8].entries()) {
      gesture.wheel(195, 422, delta, 0, 1000 + 16 * i);
      gesture.step(1002 + 16 * i);
      expect(state.view.fov / DEG).toBeCloseTo(70 * Math.exp((sum += delta) * 0.0015));
      expect(gesture.active).toBe(false);
    }
  });
  it('knows a notch counted in lines or pages, and stops at the limits', () => {
    for (const [delta, mode] of [
      [3, 1],
      [1, 2],
    ] as const) {
      const state = sky(),
        gesture = new Gesture(state, size, () => false);
      gesture.wheel(195, 422, delta, mode, 1000);
      for (let now = 1000; gesture.active; now += 16) gesture.step(now);
      expect(state.view.fov / DEG).toBeCloseTo(70 * Math.exp(0.15), 3);
    }
    const state = sky(),
      gesture = new Gesture(state, size, () => false);
    for (const [sign, limit] of [
      [1, MAX_FOV],
      [-1, MIN_FOV],
    ] as const) {
      for (let i = 0; i < 200; i++) gesture.wheel(195, 422, sign * 120, 0, 1000 + i);
      for (let now = 1200; gesture.active; now += 16) gesture.step(now);
      expect(state.view.fov / DEG).toBeCloseTo(limit, 6);
      // Nothing is left to zoom but the rounding.
      gesture.wheel(195, 422, sign * 120, 0, 9000);
      gesture.step(9005);
      expect(gesture.active).toBe(false);
      expect(state.view.fov / DEG).toBeCloseTo(limit, 6);
    }
  });
});
