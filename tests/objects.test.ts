// One object per physical object: designations reduce to one key, catalogues cross-identify exactly, the survey holds
// every star once, and every route to an object (search, any designation, a tap on a drawn point, a relation, a Gaia
// source_id) ends in the catalogue's one id for it.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { verified } from '../src/asset.ts';
import { describe as facts } from '../src/app/objects/describe.ts';
import { PLANETS } from '../src/astro/bodies.ts';
import {
  BODIES,
  bodyId,
  catalogFrom,
  designations,
  direction,
  isStar,
  layerOf,
  loadAtlas,
  loadNumbers,
  lookup,
  magnitude,
  objectName,
  planets,
  position,
  provenance,
  record,
  region,
  relations,
  resolve,
  search,
  shape,
  type Catalog,
  type CatalogMeta,
  enrich,
  NONE,
  STAR_FLAG,
} from '../src/astro/catalog.ts';
import { bayer, canonical, gaiaSourceId, numbered } from '../src/astro/designations.ts';
import { gaiaPixel, pixelCentre, pixelOf, pixels, pixelsNear } from '../src/astro/healpix.ts';
import { PackWriter, readPacked } from '../src/astro/packed.ts';
import { observeSky, starDirection } from '../src/astro/sky.ts';
import { recordAt, StarIdentities, type StarIdsFile } from '../src/astro/stars.ts';
import {
  FLAG,
  flagsAt,
  RECORD,
  sourceIdAt,
  sourcesPath,
  tilePath,
  StarSurvey,
  type SurveyManifest,
} from '../src/astro/survey.ts';
import { instant } from '../src/astro/time.ts';
import { DEG, type Vec3 } from '../src/astro/vec.ts';
import { loadEphemeris, projectPath, publicFile, readAsset } from './helpers.ts';

const bytes = (path: string) => {
  const b = readFileSync(projectPath('public/data/sky/' + path));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};
const json = <T>(path: string) => JSON.parse(readFileSync(projectPath('public/data/sky/' + path), 'utf8')) as T;
/** The catalogues in their source form (tools/data/sky), as tools/build-catalog.mts reads them. */
const source = <T>(path: string) => JSON.parse(readFileSync(projectPath('tools/data/sky/' + path), 'utf8')) as T;
/** [host, star id, RA°, Dec°, V, pc, [[planet, period d]]] (tools/build-atlas.mts). */
type Exoplanets = [
  string,
  number | null,
  number | null,
  number | null,
  number | null,
  number | null,
  [string, number | null][],
];
const manifests = [json<SurveyManifest>('hyg.json'), json<SurveyManifest>('gaia.json')];
const SKY = 'data/sky/';
const survey = (budget = Infinity) => new StarSurvey(manifests, readAsset, budget);
const packed = (() => {
  const b = gunzipSync(readFileSync(projectPath('public/data/sky/catalog.bin')));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
})();
const catalog = (s = survey()) => catalogFrom(s, readAsset, readPacked<CatalogMeta>(packed));
const angle = (a: ArrayLike<number>, b: ArrayLike<number>) =>
  Math.atan2(
    Math.hypot(a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!),
    a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!,
  );
const ARCSEC = DEG / 3600;

it('publishes every bright proper-name star label before any tile is resident', async () => {
  const c = catalog();
  expect(c.survey.revision).toBe(0);
  expect(c.labelStarIds?.length).toBeGreaterThan(0);
  await Promise.all(c.survey.levels[0]!.tiles.map((tile) => c.survey.fetch(tile)));
  const expected = c.starId.filter(
    (id, row) => !!(c.starFlags[row]! & STAR_FLAG.proper) && (magnitude(c, id) ?? Infinity) < 2,
  );
  expect(c.labelStarIds).toEqual(Array.from(expected));
});

