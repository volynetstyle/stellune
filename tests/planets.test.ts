import { describe, expect, it } from 'vitest';
import { tolerance } from '../spec/semantics.ts';
import { PLANETS } from '../src/astro/bodies.ts';
import { PLANET_REFLECTANCE } from '../src/physics/planetData.ts';
import { planetSpectrumV0 } from '../src/physics/sources.ts';
import { BAND_CENTRE_NM, CIE_X, CIE_Y, CIE_Z, SOLAR_IRRADIANCE } from '../src/physics/spectralData.ts';
import { BANDPASSES, DISC_PHOTOMETRY } from '../tools/data/planet-photometry.ts';
import observed from './fixtures/planet-colours.json' with { type: 'json' };

/** CIE 1976 u′v′ of sunlight reflected with the given albedo per band. */
function chromaticity(reflected: readonly number[]) {
  const [X, Y, Z] = [CIE_X, CIE_Y, CIE_Z].map((cmf) => cmf.reduce((sum, v, b) => sum + v * reflected[b]!, 0)) as [
    number,
    number,
    number,
  ];
  return [(4 * X) / (X + 15 * Y + 3 * Z), (9 * Y) / (X + 15 * Y + 3 * Z)] as const;
}
/** The photometry of the disc at a wavelength, on the straight line between its neighbours in wavelength. */
function photometry(name: keyof typeof DISC_PHOTOMETRY, nm: number) {
  const points = BANDPASSES.map((x, i) => ({ x, y: DISC_PHOTOMETRY[name][i]! }));
  const below = points.filter((p) => p.x <= nm).reduce((a, b) => (b.x > a.x ? b : a));
  const above = points.filter((p) => p.x > nm).reduce((a, b) => (b.x < a.x ? b : a));
  return below.y + ((above.y - below.y) * (nm - below.x)) / (above.x - below.x);
}

describe('light of the planets', () => {
  it.each(PLANETS.map((p) => p.name))('%s has the chromaticity of its photometry in 12 passbands', (name) => {
    const drawn = chromaticity(planetSpectrumV0(name));
    const measured = chromaticity(SOLAR_IRRADIANCE.map((sun, b) => sun * photometry(name, BAND_CENTRE_NM[b]!)));
    expect(Math.hypot(drawn[0] - measured[0], drawn[1] - measured[1])).toBeLessThan(tolerance('planet.spectrum', name));
  });

  it('reflectances are those of a disc: positive, below one, 16 bands', () => {
    for (const { name } of PLANETS) {
      expect(PLANET_REFLECTANCE[name]).toHaveLength(16);
      for (const v of PLANET_REFLECTANCE[name]) expect(v > 0 && v < 1).toBe(true);
    }
  });
});

describe('colour over the phase', () => {
  const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
  /** How much more the magnitude at a wavelength has changed since phase 0 than at that of V. */
  const change = (name: 'venus' | 'mars', nm: number, phase: number) => {
    const full = planetSpectrumV0(name),
      now = planetSpectrumV0(name, phase);
    const at = (x: number) => {
      const b = BAND_CENTRE_NM.findIndex((centre) => centre > x);
      const t = (x - BAND_CENTRE_NM[b - 1]!) / (BAND_CENTRE_NM[b]! - BAND_CENTRE_NM[b - 1]!);
      const m = (i: number) => -2.5 * Math.log10(now[i]! / full[i]!);
      return m(b - 1) * (1 - t) + m(b) * t;
    };
    return at(nm) - at(549);
  };
  /** The mean colour of Venus in a column of the table at these phases, measured and drawn. */
  const venus = (column: number, nm: number, from: number, to: number) => {
    const rows = observed.venus.filter(([phase]) => phase! >= from && phase! <= to);
    return {
      measured: mean(rows.map((row) => row[5]! - row[column]!)),
      drawn: mean(rows.map((row) => change('venus', nm, row[0]!))),
    };
  };

  it.each([
    ['415 nm', 1, 415.5, 'violet'],
    ['457 nm', 2, 457.3, undefined],
    ['501 nm', 3, 501.2, undefined],
    ['B', 4, 436, undefined],
  ] as const)('Venus turns bluer from 47° to 117° as it was seen to, %s', (_, column, nm, subject) => {
    const half = venus(column, nm, 44, 50),
      crescent = venus(column, nm, 115, 118);
    const measured = crescent.measured - half.measured,
      drawn = crescent.drawn - half.drawn;
    expect(Math.abs(drawn - measured)).toBeLessThan(tolerance('planet.phaseColour', subject));
    // A colour that stayed would be further from what was seen.
    expect(Math.abs(drawn - measured)).toBeLessThan(Math.abs(measured));
  });

  it('Mars turns redder from 10° to 40° as it was seen to, B − V', () => {
    const colour = ([a, b, c]: number[], phase: number) => a! / phase + b! * phase + c! * phase ** 2;
    const measured = mean(observed.mars.map((fit) => colour(fit, 40) - colour(fit, 10)));
    const drawn = change('mars', 436, 40) - change('mars', 436, 10);
    expect(Math.abs(drawn - measured)).toBeLessThan(tolerance('planet.phaseColour', 'mars'));
  });

  it('is joined to the magnitude: V is the same at every phase', () => {
    const v = (s: readonly number[]) => s.reduce((sum, x, b) => sum + x * CIE_Y[b]!, 0);
    for (const { name } of PLANETS)
      for (const phase of [0, 1, 12, 47, 90, 165, 179])
        expect(v(planetSpectrumV0(name, phase)) / v(planetSpectrumV0(name))).toBeCloseTo(1, 12);
  });

  it('stays beyond the phases it was measured at, and for the planets without a measurement', () => {
    expect(planetSpectrumV0('venus', 179)).toEqual(planetSpectrumV0('venus', 165));
    expect(planetSpectrumV0('mars', 60)).toEqual(planetSpectrumV0('mars', 50));
    for (const { name } of PLANETS)
      if (name !== 'venus' && name !== 'mars') expect(planetSpectrumV0(name, 12)).toEqual(planetSpectrumV0(name));
  });
});
