import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { tolerance } from '../spec/semantics.ts';
import { localEarthRadius } from '../src/astro/earth.ts';
import { atmosphereProfile, bandCoefficients, CLEAR_SKY } from '../src/physics/atmosphere.ts';
import { refractionTable } from '../src/physics/refraction.ts';
import { AIR_REFRACTIVITY, BAND_COUNT } from '../src/physics/spectralData.ts';
import { sunlightTable, type Sunlight } from '../src/physics/sunlight.ts';
import { projectPath, sunlightAt } from './helpers.ts';

const DEG = Math.PI / 180;
const radius = localEarthRadius(45);
const profile = atmosphereProfile(CLEAR_SKY),
  { topKm } = profile;

/** By the height and the angle between the vertical and the source's true place. */
const lit = (table: Sunlight, height: number, angle: number, band: number) =>
  sunlightAt(table, radius, topKm, height, angle, band);

describe('sunlight inside the air', () => {
  it('is that of rays followed step by step through the same column', () => {
    const fixture = JSON.parse(readFileSync(projectPath('tests/fixtures/sunlight.json'), 'utf8')) as {
      heightsKm: number[];
      anglesDeg: number[];
      bands: number[];
      light: number[][][];
    };
    const start = performance.now();
    const table = sunlightTable(profile, bandCoefficients(CLEAR_SKY), radius, 0);
    const time = performance.now() - start;
    let worst = 0,
      where = '',
      ratio = 0;
    fixture.heightsKm.forEach((z, i) =>
      fixture.anglesDeg.forEach((angle, j) =>
        fixture.bands.forEach((band, k) => {
          const reference = fixture.light[i]![j]![k]!,
            ours = lit(table, z, angle * DEG, band),
            off = Math.abs(ours - reference);
          if (reference > 0.01) ratio = Math.max(ratio, Math.abs(ours / reference - 1));
          if (off > worst) [worst, where] = [off, `${z} km, ${angle}°, band ${band}: ${ours} for ${reference}`];
        }),
      ),
    );
    console.log(
      `sunlight in the air: worst ${worst.toFixed(5)} (${where}), ${(100 * ratio).toFixed(2)} % where more than 0.01 is left; ` +
        `edge ${(table.dip / DEG).toFixed(3)}° under the horizon; ${time.toFixed(0)} ms`,
    );
    expect(worst).toBeLessThan(tolerance('sunlight.air'));
  });

  it('carries as much light through a vertical line as its rays do, if nothing dims it', () => {
    const none = new Float32Array(BAND_COUNT),
      table = sunlightTable(profile, { rayleigh: none, aerosol: none, ozone: none }, radius, 0);
    const n = (z: number) => 1 + AIR_REFRACTIVITY[6]! * profile.densityRatioAt(z);
    // The Sun's true place, degrees from the vertical, and a height from where the whole disc is in view.
    for (const [degrees, low] of [
      [91, 5],
      [92, 8],
      [94, 20],
      [96, 40],
    ] as const) {
      const angle = degrees * DEG,
        step = 0.02;
      let carried = 0;
      for (let z = low + step / 2; z < topKm; z += step)
        carried += (lit(table, z, angle, 6) / n(z)) * Math.sin(angle) * Math.min(step, topKm - z + step / 2);
      // The rays between two are as many as the difference of n r sin θ, which is their distance above the air.
      const seen = refractionTable(CLEAR_SKY, radius, low, profile).apparentOf(Math.PI / 2 - angle);
      const share = carried / ((radius + topKm) * Math.sin(angle) - n(low) * (radius + low) * Math.cos(seen));
      console.log(`the Sun ${degrees}° from the vertical: ${share.toFixed(4)} of the light`);
      expect(Math.abs(share - 1)).toBeLessThan(tolerance('sunlight.air', 'kept'));
    }
  });
});