describe('designations', () => {
  it.each([
    ['α¹ Centauri', 'Alpha-1 Cen', 'alp1cen', 'Alp-1 Cen', 'alpha1 centauri'],
    ['Gliese 559 A', 'GJ 559A', 'Gl 559 A'],
    ['Messier 31', 'M31', 'M 31'],
    ['Caldwell 9', 'C 9'],
    ['υ Andromedae', 'ups And', 'Upsilon And'],
    ['51 Pegasi', '51 Peg'],
    ['β Coronae Austrini', 'β Coronae Australis', 'bet CrA'],
    ['κ Leonis Minoris', 'kap LMi'],
  ])('%s and its spellings share one key', (...spellings) => {
    expect(new Set(spellings.map(canonical)).size).toBe(1);
  });

  it('keeps what tells designations apart', () => {
    expect(canonical('GJ 4.1')).not.toBe(canonical('GJ 41'));
    expect(canonical('NGC 224')).not.toBe(canonical('IC 224'));
    expect(canonical('16 Cyg B')).not.toBe(canonical('16 Cyg'));
  });

  it('formats Bayer letters and parses catalogue numbers and Gaia ids', () => {
    expect(bayer('Alp-1', 'Cen')).toBe('α¹ Cen');
    expect(bayer('Ome', 'Cen')).toBe('ω Cen');
    expect(numbered(canonical('HD 209458'))).toEqual(['HD', 209458]);
    expect(numbered(canonical('HIP 70890'))).toEqual(['HIP', 70890]);
    expect(gaiaSourceId(canonical('Gaia DR4 5853498713190525696'))).toBe(5853498713190525696n);
    expect(gaiaSourceId(canonical('5853498713190525696'))).toBe(5853498713190525696n);
    expect(gaiaSourceId(canonical('HD 123456'))).toBeUndefined();
    expect(gaiaSourceId(canonical('123456'))).toBeUndefined();
  });
});

describe('HEALPix', () => {
  it('places the base pixels at their published centres', () => {
    const at = (p: number) => pixelCentre(0, p);
    for (let f = 0; f < 4; f++) {
      expect(at(f)[2]).toBeCloseTo(2 / 3, 12);
      expect(Math.atan2(at(f)[1], at(f)[0])).toBeCloseTo(
        Math.PI / 4 + (f * Math.PI) / 2 - (f > 1 ? 2 * Math.PI : 0),
        12,
      );
    }
    expect(at(4)[2]).toBeCloseTo(0, 12);
    expect(Math.atan2(at(4)[1], at(4)[0])).toBeCloseTo(0, 12);
    expect(at(8)[2]).toBeCloseTo(-2 / 3, 12);
  });

  it('finds the pixel of every pixel centre, at every order the sky data uses', () => {
    for (const order of [0, 1, 2, 3, 4, 9, 12])
      for (let k = 0; k < 2000; k++) {
        const p = Math.floor((k * 0.6180339887 * pixels(order)) % pixels(order));
        expect(pixelOf(order, pixelCentre(order, p))).toBe(p);
      }
    // The polar caps hold the first and last thirds of the pixels.
    expect(pixelOf(3, [0, 0, 1])).toBeLessThan(pixels(3) / 3);
    expect(pixelOf(3, [0, 0, -1])).toBeGreaterThanOrEqual((2 * pixels(3)) / 3);
  });

  it('lists every pixel a cap touches', () => {
    for (const [order, radius] of [
      [3, 0.2],
      [9, 0.0006],
      [4, 0.002],
    ] as const)
      for (let k = 0; k < 200; k++) {
        const z = 2 * ((k * 0.754877666) % 1) - 1,
          phi = 2 * Math.PI * ((k * 0.569840291) % 1);
        const u: Vec3 = [Math.sqrt(1 - z * z) * Math.cos(phi), Math.sqrt(1 - z * z) * Math.sin(phi), z];
        const east: Vec3 = [-Math.sin(phi), Math.cos(phi), 0];
        const north: Vec3 = [-z * Math.cos(phi), -z * Math.sin(phi), Math.sqrt(1 - z * z)];
        const near = new Set(pixelsNear(order, u, radius));
        for (let j = 0; j < 50; j++) {
          const a = radius * Math.sqrt((j * 0.31830988) % 1),
            t = 2 * Math.PI * ((j * 0.7236068) % 1);
          const p = [0, 1, 2].map(
            (i) => Math.cos(a) * u[i]! + Math.sin(a) * (Math.cos(t) * north[i]! + Math.sin(t) * east[i]!),
          ) as Vec3;
          expect(near.has(pixelOf(order, p))).toBe(true);
        }
      }
  });
});

