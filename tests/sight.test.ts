// The words on the object card for how well it is seen (src/app/objects/sight.ts).
import { describe, expect, it } from 'vitest';
import { luxOfMagnitude, margin, sightOf, veil, whereToLook, type Sight } from '../src/app/objects/sight.ts';

const clear = () => 1;
const NIGHT = 2e-4,
  MOONLIT = 0.01,
  DUSK = 5,
  NOON = 5000;
const above = (v: number, background: number, through: (band: number) => number = clear) =>
  margin(luxOfMagnitude(v, through), background, 6.5);
const sight = (v: number, background: number, more: Partial<Sight> = {}) =>
  sightOf({
    lux: luxOfMagnitude(v, clear),
    background,
    darkSkyLimit: 6.5,
    elevation: 45,
    rising: true,
    diffuse: false,
    ...more,
  });
const words = (v: number, background: number, more: Partial<Sight> = {}) =>
  sight(v, background, more).words;

describe('how well an object is seen', () => {
  it('ends at the limit of a dark sky, and one magnitude of light is one of margin', () => {
    expect(above(6.5, NIGHT)).toBeCloseTo(0, 6);
    expect(above(5.5, NIGHT)).toBeCloseTo(1, 6);
  });

  it('gets worse with a brighter sky and thicker air', () => {
    const steps = [NIGHT, MOONLIT, DUSK, NOON].map((b) => above(1, b));
    for (let i = 1; i < steps.length; i++) expect(steps[i]!).toBeLessThan(steps[i - 1]!);
    expect(above(1, NIGHT, () => 0.1)).toBeCloseTo(above(1, NIGHT) - 2.5, 6);
  });

  it('says what an observer knows', () => {
    expect(words(-2.4, NIGHT)).toBe('Bright, hard to miss');
    expect(words(3.5, NIGHT)).toBe('Visible to the naked eye');
    expect(words(5.5, NIGHT)).toBe('Needs dark skies');
    expect(words(7.8, NIGHT)).toBe('Binoculars recommended');
    expect(words(12, NIGHT)).toBe('Needs a telescope');
    expect(words(17, NIGHT)).toBe('Photography only');
    expect(words(0, NOON)).toBe('Not visible in daylight');
    expect(words(5, DUSK)).toBe('Not visible: the sky is too bright');
  });

  it('explains what it takes', () => {
    // 5.5 magnitudes under the limit: 7 mm × 10^1.1 = 88 mm.
    expect(sight(12, NIGHT).why).toContain('about 90 mm');
    expect(sight(3.4, NIGHT, { diffuse: true }).why).toContain('pale glow');
    expect(sight(0, NIGHT, { elevation: 4 }).why).toContain('still climbing');
    expect(sight(0, NIGHT).why).not.toContain('It is low');
  });

  it('tells a low object that rises from one that sets', () => {
    expect(words(0, NIGHT, { elevation: 4 })).toMatch(/still rising$/);
    expect(words(0, NIGHT, { elevation: 4, rising: false })).toMatch(/setting$/);
  });

  it('says where to look', () => {
    expect(whereToLook(92, 30)).toBe('East, a third of the way up');
    expect(whereToLook(140, 45)).toBe('Southeast, halfway up');
    expect(whereToLook(359, 5)).toBe('North, just above the horizon');
    expect(whereToLook(270, 84.9)).toBe('West, almost overhead');
    expect(whereToLook(270, 85)).toBe('Directly overhead');
    expect(whereToLook(0, -0.2)).toBe('North, on the horizon');
  });

  it('loses a faint star beside the full Moon', () => {
    expect(above(4, NIGHT + veil(0.25, 1))).toBeLessThan(0);
    expect(above(4, NIGHT + veil(0.25, 90))).toBeGreaterThan(1);
  });
});
