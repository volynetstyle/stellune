// The dial beside the clock (src/app/timeline/dial.ts): what it counts, and which way it turns.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Zone } from '../src/app/places/zone.ts';
import { Dial, gear, UNITS } from '../src/app/timeline/dial.ts';

const name = (speed: number, was?: number) => UNITS[gear(speed, was)]!.name;
describe('the unit it counts', () => {
  it('has marks that can be told apart, at every speed of the clock', () => {
    expect([0, 1, 60, 600, 3600].map((rate) => name(rate))).toEqual(['second', 'second', 'minute', 'minute', 'hour']);
    // The fastest throw of the tape, 2.5 px in a millisecond.
    expect(name(150_000)).toBe('day');
  });
  it('does not go to and fro at one speed', () => {
    for (let speed = 1; speed < 200_000; speed *= 1.01)
      for (const was of [0, 1, 2, 3]) expect(gear(speed, gear(speed, was))).toBe(gear(speed, was));
    // Ten marks a second are few enough to stay, and too many to come back to.
    expect([name(10, 0), name(10, 1), name(8, 1)]).toEqual(['second', 'minute', 'second']);
  });
});

const NOON = Date.UTC(2026, 11, 29, 12, 0, 0);
function dial(calm = false) {
  let turned = NaN;
  const svg = { style: { setProperty: (_: string, to: string) => (turned = Number(to)) }, animate: vi.fn() },
    mark = { textContent: '' },
    dataset: Record<string, string> = {};
  let flows = false;
  const clock = {
    querySelector: (what: string) => (what === 'svg' ? svg : mark),
    toggleAttribute: (_: string, is: boolean) => (flows = is),
    dataset,
  };
  const dial = new Dial(clock as unknown as HTMLElement, () => calm),
    zone = new Zone('UTC');
  let now = performance.now();
  return {
    /** The frame `after` ms later. */
    frame: (utcMs: number, rate: number, after = 16, jumps = 0) => dial.draw(utcMs, zone, rate, jumps, (now += after)),
    get seen() {
      return { mark: mark.textContent, unit: dataset.unit, turned, flows };
    },
  };
}

describe('the ring', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    vi.stubGlobal('window', globalThis);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('turns by one mark a second, and over the full minute without going back', () => {
    const d = dial();
    d.frame(NOON + 57_000, 1);
    let { turned } = d.seen;
    const marks: string[] = [];
    for (let s = 58; s < 63; s++) {
      d.frame(NOON + s * 1000, 1, 1000);
      expect(d.seen.turned - turned).toBe(1);
      ({ turned } = d.seen);
      marks.push(d.seen.mark);
    }
    expect(marks).toEqual(['58', '59', '00', '01', '02']);
    expect(d.seen).toMatchObject({ unit: 'second', flows: false });
  });

  it('turns back with the time', () => {
    const d = dial();
    d.frame(NOON + 60_000, -1);
    const { turned } = d.seen;
    d.frame(NOON + 58_500, -1, 1500);
    expect([d.seen.mark, d.seen.turned - turned]).toEqual(['58', -1]);
  });

  it('keeps to the second when the sky has few frames', () => {
    const d = dial();
    d.frame(NOON + 800, 1);
    expect(d.seen.mark).toBe('00');
    vi.advanceTimersByTime(190);
    expect(d.seen.mark).toBe('01');
    // A frame with a time a little older does not take it back.
    d.frame(NOON + 960, 1, 160);
    expect(d.seen.mark).toBe('01');
  });

  it('counts minutes and hours while the time runs fast', () => {
    const d = dial();
    d.frame(NOON, 60);
    expect(d.seen).toMatchObject({ unit: 'minute', mark: '00', flows: false });
    d.frame(NOON + 60_000, 60, 1000);
    expect(d.seen.mark).toBe('01');
    d.frame(NOON + 90_000, 600);
    expect(d.seen).toMatchObject({ unit: 'minute', flows: true });
    d.frame(NOON + 3_600_000, 3600);
    expect(d.seen).toMatchObject({ unit: 'hour', mark: '13', flows: false });
  });

  it('follows a hand on the tape, and is back at the seconds once it rests', () => {
    const d = dial();
    d.frame(NOON, 0);
    let at = NOON;
    // Four pixels a frame: four hours a second.
    for (let i = 0; i < 40; i++) d.frame((at += 240_000), 0);
    expect(d.seen.unit).toBe('hour');
    at += 12_000;
    for (let i = 0; i < 3; i++) d.frame(at, 0);
    expect(d.seen.unit).toBe('hour');
    vi.advanceTimersByTime(300);
    expect(d.seen).toMatchObject({ unit: 'second', mark: '12', flows: false });
    expect(((d.seen.turned % 120) + 120) % 120).toBe(12);
  });

  it('takes a jump for no speed, and goes there the short way', () => {
    const d = dial();
    d.frame(NOON + 5000, 0);
    const { turned } = d.seen;
    d.frame(NOON + 86_400_000 * 40 + 115_000, 0, 16, 1);
    expect(d.seen).toMatchObject({ unit: 'second', mark: '55', turned: turned - 10 });
  });

  it('only steps for those who ask for less motion', () => {
    const d = dial(true);
    d.frame(NOON, 600);
    d.frame(NOON + 630_000, 600, 1050);
    expect(d.seen).toMatchObject({ unit: 'minute', flows: false });
    expect(Number.isInteger(d.seen.turned)).toBe(true);
  });
});
