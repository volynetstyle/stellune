import { expect, it } from 'vitest';
import { Presentation } from '../src/app/presentation.ts';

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

it('starts each new gesture at reduced resolution after a long smooth drag', () => {
  const p = new Presentation();
  for (let i = 0; i <= 420; i++) p.due(i * 1000 / 60, true);
  expect(p.scale).toBe(1);
  expect(p.due(7020, false)).toBe(true);
  expect(p.scale).toBe(1);
  expect(p.due(7036, true)).toBe(true);
  expect(p.scale).toBe(0.75);
});

it('restores detail slowly during motion and immediately on release', () => {
  const p = new Presentation();
  p.due(0, true);
  expect(p.scale).toBe(0.75);
  let now = 0;
  for (let i = 0; i < 200; i++) p.due(now += 1000 / 60, true);
  expect(p.scale).toBe(0.85);
  for (let i = 0; i < 200; i++) p.due(now += 1000 / 60, true);
  expect(p.scale).toBe(1);
  for (let i = 0; i < 60; i++) p.due(now += i % 4 ? 16 : 33, true);
  expect(p.scale).toBe(0.75);
  expect(p.due(now + 16, false)).toBe(true);
  expect(p.scale).toBe(1);
});
