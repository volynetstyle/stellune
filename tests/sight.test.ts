// The words on the object card for how well it is seen (src/app/objects/sight.ts).
import { describe, expect, it } from 'vitest';
import {
  inTheSky,
  luxOfMagnitude,
  margin,
  moonSightOf,
  sightOf,
  veil,
  whereToLook,
  type MoonSight,
  type Sight,
} from '../src/app/objects/sight.ts';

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
    sunElevation: background > 100 ? 40 : background > 0.05 ? -6 : -40,
    sunDistance: 90,
    ...more,
  });
const words = (v: number, background: number, more: Partial<Sight> = {}) => sight(v, background, more).words;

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
    expect(words(0, NOON)).toBe('Hidden in the daylight glare');
    expect(words(5, DUSK)).toBe('Lost in the twilight');
    expect(words(5, DUSK, { sunElevation: -40 })).toBe('Lost in the moonlight');
  });

  it('sends nobody to look beside the Sun', () => {
    const near = { sunDistance: 9 };
    expect(words(-4, NOON, near)).toBe('Too close to the Sun to observe safely');
    expect(words(-4, NOON, { ...near, elevation: 5 })).toBe('Too close to the Sun to observe safely');
    expect(words(-4, DUSK, near)).not.toContain('Sun');
  });

  it('knows Venus by day, and that no dark place helps there', () => {
    expect(words(-4.6, NOON)).toBe('Possible by day, if you know where');
    expect(words(-1.5, NOON)).toBe('Hidden in the daylight glare');
    for (let v = -5; v < 8; v += 0.25)
      for (const background of [DUSK, 50, NOON]) expect(words(v, background)).not.toMatch(/dark skies|city/);
  });

  /** The Moon at 45°, by its light outside the air, lux (Allen: 0.27 full, a tenth of it at the quarters). */
  const moon = (lux: number, illuminated: number, background: number, more: Partial<MoonSight> = {}) =>
    moonSightOf({
      lux,
      illuminated,
      background,
      radius: 0.0045,
      sunlight: 1,
      elevation: 45,
      rising: true,
      sunElevation: background > 100 ? 40 : background > 0.05 ? -6 : -40,
      sunDistance: (Math.acos(1 - 2 * illuminated) * 180) / Math.PI,
      ...more,
    }).state;
  it('sees the Moon as a disc, in each of its lights', () => {
    expect(moon(0.27, 1, 0.01)).toBe('bright');
    expect(moon(0.025, 0.5, 0.001)).toBe('bright');
    expect(moon(0.025, 0.5, NOON)).toBe('pale');
    // Over the dark blue far from the Sun, and full over the last light of the day.
    expect(moon(0.025, 0.5, 1200)).toBe('pale');
    expect(moon(0.25, 1, 300, { sunElevation: 1 })).toBe('bright');
    expect(moon(0.0003, 0.05, NOON)).toBe('daylight');
    expect(moon(0.0003, 0.03, DUSK)).toBe('thin');
    expect(moon(0.00001, 0.003, DUSK, { sunDistance: 6 })).toBe('new');
    expect(moon(0.00001, 0.003, NOON, { sunDistance: 6 })).toBe('near the Sun');
    expect(moon(0.03, 1, 0.001, { sunlight: 0.1 })).toBe('shadow');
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
    expect(inTheSky(140, 45)).toBe('in the southeast');
    expect(inTheSky(140, 75)).toBe('high overhead');
  });

  it('loses a faint star beside the full Moon', () => {
    expect(above(4, NIGHT + veil(0.25, 1))).toBeLessThan(0);
    expect(above(4, NIGHT + veil(0.25, 90))).toBeGreaterThan(1);
  });
});
