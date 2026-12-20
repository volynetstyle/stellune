import { describe, expect, it } from 'vitest';
import { tolerance } from '../spec/semantics.ts';
import { PLANETS } from '../src/astro/bodies.ts';
import { PLANET_REFLECTANCE } from '../src/physics/planetData.ts';
import { planetSpectrumV0 } from '../src/physics/sources.ts';
import { BAND_CENTRE_NM, CIE_X, CIE_Y, CIE_Z, SOLAR_IRRADIANCE } from '../src/physics/spectralData.ts';
import { BANDPASSES, DISC_PHOTOMETRY } from '../tools/data/planet-photometry.ts';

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
