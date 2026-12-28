// What could be taken for a bright planet or for the red one (src/app/objects/rivals.ts).
import { beforeAll, describe, expect, it } from 'vitest';
import { AROUND, brightStars, isRed, standsOut } from '../src/app/objects/rivals.ts';
import { StarSurvey, type SurveyManifest } from '../src/astro/survey.ts';
import { angle, DEG, type Vec3 } from '../src/astro/vec.ts';
import { publicFile, readAsset } from './helpers.ts';

const j2000 = (ra: number, dec: number): Vec3 => [
  Math.cos(dec * DEG) * Math.cos(ra * DEG),
  Math.cos(dec * DEG) * Math.sin(ra * DEG),
  Math.sin(dec * DEG),
];
const survey = new StarSurvey(
  JSON.parse(new TextDecoder().decode(publicFile('data/sky/stars.json'))) as SurveyManifest,
  readAsset,
);

describe('what else is bright around a planet', () => {
  beforeAll(async () => {
    await Promise.all(survey.levels[0]!.tiles.map((tile) => survey.fetch(tile)));
  });
  const around = (to: Vec3, faintest: number, radius = AROUND) => {
    const found: { v: number; kelvin: number; u: Vec3 }[] = [];
    expect(brightStars(survey, to, radius, faintest, (v, kelvin, u) => found.push({ v, kelvin, u: [...u] }))).toBe(
      true,
    );
    return found;
  };

  it('finds every bright star there, as a look through all of them does', () => {
    for (const [ra, dec] of [
      [110, 22],
      [0, 0],
      [250, -25],
      [10, 89],
      [10, -89],
    ] as const) {
      const to = j2000(ra, dec);
      let all = 0;
      for (const tile of survey.levels[0]!.tiles) {
        const r = survey.records[tile]!;
        for (let o = 0; o < r.length; o += 9)
          if (r[o + 7]! < 2 && angle([r[o]!, r[o + 1]!, r[o + 2]!], to) <= AROUND) all++;
      }
      expect(around(to, 2)).toHaveLength(all);
    }
  });

  it('knows the red stars by their temperature', () => {
    const at = (ra: number, dec: number) => around(j2000(ra, dec), 2.5, 1 * DEG).sort((a, b) => a.v - b.v)[0]!;
    // Antares, Betelgeuse, Aldebaran, Arcturus, Gacrux; then Sirius, Vega, Rigel, Capella, Pollux.
    for (const [ra, dec] of [
      [247.35, -26.43],
      [88.79, 7.41],
      [68.98, 16.51],
      [213.92, 19.18],
      [187.79, -57.11],
    ] as const)
      expect(isRed(at(ra, dec).kelvin), `${ra}`).toBe(true);
    for (const [ra, dec] of [
      [101.29, -16.72],
      [279.23, 38.78],
      [78.63, -8.2],
      [79.17, 46],
      [116.33, 28.03],
    ] as const)
      expect(isRed(at(ra, dec).kelvin), `${ra}`).toBe(false);
  });

  it('gives the name only to what is well over all the others', () => {
    const rival = (lux: number, red = false) => ({ lux, red });
    expect(standsOut(1, 'light', [])).toBe(true);
    expect(standsOut(1, 'light', [rival(0.3), rival(0.1, true)])).toBe(true);
    expect(standsOut(1, 'light', [rival(0.4)])).toBe(false);
    expect(standsOut(1, 'colour', [rival(5)])).toBe(true);
    expect(standsOut(1, 'colour', [rival(0.2, true)])).toBe(false);
    // In doubt, no.
    expect(standsOut(1, 'light', undefined)).toBe(false);
  });

  it('says so while a tile there is not here, and fetches it', async () => {
    const empty = new StarSurvey(
      JSON.parse(new TextDecoder().decode(publicFile('data/sky/stars.json'))) as SurveyManifest,
      readAsset,
    );
    const known = () => brightStars(empty, j2000(0, 0), AROUND, 2, () => {});
    expect(known()).toBe(false);
    await expect.poll(known).toBe(true);
    // And no more than lies there.
    expect(empty.levels[0]!.tiles.some((tile) => !empty.records[tile])).toBe(true);
  });
});
