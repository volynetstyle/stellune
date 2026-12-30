// The object card: what Stellune knows of the moment (src/app/objects/observed.ts, src/physics/airpath.ts) and what the
// encyclopedia says of the object (src/app/objects/encyclopedia.ts, tools/build-encyclopedia.mts).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { eyeRays } from '../checks/direct-beam.ts';
import { physicalFacts, pictureUrl, type Encyclopedia } from '../src/app/objects/encyclopedia.ts';
import { airFact, formatAngle, formatDistance, formatLightTime } from '../src/app/objects/observed.ts';
import { surfaceOf } from '../src/app/objects/mapped.ts';
import { MOON_RADIUS_KM, PLANETS } from '../src/astro/bodies.ts';
import { DEG } from '../src/astro/vec.ts';
import { airTransmission, BLUE_BAND, RED_BAND } from '../src/physics/airpath.ts';
import { bandCoefficients, CLEAR_SKY } from '../src/physics/atmosphere.ts';
import { placeColumn } from '../src/physics/place.ts';
import { rayMap, refractionTable } from '../src/physics/refraction.ts';
import type { Place } from '../src/render/state.ts';
import { projectPath } from './helpers.ts';

const quito: Place = {
  site: { latitude: -0.1807, longitude: -78.4678, height: 2850 },
  eyeHeight: 1.7,
  atmosphere: CLEAR_SKY,
};
const { earthRadiusKm, observerKm } = placeColumn(quito.site, quito.eyeHeight),
  rays = rayMap(refractionTable(CLEAR_SKY, earthRadiusKm, observerKm)),
  coefficients = bandCoefficients(CLEAR_SKY);
const through = (degrees: number) => (band: number) =>
  airTransmission(rays, coefficients, Math.sin(degrees * DEG), band);

describe('the air on the way', () => {
  it('agrees with the independent beam of the radiometry checks', () => {
    for (const elevation of [1.1, 10, 45, 90]) {
      const { depth } = eyeRays(quito, Math.sin(elevation * DEG));
      for (const band of [RED_BAND, BLUE_BAND])
        expect(Math.abs(through(elevation)(band) / Math.exp(-depth[band]!) - 1), `${elevation}°`).toBeLessThan(0.01);
    }
  });

  it('is continuous through the horizontal and dims on downward', () => {
    for (const band of [RED_BAND, BLUE_BAND]) expect(through(-1e-4)(band) / through(1e-4)(band)).toBeCloseTo(1, 2);
    expect(through(-1)(RED_BAND)).toBeLessThan(through(0)(RED_BAND));
  });

  it('explains a red Moon at the horizon and a white one overhead', () => {
    const ratio = (degrees: number) => through(degrees)(RED_BAND) / through(degrees)(BLUE_BAND);
    expect(ratio(1.1)).toBeGreaterThan(5);
    expect(ratio(90)).toBeLessThan(1.3);
    expect(airFact(through(1.1))[1]).toMatch(/^[\d.]+ % red · (< )?[\d.]+ % blue$/);
  });
});

it('formats distances, light times and angles', () => {
  expect(formatDistance(384400)).toBe('384,400 km');
  expect(formatDistance(149597870.7 * 5)).toBe('5.000 AU · 748.0 million km');
  // One after another: the last text stands only for its own digits.
  expect([384400.4, 384400.6, 384400.4].map(formatDistance)).toEqual(['384,400 km', '384,401 km', '384,400 km']);
  expect([1.282, 499.2, 3600 * 4 + 120].map(formatLightTime)).toEqual(['1.28 s', '8 min 19 s', '4 h 2 min']);
  expect([0.52 * DEG, (45 / 3600) * DEG].map(formatAngle)).toEqual(['31.2′', '45.0″']);
});

describe('encyclopedia', () => {
  const { objects } = JSON.parse(readFileSync(projectPath('public/data/encyclopedia.json'), 'utf8')) as Encyclopedia;

  it('has every body, with the radii Stellune draws', () => {
    expect(objects.moon).toMatchObject({ qid: 'Q405', wikipedia: 'Moon' });
    expect(objects.moon!.physical!.radius).toBe(MOON_RADIUS_KM);
    for (const {
      name,
      radius: [equatorial, polar],
    } of PLANETS) {
      const { radius } = objects[name]!.physical!;
      expect(radius).toBeLessThan(equatorial + 1);
      expect(radius).toBeGreaterThan(polar - 1);
    }
    expect(physicalFacts(objects.moon!)).toContainEqual(['Gravity', '1.62 m/s²']);
    expect(physicalFacts(objects.moon!)).toContainEqual(['Mass', '7.346 × 10²² kg']);
  });

  it('finds the well-known objects under the names the catalogue gives them', () => {
    expect(objects.vega?.qid).toBe('Q3427');
    expect(objects.andromedagalaxy?.qid).toBe('Q2469');
  });

  it('shows no picture without its author and a free licence', () => {
    for (const { picture } of Object.values(objects))
      if (picture) {
        expect(picture.author).toBeTruthy();
        expect(picture.licence).toMatch(/^(public domain|CC0|CC BY(-SA)? \d)/i);
      }
    expect(pictureUrl('A & B.jpg', 500)).toBe(
      'https://commons.wikimedia.org/wiki/Special:FilePath/A_%26_B.jpg?width=500',
    );
  });
});

it('says of which day the clouds of a planet are, and nothing of what has no map', () => {
  expect(surfaceOf('Jupiter')).toMatch(/^Clouds as of 11 December 2025: NASA, ESA/);
  expect(surfaceOf('Mars')).toMatch(/^Surface: NASA/);
  for (const other of ['Venus', 'Sirius', 'Moon']) expect(surfaceOf(other)).toBeUndefined();
});