describe('star survey', () => {
  const s = survey();
  beforeAll(async () => {
    await Promise.all(s.tiles.flatMap((t) => [s.fetch(t), s.identify(t)]));
  });

  it('numbers the stars densely, level by level, each in its pixel and its magnitude band, brightest first', () => {
    let next = 0;
    for (const tile of s.tiles) {
      expect(s.first[tile]!).toBe(next);
      next += s.size[tile]!;
      const r = s.records[tile]!,
        level = s.levels[s.level[tile]!]!,
        ofGaia = s.first[tile]! >= s.gaia;
      for (let row = 0; row < s.size[tile]!; row++) {
        const u = r.subarray(row * RECORD, row * RECORD + 3),
          v = r[row * RECORD + 7]!,
          star = s.first[tile]! + row;
        if (pixelOf(s.order[tile]!, [u[0]!, u[1]!, u[2]!]) !== s.pixel[tile]!)
          throw Error(`Star ${star} outside its pixel`);
        if (!(v >= level.minV && v < level.maxV)) throw Error(`Star ${star} outside its band`);
        if (row && v < r[(row - 1) * RECORD + 7]!) throw Error(`Star ${star} out of order`);
        // The bound the renderer culls tiles with.
        if (angle(s.centre[tile]!, u) > s.radius[tile]!) throw Error(`Star ${star} beyond its tile's bound`);
        // The licences of the catalogues differ: no file has values of both.
        const own = flagsAt(s.sources[tile]!, row) & ~FLAG.hyg;
        if (!!own !== ofGaia || !(own & FLAG.gaiaAstrometry) === ofGaia) throw Error(`Star ${star} of both catalogues`);
      }
    }
    expect(next).toBe(s.count);
    expect(s.locate(0)).toBe(s.tiles[0]);
    expect(s.locate(s.count - 1)).toBe(s.tiles[s.tiles.length - 1]);
    expect(s.locate(s.count)).toBeUndefined();
  });

  it('holds each Gaia source once, near the level-12 pixel its source_id names', () => {
    const seen = new Set<bigint>();
    let worst = 0;
    for (const tile of s.tiles)
      for (let row = 0; row < s.size[tile]!; row++) {
        const id = sourceIdAt(s.sources[tile]!, row);
        if (!id) continue;
        if (seen.has(id)) throw Error('Gaia DR4 ' + id + ' twice');
        seen.add(id);
        if (!(flagsAt(s.sources[tile]!, row) & FLAG.gaiaAstrometry) || row % 13) continue;
        // The pixel is assigned from an early-mission position: allow five years of motion.
        const record = s.records[tile]!.subarray(row * RECORD, (row + 1) * RECORD);
        const moved = 5 * Math.hypot(record[3]!, record[4]!, record[5]!);
        worst = Math.max(worst, (angle(pixelCentre(12, gaiaPixel(id)), recordAt(record, 2016)) - moved) / ARCSEC);
      }
    expect(seen.size).toBe(1948866);
    // Half the pixel diagonal at level 12: 0.86′ / √2 · √2.
    expect(worst).toBeLessThan(52);
  });

  it('releases the oldest unpinned tiles beyond its budget', async () => {
    const { size, levels } = survey(),
      [ta, tb, tc, td] = levels[4]!.parts[1]!.tiles;
    const small = survey(size[tb!]! + size[tc!]!);
    small.pins[ta!]!++;
    await small.fetch(ta!);
    await small.fetch(tb!);
    await small.fetch(tc!);
    expect([!!small.records[ta!], !!small.records[tb!], !!small.records[tc!]]).toEqual([true, true, true]);
    await small.fetch(td!);
    // The pinned tile stays; the least recently used other one goes first.
    expect([!!small.records[ta!], !!small.records[tb!]]).toEqual([true, false]);
  });

  it("fetches a tile's sources apart from its records, and identifies a drawn star once they arrive", async () => {
    const fetched: string[] = [];
    const lazy = new StarSurvey(manifests, async (asset) => (fetched.push(asset.id), publicFile(asset.id)), Infinity);
    const c = catalog(lazy);
    const tile = lazy.levels[4]!.tiles[100]!;
    await lazy.fetch(tile);
    expect(fetched).toEqual([SKY + tilePath('gaia', 4, lazy.pixel[tile]!)]);
    // A tap on a drawn point: the star is there at once, its Gaia identity once the sources arrive.
    const star = lazy.first[tile]! + 3;
    expect(record(c, star)).toBeDefined();
    expect(provenance(c, star)).toBeUndefined();
    await enrich(c, star);
    expect(fetched).toContain(SKY + sourcesPath('gaia', 4, lazy.pixel[tile]!));
    const id = sourceIdAt(lazy.sources[tile]!, 3);
    expect(objectName(c, star)).toBe('Gaia DR4 ' + id);
    expect(designations(c, star)).toContain('Gaia DR4 ' + id);
    expect(provenance(c, star)).toBe('Gaia DR4, V from G and BP−RP');
  });

  it('refuses a tile of the right length with the wrong stars, and keeps it to that tile', async () => {
    for (const { levels } of manifests)
      expect(levels.every((l) => l.tiles.every((t) => t[4].length === 16 && t[5].length === 16))).toBe(true);
    // One bit of one star. `broken`: whichever way the file is asked for, or only until a fresh copy is.
    let broken: 'always' | 'kept' | undefined;
    const asked: [path: string, fresh: boolean][] = [];
    const spoilt = new StarSurvey(
      manifests,
      verified(async (path, _signal, _priority, fresh = false) => {
        asked.push([path, fresh]);
        const b = publicFile(path);
        if (
          path.includes(`gaia/L4/${manifests[1]!.levels[4]!.tiles[0]![0]}.bin`) &&
          (broken === 'always' || (broken && !fresh))
        )
          new Uint8Array(b)[40]! ^= 1;
        return b;
      }),
      Infinity,
    );
    const [ta, tb] = spoilt.levels[4]!.parts[1]!.tiles;
    const stars = SKY + tilePath('gaia', 4, spoilt.pixel[ta!]!),
      sources = SKY + sourcesPath('gaia', 4, spoilt.pixel[ta!]!);

    broken = 'always';
    await expect(spoilt.fetch(ta!)).rejects.toThrow('failed its checksum');
    await expect(spoilt.identify(ta!)).rejects.toThrow('failed its checksum');
    expect([spoilt.records[ta!], spoilt.sources[ta!], spoilt.revision, spoilt.identifications]).toEqual([
      undefined,
      undefined,
      0,
      0,
    ]);
    expect(asked).toEqual([
      [stars, false],
      [stars, true],
      [sources, false],
      [sources, true],
    ]);
    await spoilt.fetch(tb!);
    expect([!!spoilt.records[tb!], spoilt.revision]).toEqual([true, 1]);

    // A copy kept on the device is at fault: the fresh one is taken.
    broken = 'kept';
    await spoilt.fetch(ta!);
    await spoilt.identify(ta!);
    expect(new Uint8Array(spoilt.records[ta!]!.buffer)).toEqual(new Uint8Array(publicFile(stars)));
  });

  it('cancels a tile fetch only when every waiter has left', async () => {
    const aborted: string[] = [];
    const slow = new StarSurvey(
      manifests,
      ({ id }, signal) =>
        new Promise((resolve) => {
          signal?.addEventListener('abort', () => aborted.push(id));
          setTimeout(() => resolve(publicFile(id)), 20);
        }),
      Infinity,
    );
    const [ta, tb] = slow.levels[4]!.parts[1]!.tiles;
    const a = new AbortController();
    const left = slow.fetch(ta!, a.signal);
    a.abort();
    await expect(left).rejects.toBeDefined();
    expect(aborted).toEqual([SKY + tilePath('gaia', 4, slow.pixel[ta!]!)]);
    // A caller without a signal keeps the shared fetch alive for the others.
    const b = new AbortController();
    const kept = slow.fetch(tb!);
    const gone = slow.fetch(tb!, b.signal);
    b.abort();
    await expect(gone).rejects.toBeDefined();
    expect(!!slow.records[await kept]).toBe(true);
    expect(aborted).toEqual([SKY + tilePath('gaia', 4, slow.pixel[ta!]!)]);
  });

  it('matches exoplanet hosts to the stars they are, by name and position', () => {
    const rows = source<Exoplanets[]>('exoplanets.json');
    const ids = new StarIdentities(source<StarIdsFile>('star-ids.json'));
    ids.setNumbers(bytes('star-numbers.bin'));
    const host = (name: string) => rows.find((r) => r[0] === name)!;
    expect(ids.designations(host('51 Peg')[1]!)).toContain('HD 217014');
    expect(ids.designations(host('HD 209458')[1]!)).toContain('HD 209458');
    expect(ids.designations(host('eps Eri')[1]!)).toContain('ε Eri');
    expect(ids.designations(host('Proxima Cen')[1]!)).toContain('Proxima Centauri');
    // A fast star whose record is years of motion from the archive's position.
    expect(host('Kapteyn')[1]).not.toBeNull();
    // A host that is a star takes its position from the star; the rest keep the archive's.
    for (const [, star, ra, dec, v] of rows) {
      if (star !== null) expect([ra, dec, v]).toEqual([null, null, null]);
      else expect(ra !== null && dec !== null).toBe(true);
    }
  });
});

