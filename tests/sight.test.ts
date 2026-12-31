// The words on the object card for how well it is seen (src/app/objects/sight.ts).
import { describe, expect, it } from 'vitest';
import {
  inTheSky,
  luxOfMagnitude,
  margin,
  moonSightOf,
  sightOf,
  spreadMargin,
  veil,
  whereToLook,
  widestPixel,
  thresholdLux,
  thresholdPatchLux,
  type MoonSight,
  type Sight,
} from '../src/app/objects/sight.ts';
import { centrePixelAngle } from '../src/render/projection.ts';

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

  it('knows from which field on the picture shows what the eye sees', () => {
    /** Light, lux; sky, cd/m²; whether it is on screen at 70°, 30° and 10° of 1080 pixels (lab/daylight-visibility). */
    const RUNS: [string, number, number, boolean[] | undefined][] = [
      ['Venus, high Sun', 1.57e-4, 2866, [false, false, true]],
      ['Venus, sunset', 1.51e-4, 330, [false, true, true]],
      ['Venus at −3°', 1.48e-4, 45.1, [true, true, true]],
      ['Jupiter, sunset', 1.42e-5, 131, [false, false, true]],
      ['Jupiter at −3°', 1.42e-5, 15.6, [true, true, true]],
      ['Vega at −3°', 2.04e-6, 15.7, [false, true, true]],
      ['Vega at −6°', 2.09e-6, 0.506, [true, true, true]],
      // The eye does not see them either.
      ['Vega by day', 2.03e-6, 522, undefined],
      ['Sirius by day', 7.7e-6, 965, undefined],
    ];
    for (const [what, lux, sky, shown] of RUNS) {
      const widest = widestPixel(lux, sky, 6.5);
      expect(
        widest && [70, 30, 10].map((fov) => centrePixelAngle((fov * Math.PI) / 180, 1080) <= widest),
        what,
      ).toEqual(shown);
    }
    // At night nothing was lost.
    expect(widestPixel(1e-6, 0.01, 6.5)).toBeUndefined();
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
    expect(sight(3.4, NIGHT, { spread: { major: 0.055, minor: 0.018 } }).why).toContain('pale glow');
    expect(sight(0, NIGHT, { elevation: 4 }).why).toContain('still climbing');
    expect(sight(0, NIGHT).why).not.toContain('It is low');
  });

  const ARCMIN = Math.PI / 10_800;
  /** The luminance of a sky of so many magnitudes to a square arcsecond */
  const skyOf = (mu: number) => 1.0855e5 * 10 ** (-0.4 * mu);
  it('has the least light of a patch between those of a point and of an even sky', () => {
    for (const b of [1e-4, 2e-4, 0.01, 0.1, 1, 10, 1000]) {
      expect(thresholdPatchLux(0, b) / thresholdLux(b)).toBeCloseTo(1, 9);
      let last = 0;
      for (let area = 1e-8; area < 0.1; area *= 3) {
        const now = thresholdPatchLux(area, b);
        expect(now).toBeGreaterThan(last);
        // And less contrast is enough for a larger one.
        if (last) expect(now / area).toBeLessThan((last / area) * 3);
        last = now;
      }
    }
    // By hand from its full model for 2e-4 cd/m² and M33: C = ((R/A)^0.6 + C∞^0.6)^(1/0.6).
    expect(thresholdPatchLux(1.962e-4, 2e-4) / (1.962e-4 * 2e-4)).toBeCloseTo(0.258, 1);
  });

  it('sees M31 and M33 where Crumey (2014, §3.1) finds them at the limit', () => {
    // An observer's field factor F as the faintest star over the darkest sky here: 6.93 − 2.5 log F at 21.83.
    const over = (v: number, major: number, minor: number, mu: number, F: number) =>
      spreadMargin(
        luxOfMagnitude(v, clear),
        { major: major * ARCMIN, minor: minor * ARCMIN },
        skyOf(mu),
        6.93 - 2.5 * Math.log10(F),
      );
    // M33 is just seen at 21.83 with F = 1.378; M31 by an average observer, F = 2, at 19.2.
    expect(Math.abs(over(5.7, 70.8, 41.7, 21.83, 1.378))).toBeLessThan(0.15);
    expect(Math.abs(over(3.4, 190, 60, 19.2, 2))).toBeLessThan(0.15);
    // That one does not see M33 under any natural sky, and M31 easily under a dark one.
    expect(over(5.7, 70.8, 41.7, 21.83, 2)).toBeLessThan(-0.3);
    expect(over(3.4, 190, 60, 21.5, 2)).toBeGreaterThan(0.8);
  });

  it('does not take the magnitude of a large object for that of a star', () => {
    const says = (v: number, major: number, minor: number, star?: number) =>
      words(v, NIGHT, {
        spread: {
          major: major * ARCMIN,
          minor: minor * ARCMIN,
          star: star === undefined ? undefined : luxOfMagnitude(star, clear),
        },
      });
    // As a star each of these would be seen, or be easy in binoculars.
    expect(words(5.7, NIGHT)).toBe('Needs dark skies');
    const table = {
      M31: says(3.4, 190, 60),
      M33: says(5.7, 70.8, 41.7),
      M42: says(4, 85, 60),
      M13: says(5.8, 20, 20),
      M81: says(6.9, 27, 14),
      M101: says(7.9, 29, 27),
      M57: says(8.8, 1.4, 1),
      M45: says(1.6, 110, 110, 2.87),
      M44: says(3.1, 95, 95, 6.3),
      'NGC 7000': says(4, 120, 100),
      'IC 1613': says(9.2, 16, 14),
      'a wide veil': says(9, 180, 180),
    };

    for (const name of ['M31', 'M33', 'M42', 'M13', 'M44'] as const) expect(table[name], name).toBe('Needs dark skies');
    // Its brightest star is seen from a city.
    expect(table.M45).toBe('Visible to the naked eye');
    // M101 too, under a dark sky; IC 1613 has more light than many a star that binoculars show, and is too thin for them.
    for (const name of ['M81', 'M57', 'M101'] as const) expect(table[name], name).toBe('Binoculars recommended');
    expect(words(9.2, NIGHT)).toBe('Binoculars recommended');
    expect(table['IC 1613']).toBe('Needs a telescope');
    expect(sight(7.9, NIGHT, { spread: { major: 29 * ARCMIN, minor: 27 * ARCMIN } }).why).toContain('city lights');
    expect(table['a wide veil']).toBe('Photography only');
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
