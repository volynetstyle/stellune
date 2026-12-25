import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { tolerance } from '../spec/semantics.ts';
import { localEarthRadius } from '../src/astro/earth.ts';
import { airTransmission, atElevation } from '../src/physics/airpath.ts';
import { atmosphereProfile, bandCoefficients, CLEAR_SKY } from '../src/physics/atmosphere.ts';
import { dispersionRatio, rayMap, refractionTable } from '../src/physics/refraction.ts';
import { sunlightTable } from '../src/physics/sunlight.ts';
import { projectPath, sunlightAt } from './helpers.ts';

const DEG = Math.PI / 180;
const radius = localEarthRadius(45),
  profile = atmosphereProfile(CLEAR_SKY),
  coefficients = bandCoefficients(CLEAR_SKY);
const fixture = JSON.parse(readFileSync(projectPath('tests/fixtures/sunlight.json'), 'utf8')) as {
  heightsKm: number[];
  anglesDeg: number[];
  bands: number[];
  light: number[][][];
  eyes: { heightKm: number; elevationsDeg: number[]; depth: number[][]; spread: number[][] }[];
};
describe('light that comes to the eye', () => {
  it('goes along the ray that is seen, and spreads as its neighbours do', () => {
    const worst = { along: 0, spread: 0 },
      where = { along: '', spread: '' };
    for (const { heightKm, elevationsDeg, depth, spread } of fixture.eyes) {
      const start = performance.now();
      const table = refractionTable(CLEAR_SKY, radius, heightKm, profile),
        traced = performance.now(),
        rays = rayMap(table);
      console.log(
        `the rays of an eye at ${heightKm} km: ${(traced - start).toFixed(0)} ms and ${(performance.now() - traced).toFixed(1)} ms for their map`,
      );
      elevationsDeg.forEach((e, i) => {
        const sine = Math.sin(e * DEG),
          line: string[] = [];
        fixture.bands.forEach((band, k) => {
          const left = Math.exp(-depth[i]![k]!),
            off = airTransmission(rays, coefficients, sine, band) / left - 1,
            wide = 1 / (1 + dispersionRatio(band) * atElevation(rays, sine, 3)) / spread[i]![k]! - 1;
          line.push(`${(100 * off).toFixed(3)} of ${left.toExponential(1)}`);
          if (left > 1e-4 && Math.abs(off) > worst.along)
            [worst.along, where.along] = [Math.abs(off), `${heightKm} km, ${e}°, band ${band}`];
          if (Math.abs(wide) > worst.spread)
            [worst.spread, where.spread] = [Math.abs(wide), `${heightKm} km, ${e}°, band ${band}`];
        });
        console.log(`${heightKm} km, ${e}°: off by % ${line.join(', ')}; spread ${spread[i]![2]!.toFixed(4)}`);
      });
    }
    console.log(
      `worst: along the ray ${(100 * worst.along).toFixed(3)} % (${where.along}), spreading ${(100 * worst.spread).toFixed(3)} % (${where.spread})`,
    );
    expect(worst.along).toBeLessThan(tolerance('light.direct'));
    expect(worst.spread).toBeLessThan(tolerance('light.direct', 'spread'));
  });

  it('is of the whole disc what the table of sunlight gives at the eye', () => {
    let worst = 0,
      where = '';
    fixture.heightsKm.forEach((z, i) => {
      if (z > 5) return;
      const table = sunlightTable(profile, coefficients, radius, z);
      let own = 0;
      fixture.anglesDeg.forEach((angle, j) =>
        fixture.bands.forEach((band, k) => {
          const left = fixture.light[i]![j]![k]!;
          if (left <= 1e-3) return;
          const off = Math.abs(sunlightAt(table, radius, profile.topKm, z, angle * DEG, band, true) / left - 1);
          own = Math.max(own, off);
          if (off > worst)
            [worst, where] = [off, `${z} km, ${angle}° from the vertical, band ${band}, ${left} is left`];
        }),
      );
      console.log(`the disc from ${z} km: within ${(100 * own).toFixed(2)} %`);
    });
    console.log(`the whole disc: worst ${(100 * worst).toFixed(2)} % (${where})`);
    expect(worst).toBeLessThan(tolerance('light.direct', 'disc'));
  });

  it('meets as much air as Kasten & Young (1989) give', () => {
    const rays = rayMap(refractionTable(CLEAR_SKY, radius, 0, profile)),
      vertical = atElevation(rays, 1, 0);
    let worst = 0,
      where = 0;
    for (let e = 0; e <= 90; e += 0.25) {
      const theirs = 1 / (Math.sin(e * DEG) + 0.50572 * (e + 6.07995) ** -1.6364),
        off = Math.abs(atElevation(rays, Math.sin(e * DEG), 0) / vertical / theirs - 1);
      if (off > worst) [worst, where] = [off, e];
    }
    const horizon = atElevation(rays, 0, 0) / vertical;
    console.log(`air mass: ${horizon.toFixed(3)} at the horizon, worst ${(100 * worst).toFixed(2)} % at ${where}°`);
    expect(worst).toBeLessThan(tolerance('light.direct', 'airmass'));
    // A mass of air as high as the atmosphere is thick, of the density at the ground: 8.4 to 8.5 km.
    expect(vertical).toBeGreaterThan(8.4);
    expect(vertical).toBeLessThan(8.5);
  });
});
