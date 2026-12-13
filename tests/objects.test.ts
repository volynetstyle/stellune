// One object per physical object: designations reduce to one key, catalogues cross-identify exactly, the survey holds
// every star once, and every route to an object (search, any designation, a tap on a drawn point, a relation, a Gaia
// source_id) ends in the registry's one instance of it.
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { bayer, canonical, gaiaSourceId, numbered } from '../src/astro/designations.ts';
import { gaiaPixel, pixelCentre, pixelOf, pixels, pixelsNear } from '../src/astro/healpix.ts';
import { describe as facts, direction, magnitude } from '../src/astro/objects.ts';
import { Registry, type Exoplanets } from '../src/astro/registry.ts';
import { observeSky, starDirection } from '../src/astro/sky.ts';
import { recordAt, StarIdentities, type StarIdsFile } from '../src/astro/stars.ts';
import { FLAG, flagsAt, RECORD, sourceIdAt, StarSurvey, type SurveyManifest } from '../src/astro/survey.ts';
import { instant } from '../src/astro/time.ts';
import { DEG, type Vec3 } from '../src/astro/vec.ts';
import { loadEphemeris, projectPath } from './helpers.ts';

const bytes = (path: string) => {
  const b = readFileSync(projectPath('public/data/sky/' + path));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};
const json = <T,>(path: string) => JSON.parse(readFileSync(projectPath('public/data/sky/' + path), 'utf8')) as T;
const manifest = json<SurveyManifest>('stars.json');
const survey = (budget = Infinity) => new StarSurvey(manifest, async (path) => bytes(path), budget);
const registry = (s = survey()) =>
  new Registry({ json: async (f) => json(f), bytes: async (f) => bytes(f) }, s, new StarIdentities(json<StarIdsFile>('star-ids.json')));
const angle = (a: ArrayLike<number>, b: ArrayLike<number>) =>
  Math.atan2(
    Math.hypot(a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!),
    a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!,
  );