describe('catalogue', () => {
  let c: Catalog;
  beforeAll(async () => {
    c = catalog();
    await Promise.all([loadNumbers(c), loadAtlas(c)]);
  });
  const one = async (text: string) => (await resolve(c, text))!;

  it('numbers the bodies after the stars, in the order of BODIES', () => {
    expect(BODIES).toEqual(['sun', 'moon', ...PLANETS.map((p) => p.name)]);
    expect(c.stars).toBe(c.survey.count);
    expect(lookup(c, 'Jupiter')).toEqual([bodyId(c, 'jupiter')]);
    expect(lookup(c, 'Moon')).toEqual([bodyId(c, 'moon')]);
  });

  it('gives a star one id under every designation, its record included', async () => {
    const sirius = await one('Sirius');
    expect(isStar(c, sirius)).toBe(true);
    for (const d of ['α CMa', 'Alpha Canis Majoris', '9 CMa', 'GJ 244A', 'HR 2491', 'HD 48915', 'HIP 32349'])
      expect(lookup(c, d), d).toEqual([sirius]);
    expect(designations(c, sirius).slice(0, 2)).toEqual(['Sirius', 'α CMa']);
    expect(relations(c, sirius).map((x) => x.name)).toContain('GJ 244B');
    expect(provenance(c, sirius)).toBe('HYG v3.8');
  });

  it('finds a star by its Gaia DR4 id in the survey tiles around its HEALPix pixel', async () => {
    const proxima = await one('Proxima Centauri');
    expect(await resolve(catalog(), 'Gaia DR4 5853498713190525696')).toBe(proxima);
    expect(await resolve(c, 'Gaia DR4 5853498713190525696')).toBe(proxima);
    expect(designations(c, proxima)).toContain('Gaia DR4 5853498713190525696');
    // The archive's "Proxima Cen" is the same designation as HYG's name, so it finds the star without a new identity.
    expect(lookup(c, 'Proxima Cen')).toEqual([proxima]);
    expect(planets(c, proxima).length).toBe(2);
  });

  it('titles a star without a traditional name by its planetary system', async () => {
    expect(objectName(c, await one('HD 209458'))).toBe('HD 209458');
    expect(objectName(c, await one('V376 Peg'))).toBe('HD 209458');
    expect(objectName(c, await one('Kepler-444'))).toBe('Kepler-444');
    expect(objectName(c, await one('Proxima Cen'))).toBe('Proxima Centauri');
  });

  it('makes an exoplanet host and its star one object, marked once', async () => {
    const peg = await one('51 Peg');
    for (const d of ['Helvetios', '51 Pegasi', 'HD 217014', 'HIP 113357']) expect(await resolve(c, d), d).toBe(peg);
    expect(isStar(c, peg)).toBe(true);
    expect(layerOf(c, peg)).toBe('hosts');
    expect(planets(c, peg).map(([p]) => p)).toContain('51 Peg b');
    expect([...c.atlas!.hosts.object].filter((o) => o === peg).length).toBe(1);
    expect(lookup(c, '51 Peg b')).toEqual([peg]);
  });

  it("marks every host once, a faint one at its star's record before its tile arrives", async () => {
    const hosts = c.atlas!.hosts.object;
    expect(new Set(hosts).size).toBe(hosts.length);
    const faint = manifests[1]!.levels[4]!.tiles[0]![1];
    const [name, star] = source<Exoplanets[]>('exoplanets.json').find((x) => x[1] !== null && x[1] >= faint)!;
    const fresh = catalog();
    expect(record(fresh, star!)).toBeUndefined();
    const k = hosts.indexOf(star!);
    expect(k).toBeGreaterThanOrEqual(0);
    expect(await resolve(fresh, name)).toBe(star);
    expect(layerOf(fresh, star!)).toBe('hosts');
    const r = record(fresh, star!)!;
    expect([...c.atlas!.hosts.direction.subarray(3 * k, 3 * k + 3)]).toEqual([r[0], r[1], r[2]]);
  });

  it('resolves a faint Gaia source to the id a tap on its drawn point gives', async () => {
    const tile = c.survey.levels[4]!.tiles[100]!;
    await Promise.all([c.survey.fetch(tile), c.survey.identify(tile)]);
    const id = sourceIdAt(c.survey.sources[tile]!, 3);
    const found = await one('Gaia DR4 ' + id);
    expect(found).toBe(c.survey.first[tile]! + 3);
    expect(objectName(c, found)).toBe('Gaia DR4 ' + id);
    expect(position(c, found)).toEqual([...c.survey.records[tile]!.subarray(3 * RECORD, 3 * RECORD + 3)]);
    expect(provenance(c, found)).toBe('Gaia DR4, V from G and BP−RP');
  });

  it('links the components of a multiple system both ways', async () => {
    const a = await one('α¹ Cen');
    const b = await one('α² Cen');
    expect(relations(c, a).find((x) => x.kind === 'component')?.target).toBe(b);
    expect(relations(c, b).find((x) => x.kind === 'component')?.target).toBe(a);
    const hits = search(c, 'Alpha Centauri', 6).slice(0, 2);
    expect(hits).toEqual([a, b]);
  });

  it('finds stars whose tiles are not loaded by their designations', async () => {
    const fresh = catalog();
    const [hit] = search(fresh, "Barnard's Star", 1);
    expect(objectName(fresh, hit!)).toBe("Barnard's Star");
    expect(lookup(fresh, "Barnard's Star")).toEqual([hit]);
    expect(record(fresh, hit!)).toBeUndefined();
    expect(await resolve(fresh, "Barnard's Star")).toBe(hit);
    expect(record(fresh, hit!)).toBeDefined();
  });

  it('cross-identifies deep-sky objects and resolves their relations', () => {
    const m31 = lookup(c, 'M 31')[0]!;
    expect(lookup(c, 'NGC 224')).toEqual([m31]);
    expect(lookup(c, 'Andromeda Galaxy')).toEqual([m31]);
    const m32 = relations(c, m31).find((x) => x.name === 'M 32')!.target;
    expect(m32).not.toBe(NONE);
    expect(designations(c, m32)).toContain('M 32');
    expect(shape(c, m31)?.pa).toBe(37.7);
    expect(region(c, m31)).toBe('Andromeda');
  });

  it('places a star where the GPU draws its record and describes it from every source', async () => {
    const ephemeris = loadEphemeris();
    const utc = Date.parse('2026-12-12T20:00:00Z');
    await ephemeris.prepare(instant(utc).tdbSec);
    const sky = observeSky(ephemeris, { latitude: 50.45, longitude: 30.52, height: 0.179 }, utc);
    const vega = await one('Vega');
    const r = record(c, vega)!;
    const gpu = starDirection(sky, [r[0]!, r[1]!, r[2]!], [r[3]!, r[4]!, r[5]!], r[6]!);
    expect(direction(c, sky, vega)).toEqual(gpu);
    await enrich(c, vega);
    const lines = facts(c, vega, magnitude(c, vega, sky), region(c, vega));
    expect(lines[0]).toBe('Star · Lyra · mag 0.03');
    expect(lines[2]).toMatch(/^≈ 25\.\d+ ly · Mᵥ 0\.\d\d · /);
    expect(lines[1]).toContain('HIP 91262');
    expect(lines.some((l) => l.startsWith('Gaia DR4 · G'))).toBe(c.survey.measurement(vega) !== undefined);
    const jupiter = lookup(c, 'Jupiter')[0]!;
    expect(magnitude(c, jupiter, sky)).toBe(sky.planets.find((p) => p.name === 'jupiter')!.magnitude);
    expect(direction(c, sky, jupiter)).toBe(sky.planets.find((p) => p.name === 'jupiter')!.direction);
  });

  it('reaches only ids it has from its search index and its relations', () => {
    const end = c.stars + c.entryKind.length;
    for (const t of c.searchTarget) expect(t < end).toBe(true);
    for (const t of c.relatedTarget) expect(t === NONE || t < end).toBe(true);
    for (const m of c.systemMembers) expect(m < c.stars).toBe(true);
  });
});

it('round trips packed integer deltas across wraparound, sentinels and repeated reads', () => {
  const ids = [0xffffffff, 0, 0xffffffff, 42, 42];
  const signed = [-1, 0x7fffffff, -0x80000000, 0, -1];
  const bytes = new PackWriter({}).column('ids', 'u32', ids).column('signed', 'i32', signed).bytes();
  const buffer = bytes.slice().buffer;
  for (let pass = 0; pass < 2; pass++) {
    const p = readPacked(buffer);
    expect([...p.column('ids', 'u32')]).toEqual(ids);
    expect([...p.column('signed', 'i32')]).toEqual(signed);
  }
  expect(new Uint8Array(buffer)).toEqual(bytes);
});
