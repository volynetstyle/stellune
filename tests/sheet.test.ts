// Where the card and the time bar of a phone come to rest (src/app/ui/snap.ts).
import { describe, expect, it } from 'vitest';
import { band, hides, rest } from '../src/app/ui/snap.ts';

const FOLD = 300;
describe('the card on a phone', () => {
  it('stays where it is without a real push', () => {
    expect(rest(20, 0, FOLD, true)).toBe('open');
    expect(rest(FOLD - 20, 0, FOLD, false)).toBe('folded');
    expect(rest(FOLD + 20, 0, FOLD, false)).toBe('folded');
  });
  it('goes one place on, by way or by speed', () => {
    expect(rest(100, 0, FOLD, true)).toBe('folded');
    expect(rest(20, 1, FOLD, true)).toBe('folded');
    expect(rest(FOLD - 100, 0, FOLD, false)).toBe('open');
    expect(rest(FOLD - 20, -1, FOLD, false)).toBe('open');
    expect(rest(FOLD + 60, 0, FOLD, false)).toBe('gone');
    expect(rest(FOLD + 10, 1, FOLD, false)).toBe('gone');
  });
  it('is not lost by one hard throw from open, only by the finger itself', () => {
    expect(rest(100, 5, FOLD, true)).toBe('folded');
    expect(rest(FOLD + 60, 0, FOLD, true)).toBe('gone');
  });
  it('turns back with the finger', () => {
    expect(rest(FOLD - 100, 1, FOLD, false)).toBe('folded');
  });
});

it('hides the time bar and brings it back after a third of its height', () => {
  expect(hides(20, 0, 90, false)).toBe(false);
  expect(hides(40, 0, 90, false)).toBe(true);
  expect(hides(5, 0.5, 90, false)).toBe(true);
  expect(hides(80, 0, 90, true)).toBe(true);
  expect(hides(50, 0, 90, true)).toBe(false);
});

it('gives way less beyond the ends', () => {
  expect([band(-40, 0, 90), band(45, 0, 90), band(130, 0, 90)]).toEqual([-10, 45, 100]);
});