const ARCSEC = DEG / 3600;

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
      expect(Math.atan2(at(f)[1], at(f)[0])).toBeCloseTo(Math.PI / 4 + (f * Math.PI) / 2 - (f > 1 ? 2 * Math.PI : 0), 12);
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
    for (const [order, radius] of [[3, 0.2], [9, 0.0006], [4, 0.002]] as const)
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
    for (const level of s.levels)
      for (const tile of level.tiles) {
        expect(tile.first).toBe(next);
        next += tile.count;
        const r = tile.records!;
        for (let row = 0; row < tile.count; row++) {
          const u = r.subarray(row * RECORD, row * RECORD + 3),
            v = r[row * RECORD + 7]!;
          if (pixelOf(level.order, [u[0]!, u[1]!, u[2]!]) !== tile.pixel) throw Error(`Star ${tile.first + row} outside its pixel`);
          if (!(v >= level.minV && v < level.maxV)) throw Error(`Star ${tile.first + row} outside its band`);
          if (row && v < r[(row - 1) * RECORD + 7]!) throw Error(`Star ${tile.first + row} out of order`);
          // The bound the renderer culls tiles with.
          if (angle(tile.centre, u) > tile.radius) throw Error(`Star ${tile.first + row} beyond its tile's bound`);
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
      for (let row = 0; row < tile.count; row++) {
        const id = sourceIdAt(tile.sources!, row);
        if (!id) continue;
        if (seen.has(id)) throw Error('Gaia DR4 ' + id + ' twice');
        seen.add(id);
        if (!(flagsAt(tile.sources!, row) & FLAG.gaiaAstrometry) || row % 13) continue;
        // The pixel is assigned from an early-mission position: allow five years of motion.
        const record = tile.records!.subarray(row * RECORD, (row + 1) * RECORD);
        const moved = 5 * Math.hypot(record[3]!, record[4]!, record[5]!);
        worst = Math.max(worst, (angle(pixelCentre(12, gaiaPixel(id)), recordAt(record, 2016)) - moved) / ARCSEC);
      }
    expect(seen.size).toBe(1947966);
    // Half the pixel diagonal at level 12: 0.86′ / √2 · √2.
    expect(worst).toBeLessThan(52);
  });

  it('releases the oldest unpinned tiles beyond its budget', async () => {
    const [b, c] = manifest.levels[4]!.tiles.slice(1, 3).map((t) => t[2]);
    const small = survey(b! + c!);
    const [ta, tb, tc] = small.levels[4]!.tiles;
    ta!.pins++;
    await small.fetch(ta!);
    await small.fetch(tb!);
    await small.fetch(tc!);
    expect([ta!.resident, tb!.resident, tc!.resident]).toEqual([true, true, true]);
    await small.fetch(small.levels[4]!.tiles[3]!);
    // The pinned tile stays; the least recently used other one goes first.
    expect([ta!.resident, tb!.resident]).toEqual([true, false]);
  });

  it('fetches a tile\'s sources apart from its records, and identifies a drawn star once they arrive', async () => {
    const fetched: string[] = [];
    const lazy = new StarSurvey(manifest, async (path) => (fetched.push(path), bytes(path)), Infinity);
    const reg = new Registry({ json: async (f) => json(f), bytes: async (f) => bytes(f) }, lazy, new StarIdentities(json<StarIdsFile>('star-ids.json')));
    const tile = lazy.levels[4]!.tiles[100]!;
    await lazy.fetch(tile);
    expect(fetched).toEqual([tile.path]);
    // A tap on a drawn point: the star is there at once, its Gaia identity once the sources arrive.
    const o = reg.star(tile.first + 3)!;
    expect([o.gaia, reg.provenance(o)]).toEqual([undefined, undefined]);
    await reg.enrich(o);
    expect(fetched).toContain(tile.sourcesPath);
    expect(o.gaia?.id).toBe(sourceIdAt(tile.sources!, 3));
    expect(o.name).toBe('Gaia DR4 ' + o.gaia!.id);
    expect(reg.provenance(o)).toBe('Gaia DR4, V from G and BP−RP');
  });

  it('cancels a tile fetch only when every waiter has left', async () => {
    const aborted: string[] = [];
    const slow = new StarSurvey(manifest, (path, signal) => new Promise((resolve) => {
      signal?.addEventListener('abort', () => aborted.push(path));
      setTimeout(() => resolve(bytes(path)), 20);
    }), Infinity);
    const [ta, tb] = slow.levels[4]!.tiles;
    const a = new AbortController();
    const left = slow.fetch(ta!, a.signal);
    a.abort();
    await expect(left).rejects.toBeDefined();
    expect(aborted).toEqual([ta!.path]);
    // A caller without a signal keeps the shared fetch alive for the others.
    const b = new AbortController();
    const kept = slow.fetch(tb!);
    const gone = slow.fetch(tb!, b.signal);
    b.abort();
    await expect(gone).rejects.toBeDefined();
    expect((await kept).resident).toBe(true);
    expect(aborted).toEqual([ta!.path]);
  });

  it('matches exoplanet hosts to the stars they are, by name and position', () => {
    const rows = json<Exoplanets[]>('exoplanets.json');
    const ids = new StarIdentities(json<StarIdsFile>('star-ids.json'));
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

describe('registry', () => {
  let r: Registry;
  beforeAll(async () => {
    r = registry();
    await r.loadAll();
  });

  it('gives a star one instance under every designation, its record included', async () => {
    const sirius = (await r.resolve('Sirius'))!;
    for (const d of ['α CMa', 'Alpha Canis Majoris', '9 CMa', 'GJ 244A', 'HR 2491', 'HD 48915', 'HIP 32349'])
      expect(r.lookup(d), d).toEqual([sirius]);
    expect(sirius.identities.slice(0, 2)).toEqual(['Sirius', 'α CMa']);
    expect(sirius.relations.map((x) => x.name)).toContain('GJ 244B');
    expect(r.provenance(sirius)).toBe('HYG v3.8');
  });

  it('finds a star by its Gaia DR4 id in the survey tiles around its HEALPix pixel', async () => {
    const proxima = (await r.resolve('Proxima Centauri'))!;
    const found = (await registry().resolve('Gaia DR4 5853498713190525696'))!;
    expect(found.star).toBe(proxima.star);
    expect(await r.resolve('Gaia DR4 5853498713190525696')).toBe(proxima);
    expect(proxima.identities).toContain('Gaia DR4 5853498713190525696');
    // The archive's "Proxima Cen" is the same designation as HYG's name, so it finds the star without a new identity.
    expect(r.lookup('Proxima Cen')).toEqual([proxima]);
    expect(proxima.relations.filter((x) => x.kind === 'planet').length).toBe(2);
  });

  it('titles a star without a traditional name by its planetary system', async () => {
    expect((await r.resolve('HD 209458'))!.name).toBe('HD 209458');
    expect((await r.resolve('V376 Peg'))!.name).toBe('HD 209458');
    expect((await r.resolve('Kepler-444'))!.name).toBe('Kepler-444');
    expect((await r.resolve('Proxima Cen'))!.name).toBe('Proxima Centauri');
  });

  it('makes an exoplanet host and its star one object, marked once', async () => {
    const peg = (await r.resolve('51 Peg'))!;
    for (const d of ['Helvetios', '51 Pegasi', 'HD 217014', 'HIP 113357']) expect(await r.resolve(d), d).toBe(peg);
    expect(peg.star).toBeDefined();
    expect(peg.layer).toBe('hosts');
    expect(peg.relations.map((x) => x.name)).toContain('51 Peg b');
    const marked = r.atlas.points.hosts.list.flatMap((b) => b.items).filter((o) => o === peg);
    expect(marked.length).toBe(1);
    expect(r.lookup('51 Peg b')).toEqual([peg]);
  });

  it('marks a faint host when its tile arrives, as the star a tap on its point gives', async () => {
    const faint = manifest.levels[4]!.tiles[0]![1];
    const [name, star] = json<Exoplanets[]>('exoplanets.json').find((x) => x[1] !== null && x[1] >= faint)!;
    const fresh = registry();
    await fresh.load('exoplanets');
    expect(fresh.star(star!)).toBeUndefined();
    const count = () => fresh.atlas.points.hosts.list.reduce((n, b) => n + b.items.length, 0);
    const before = count();
    const o = (await fresh.resolve(name))!;
    expect(o.star).toBe(star);
    expect(o.gaia).toBeDefined();
    expect(o.layer).toBe('hosts');
    expect(count()).toBeGreaterThan(before);
    expect(fresh.star(star!)).toBe(o);
  });

  it('resolves a faint Gaia source to the instance a tap on its drawn point gives', async () => {
    const tile = r.survey.levels[4]!.tiles[100]!;
    await Promise.all([r.survey.fetch(tile), r.survey.identify(tile)]);
    const id = sourceIdAt(tile.sources!, 3);
    const found = (await r.resolve('Gaia DR4 ' + id))!;
    expect(found).toBe(r.star(tile.first + 3));
    expect(found.gaia?.id).toBe(id);
    expect(found.name).toBe('Gaia DR4 ' + id);
    expect(found.position.kind === 'icrs' && found.position.u).toEqual([...tile.records!.subarray(3 * RECORD, 3 * RECORD + 3)]);
    expect(r.provenance(found)).toBe('Gaia DR4, V from G and BP−RP');
  });

  it('links the components of a multiple system both ways', async () => {
    const a = (await r.resolve('α¹ Cen'))!;
    const b = (await r.resolve('α² Cen'))!;
    expect(await a.relations.find((x) => x.kind === 'component')?.target?.()).toBe(b);
    expect(await b.relations.find((x) => x.kind === 'component')?.target?.()).toBe(a);
    const hits = r.search('Alpha Centauri', 6).slice(0, 2);
    expect(await Promise.all(hits.map((h) => h.open()))).toEqual([a, b]);
    expect(hits.map((h) => h.name)).toEqual([a.name, b.name]);
  });

  it('lists stars whose tiles are not loaded by their designations', async () => {
    const fresh = registry();
    const [hit] = fresh.search("Barnard's Star", 1);
    expect(hit!.name).toBe("Barnard's Star");
    expect(fresh.lookup("Barnard's Star")).toEqual([]);
    const o = await hit!.open();
    expect(fresh.lookup("Barnard's Star")).toEqual([o]);
  });

  it('cross-identifies deep-sky objects and resolves their relations', async () => {
    const m31 = r.lookup('M 31')[0]!;
    expect(r.lookup('NGC 224')).toEqual([m31]);
    expect(r.lookup('Andromeda Galaxy')).toEqual([m31]);
    const m32 = await m31.relations.find((x) => x.name === 'M 32')!.target!();
    expect(m32?.identities).toContain('M 32');
    expect(m31.morphology?.pa).toBe(37.7);
  });

  it('places a star where the GPU draws its record and describes it from every source', async () => {
    const ephemeris = loadEphemeris();
    const utc = Date.parse('2026-12-12T20:00:00Z');
    await ephemeris.prepare(instant(utc).tdbSec);
    const sky = observeSky(ephemeris, { latitude: 50.45, longitude: 30.52, height: 0.179 }, utc);
    const vega = (await r.resolve('Vega'))!;
    const record = r.survey.record(vega.star!)!;
    const gpu = starDirection(sky, [record[0]!, record[1]!, record[2]!], [record[3]!, record[4]!, record[5]!], record[6]!);
    expect(direction(sky, vega)).toEqual(gpu);
    await r.enrich(vega);
    const lines = facts(vega, sky, r.region(vega));
    expect(lines[0]).toBe('Star · Lyra · mag 0.03');
    expect(lines[2]).toMatch(/^≈ 25\.\d+ ly · Mᵥ 0\.\d\d · /);
    expect(lines[1]).toContain('HIP 91262');
    expect(lines.some((l) => l.startsWith('Gaia DR4 · G'))).toBe(vega.gaia !== undefined);
    const jupiter = r.lookup('Jupiter')[0]!;
    expect(magnitude(jupiter, sky)).toBe(sky.planets.find((p) => p.name === 'jupiter')!.magnitude);
    expect(direction(sky, jupiter)).toBe(sky.planets.find((p) => p.name === 'jupiter')!.direction);
  });
});
