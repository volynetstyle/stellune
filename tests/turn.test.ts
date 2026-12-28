// The way of the view to an object (src/app/input/turn.ts), and what a hand on the sky means for it (pointer.ts).
import { describe, expect, it } from 'vitest';
import { onTap } from '../src/app/input/pointer.ts';
import { turned, turnTime } from '../src/app/input/turn.ts';
import { DEG } from '../src/astro/vec.ts';

const heading = (azimuth: number, elevation: number) => ({ azimuth: azimuth * DEG, elevation: elevation * DEG });

describe('a turn to an object', () => {
  it('goes the shorter way round, without a jump, and ends on it', () => {
    const from = heading(350, 10),
      to = heading(20, 40);
    let last = from;
    for (let part = 0.02; part < 1; part += 0.02) {
      const now = turned(from, to, part),
        step = Math.abs(Math.sin(now.azimuth - last.azimuth));
      expect(step).toBeLessThan(0.07 * 30 * DEG);
      expect(now.elevation).toBeGreaterThan(last.elevation);
      expect(now.azimuth).toBeGreaterThanOrEqual(0);
      last = now;
    }
    expect(turned(from, to, 1)).toBe(to);
    expect(Math.abs(last.elevation - to.elevation)).toBeLessThan(0.01 * DEG);
  });

  it('is short, longer for a longer way, and none for none', () => {
    expect(turnTime(heading(10, 20), heading(10, 20))).toBe(0);
    expect(turnTime(heading(10, 20), heading(370, 20))).toBe(0);
    const near = turnTime(heading(10, 20), heading(12, 20)),
      far = turnTime(heading(10, 20), heading(60, 20));
    expect(near).toBeGreaterThan(200);
    expect(far).toBeGreaterThan(near);
    expect(turnTime(heading(10, -80), heading(190, 80))).toBeLessThanOrEqual(900);
  });
});

describe('a hand on the sky', () => {
  const sky = () => {
    const target = new EventTarget(),
      seen: string[] = [];
    onTap(
      target as HTMLElement,
      () => seen.push('tap'),
      () => seen.push('drag'),
    );
    const send = (type: string, pointerId: number, x: number, more: object = {}) =>
      target.dispatchEvent(
        Object.assign(new Event(type), {
          pointerId,
          clientX: x,
          clientY: 0,
          button: 0,
          isPrimary: pointerId === 1,
          ...more,
        }),
      );
    return { seen, send };
  };

  it('taps where it stays and drags once where it goes', () => {
    const { seen, send } = sky();
    send('pointerdown', 1, 0);
    send('pointermove', 1, 4);
    send('pointerup', 1, 4);
    expect(seen).toEqual(['tap']);
    send('pointerdown', 1, 0);
    for (const x of [4, 8, 12]) send('pointermove', 1, x);
    send('pointerup', 1, 12);
    expect(seen).toEqual(['tap', 'drag']);
  });

  it('zooms with two fingers without either, and drags with the one that is left', () => {
    const { seen, send } = sky();
    send('pointerdown', 1, 0);
    send('pointerdown', 2, 100);
    for (let i = 1; i < 10; i++) {
      send('pointermove', 1, -10 * i);
      send('pointermove', 2, 100 + 10 * i);
    }
    send('pointerup', 1, -90);
    send('pointermove', 2, 193);
    expect(seen).toEqual([]);
    send('pointermove', 2, 210);
    expect(seen).toEqual(['drag']);
    send('pointerup', 2, 210);
    expect(seen).toEqual(['drag']);
  });

  it('is nothing when the system takes it, or with another button', () => {
    const { seen, send } = sky();
    send('pointerdown', 1, 0);
    send('pointercancel', 1, 0);
    send('pointerdown', 1, 0, { button: 2 });
    send('pointermove', 1, 50);
    send('pointerup', 1, 50, { button: 2 });
    expect(seen).toEqual([]);
    send('pointerdown', 1, 0);
    send('pointerup', 1, 0);
    expect(seen).toEqual(['tap']);
  });
});
