// The borders of the constellations (public/data/sky/atlas.bin): a letter of Bayer's names the constellation that its star
// is in, and the borders that are drawn are those that part the constellations.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { constellationAt } from '../src/astro/atlas.ts';
import { catalogFrom, designations, loadAtlas, region, resolve, type CatalogMeta } from '../src/astro/catalog.ts';
import { GENITIVE } from '../src/astro/designations.ts';
import { readPacked } from '../src/astro/packed.ts';
import type { StarIdsFile } from '../src/astro/stars.ts';
import { RECORD, StarSurvey, type SurveyManifest } from '../src/astro/survey.ts';
import { add, angle, cross, DEG, scale, unit, type Vec3 } from '../src/astro/vec.ts';
import { readSurvey } from '../tools/survey.mts';
import { projectPath, readAsset } from './helpers.ts';

const json = <T>(path: string) => JSON.parse(readFileSync(projectPath(path), 'utf8')) as T;
const packed = gunzipSync(readFileSync(projectPath('public/data/sky/catalog.bin')));
const c = catalogFrom(
  new StarSurvey(
    ['hyg', 'gaia'].map((name) => json<SurveyManifest>(`public/data/sky/${name}.json`)),
    readAsset,
    Infinity,
  ),
  readAsset,
  readPacked<CatalogMeta>(packed.buffer.slice(packed.byteOffset, packed.byteOffset + packed.byteLength) as ArrayBuffer),
);
beforeAll(() => loadAtlas(c));

/** The IAU's abbreviation of the constellation a direction is in. */
const at = (u: Vec3) => {
  const id = constellationAt(c.atlas!, u);
  return id === undefined ? undefined : designations(c, id).find((d) => d in GENITIVE);
};

/** The one star outside the constellation of its letter: its own motion took ρ Aquilae over the border in 1992. HYG gives every
 *  other letter with the constellation that its star is in by the borders of 1930. */
const MOVED = ['Rho Aql in Del'];

describe('the borders of the constellations', () => {
  it('has every star with a letter in the constellation of the letter', () => {
    const records = readSurvey(projectPath('public/data/sky/')).all(),
      lettered = json<StarIdsFile>('tools/data/sky/star-ids.json').stars.filter(([, , letter]) => letter);
    expect(lettered.length).toBeGreaterThan(1400);
    const strays = lettered.flatMap(([id, , letter, , con]) => {
      const found = at([records[id * RECORD]!, records[id * RECORD + 1]!, records[id * RECORD + 2]!]);
      return found === con ? [] : [`${letter} ${con} in ${found}`];
    });
    expect(strays.sort()).toEqual(MOVED);
  });

  it('says on the card that Peacock is in Pavo', async () => {
    expect(region(c, (await resolve(c, 'Peacock'))!)).toBe('Pavo');
  });

  it('knows the tail of Hydra, far from its label, and the parallel of 88° between Cepheus and Ursa Minor', async () => {
    const place = (ra: number, dec: number): Vec3 => [
      Math.cos(dec * DEG) * Math.cos(ra * DEG),
      Math.cos(dec * DEG) * Math.sin(ra * DEG),
      Math.sin(dec * DEG),
    ];
    expect(at(place(224, -26))).toBe('Hya');
    // A great circle between the corners passes a degree nearer to the pole.
    expect(at(place(45, 88.05))).toBe('Cep');
    expect(at(place(45, 88.6))).toBe('UMi');
    expect(region(c, (await resolve(c, 'Polaris'))!)).toBe('Ursa Minor');
  });

  it('draws the borders where one constellation ends and another begins', () => {
    const { vertex, a, b } = c.atlas!.bounds;
    const place = (i: number): Vec3 => [vertex[3 * i]!, vertex[3 * i + 1]!, vertex[3 * i + 2]!];
    const same: string[] = [];
    let drawn = 0;
    a.forEach((from, i) => {
      const [p, q] = [place(from), place(b[i]!)],
        middle = unit(add(p, q)),
        across = unit(cross(p, q)),
        length = angle(p, q);
      drawn += length;
      // Ten seconds of arc to either side, or less at a side that is shorter.
      const step = Math.min(10 * (DEG / 3600), length / 4),
        [left, right] = [step, -step].map((d) => at(unit(add(middle, scale(across, d)))));
      if (!left || !right || left === right) same.push(`${left} ${right} at ${middle.join()}`);
    });
    expect(same).toEqual([]);
    // All of them are drawn, each once: every border is a side of two constellations.
    const { ringStart, ringPoints: r } = c.atlas!;
    let around = 0;
    const corner = (k: number): Vec3 => {
      const [ra, dec] = [r[2 * k]! * DEG, r[2 * k + 1]! * DEG];
      return [Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)];
    };
    for (let ring = 0; ring + 1 < ringStart.length; ring++)
      for (let k = ringStart[ring]! + 1; k < ringStart[ring + 1]!; k++) around += angle(corner(k - 1), corner(k));
    expect(around / 2 / drawn).toBeCloseTo(1, 4);
  });
});
