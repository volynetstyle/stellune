// The archive of Gaia DR4 (src/astro/archive.ts): the index, a page as Parquet has it, and its sources among the stars of the survey.
import { readFileSync } from 'node:fs';
import { zstdCompressSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { digest, type Asset } from '../src/asset.ts';
import {
  Archive,
  ARCHIVE_FIRST,
  COLUMNS,
  HIDDEN_V,
  type ArchiveManifest,
  type PageShelf,
  type PagePlace,
  type ReadRange,
} from '../src/astro/archive.ts';
import { crc32, readArchivePage } from '../src/astro/archivePage.ts';
import { catalogFrom, isStar, objectName, objectType, resolve, type CatalogMeta } from '../src/astro/catalog.ts';
import { visual } from '../src/astro/gaia.ts';
import { gaiaPixel, pixelCentre, pixelRadius } from '../src/astro/healpix.ts';
import { gunzip, readPacked } from '../src/astro/packed.ts';
import { PAGES_IN_VIEW, PAGES_KEPT, StarSurvey } from '../src/astro/survey.ts';
import { angle, DEG, dot, unit, type Mat3, type Vec3 } from '../src/astro/vec.ts';
import { covers, faintShows } from '../src/render/points.ts';
import { StarTiles } from '../src/render/starTiles.ts';
import { publicFile } from './helpers.ts';

type Row = Partial<Record<(typeof COLUMNS)[number], number | bigint>>;

const varint = (n: number): number[] => (n < 128 ? [n] : [(n & 127) | 128, ...varint(Math.floor(n / 128))]);
const zigzag = (n: number) => varint(n < 0 ? -2 * n - 1 : 2 * n);
/** A column's page, as parquet-mr writes it. */
function pageOf(rows: readonly Row[], name: (typeof COLUMNS)[number], { packed = false } = {}): ArrayBuffer {
  const has = rows.map((row) => row[name] !== undefined);
  const levels: number[] = [];
  if (packed) {
    // Groups of eight bits.
    levels.push(...varint((Math.ceil(rows.length / 8) << 1) | 1));
    for (let i = 0; i < rows.length; i += 8)
      levels.push([0, 1, 2, 3, 4, 5, 6, 7].reduce((byte, k) => byte | (has[i + k] ? 1 << k : 0), 0));
  } else
    for (let i = 0; i < rows.length;) {
      let n = 1;
      while (has[i + n] === has[i] && i + n < rows.length) n++;
      levels.push(...varint(n << 1), has[i] ? 1 : 0);
      i += n;
    }
  const wide = COLUMNS.indexOf(name) < 6 ? 8 : 4,
    values = rows.filter((_, i) => has[i]).map((row) => row[name]!),
    body = Buffer.alloc(4 + levels.length + wide * values.length);
  body.writeUInt32LE(levels.length);
  body.set(levels, 4);
  for (const [i, value] of values.entries()) {
    const at = 4 + levels.length + wide * i;
    if (typeof value === 'bigint') body.writeBigInt64LE(value, at);
    else if (wide === 8) body.writeDoubleLE(value, at);
    else body.writeFloatLE(value, at);
  }
  const small = zstdCompressSync(body);
  // prettier-ignore
  const head = [0x15, ...zigzag(0), 0x15, ...zigzag(body.length), 0x15, ...zigzag(small.length), 0x15, ...zigzag(crc32(small)),
    0x1c, 0x15, ...zigzag(rows.length), 0x15, ...zigzag(0), 0x15, ...zigzag(3), 0x15, ...zigzag(3), 0, 0];
  return Uint8Array.from([...head, ...small]).buffer;
}
const pagesOf = (rows: readonly Row[], how?: { packed: boolean }) => COLUMNS.map((name) => pageOf(rows, name, how));

const manifest = JSON.parse(
  readFileSync(new URL('../public/data/sky/archive.json', import.meta.url), 'utf8'),
) as ArchiveManifest;
const read = async ({ id }: Asset) => publicFile(id);
/** The source of the TAP service of ESA, read on 2026-12-31, in the direction of the centre of the Galaxy. */
const KNOWN = {
  id: 4057481717933351296n,
  ra: 266.4263490869766,
  dec: -29.027123965131747,
  g: 17.371567,
  colour: 2.2470055,
};

describe('a page of the archive', () => {
  const id = 1n << 40n;
  const rows: Row[] = [
    // prettier-ignore
    { source_id: id, ra: 10, dec: 20, parallax: 2, pmra: 100, pmdec: -50, phot_g_mean_mag: 14, bp_rp: 1, radial_velocity: -12.34 },
    { source_id: id + 5n, ra: 10.1, dec: 20.1, phot_g_mean_mag: 20.5 },
    { source_id: id + 6n, ra: 10.2, dec: 20.2, parallax: -1, pmra: 1, pmdec: 1, phot_g_mean_mag: 11.4, bp_rp: 0.5 },
    { source_id: id + 7n, ra: 10.3, dec: 20.3, bp_rp: 0.5 },
    { source_id: id + 8n, ra: 10.4, dec: 20.4, phot_g_mean_mag: 12, bp_rp: 0.5 },
  ];
  const known = new Set([id + 8n]);

  it.each([{ packed: false }, { packed: true }])('gives each source its record and identity (%o)', (how) => {
    const { records, sources, light } = readArchivePage(pagesOf(rows, how), rows.length, id, known),
      meta = new DataView(sources),
      v = [0, 1, 2, 3, 4].map((row) => records[9 * row + 7]!);
    expect(v[0]).toBeCloseTo(visual(14, 1).v, 5);
    expect(v[1]).toBeCloseTo(visual(20.5, NaN).v, 5);
    // In the survey, without a brightness, and in the survey by HYG.
    expect(v.slice(2)).toEqual([HIDDEN_V, HIDDEN_V, HIDDEN_V]);
    expect(meta.getBigUint64(0, true)).toBe(id);
    expect([meta.getUint16(8, true), meta.getInt16(10, true), meta.getInt16(12, true)]).toEqual([14000, 1000, -123]);
    expect([meta.getInt16(26, true), meta.getInt16(28, true)]).toEqual([-32768, -32768]);
    expect(records[6]! / ((2 * DEG) / 3.6e6)).toBeCloseTo(1, 5);
    expect([...records.subarray(12, 16)].map(Math.abs)).toEqual([0, 0, 0, 0]);
    const all = 10 ** (-0.4 * (visual(14, 1).v - 10)) + 10 ** (-0.4 * (visual(20.5, NaN).v - 10));
    expect(light.reduce((a, b) => a + b)).toBeCloseTo(all, 10);
    for (const x of records) expect(Number.isFinite(x)).toBe(true);
  });

  it('is refused if a bit is wrong, if it is another one, and if it is not whole', () => {
    const pages = pagesOf(rows);
    const spoilt = pages.map((page) => page.slice(0));
    new Uint8Array(spoilt[2]!)[spoilt[2]!.byteLength - 3]! ^= 1;
    expect(() => readArchivePage(spoilt, rows.length, id)).toThrow('checksum');
    expect(() => readArchivePage(pages, rows.length, id + 1n)).toThrow('other sources');
    expect(() => readArchivePage(pages, rows.length + 1, id)).toThrow('another page');
    expect(() => readArchivePage([pages[0]!.slice(0, -1), ...pages.slice(1)], rows.length, id)).toThrow('another page');
  });
});

describe('the index of the archive', () => {
  const refuse = () => Promise.reject(new Error('No network here'));
  const archive = new Archive(read, refuse, refuse);

  it('has every row of Gaia DR4 once, in the order of the sky', async () => {
    let row = 0,
      last: PagePlace | undefined;
    for (let pixel = 0; pixel < 192; pixel++)
      for (const page of await archive.part(pixel)) {
        if (last && page.row <= last.row) continue; // it reaches into two parts
        expect(page.row).toBe(row);
        if (last && page.first <= last.first) throw new Error('Out of order at ' + page.first);
        row += page.rows;
        last = page;
      }
    expect(row).toBe(2_000_033_276);
    expect(manifest.rows).toBe(row);
    expect(ARCHIVE_FIRST + row).toBeLessThan(2 ** 31);
  });

  it('finds the page of a source, of a row and of a place', async () => {
    const page = (await archive.holding(KNOWN.id))!;
    expect(page.first <= KNOWN.id).toBe(true);
    expect(page.from <= gaiaPixel(KNOWN.id) && page.to >= gaiaPixel(KNOWN.id)).toBe(true);
    expect((await archive.at(page.row + page.rows - 1))!.row).toBe(page.row);
    expect((await archive.at(page.row + page.rows))!.row).toBe(page.row + page.rows);
    expect(await archive.at(2_000_033_276)).toBeUndefined();
    const u = pixelCentre(12, gaiaPixel(KNOWN.id));
    expect(archive.near(u, 1e-3, 6)!.map((p) => p.row)).toContain(page.row);
    expect(archive.near(u, 3 * DEG, 6)).toBeUndefined();
  });

  it('has every place within reach of a narrow enough view, the most crowded too', async () => {
    const all: PagePlace[] = [];
    for (let pixel = 0; pixel < 192; pixel++) all.push(...(await archive.part(pixel)));
    const crowded = all.sort((a, b) => (a.to - a.from) / a.rows - (b.to - b.from) / b.rows).slice(0, 3000);
    // The corner of a square field of 0.6′. The hardest are the cores of ω Centauri and 47 Tucanae.
    for (const { from, to } of crowded)
      expect(archive.near(pixelCentre(12, Math.floor((from + to) / 2)), 0.007 * DEG, PAGES_IN_VIEW)).toBeDefined();
  });

  it('asks for no page beside the screen, and for each that is on it', async () => {
    const parts = await Promise.all(Array.from({ length: 192 }, (_, pixel) => archive.part(pixel))),
      ends = parts
        .flat()
        .flatMap((page) => [page.from, page.to].map((pixel) => ({ page, at: pixelCentre(12, pixel) })));
    let all = 0,
      seen = 0;
    for (let k = 0; k < 40; k++) {
      const z = 1 - (2 * k + 1) / 40,
        turn = 2.4 * k,
        s = Math.sqrt(1 - z * z),
        u: Vec3 = [s * Math.cos(turn), s * Math.sin(turn), z],
        east: Vec3 = [-Math.sin(turn), Math.cos(turn), 0],
        north: Vec3 = [-z * Math.cos(turn), -z * Math.sin(turn), s];
      // A phone held upright, turned about its middle.
      const [c, d] = [Math.cos(k), Math.sin(k)],
        axis = (a: number, b: number) => [0, 1, 2].map((i) => a * east[i]! + b * north[i]!) as Vec3,
        screen = { right: axis(c, d), up: axis(-d, c), x: 0.002, y: 0.0045 },
        rows = new Set(archive.near(u, Math.hypot(0.002, 0.0045), Infinity, screen)!.map((page) => page.row));
      all += archive.near(u, Math.hypot(0.002, 0.0045), Infinity)!.length;
      seen += rows.size;
      for (const { page, at } of ends)
        if (
          Math.abs(dot(at, screen.right)) < screen.x &&
          Math.abs(dot(at, screen.up)) < screen.y &&
          dot(at, u) > 0 &&
          !rows.has(page.row)
        )
          throw new Error('Without the page at ' + page.from);
    }
    // Pages are not much smaller than such a screen: 0.82 of them.
    expect(seen / all).toBeLessThan(0.85);
  });

  it('leaves out no page that a view needs', async () => {
    const parts = await Promise.all(Array.from({ length: 192 }, (_, pixel) => archive.part(pixel)));
    for (let k = 0; k < 60; k++) {
      // Directions of a spiral over the sphere.
      const z = 1 - (2 * k + 1) / 60,
        turn = 2.4 * k,
        u: Vec3 = [Math.sqrt(1 - z * z) * Math.cos(turn), Math.sqrt(1 - z * z) * Math.sin(turn), z],
        radius = [0.0005, 0.002, 0.008][k % 3]!;
      const found = archive.near(u, radius, Infinity)!,
        rows = new Set(found.map((page) => page.row));
      for (const page of parts.flat())
        for (const pixel of [page.from, page.to])
          if (angle(pixelCentre(12, pixel), u) < radius && !rows.has(page.row))
            throw new Error('Without the page at ' + pixel);
      for (const page of found)
        if (page.from === page.to)
          expect(angle(pixelCentre(12, page.from), u)).toBeLessThan(1.6 * radius + 2 * pixelRadius(12));
    }
  });
});

describe('a source of the archive', () => {
  const manifests = (['hyg', 'gaia'] as const).map((name) =>
    JSON.parse(readFileSync(new URL(`../public/data/sky/${name}.json`, import.meta.url), 'utf8')),
  );
  const asked: string[] = [],
    DAMAGED = 13;
  let told: ReadonlySet<bigint> | undefined;
  /** An archive that has one bright row in each page, and in the page of KNOWN that source. */
  const played = (
    range: ReadRange = async (url, from) => (asked.push(url + from), new ArrayBuffer(0)),
    shelf?: PageShelf,
  ) =>
    new Archive(
      read,
      range,
      async (pages, rows, first, known) => {
        if (pages.some((page) => new Uint8Array(page)[0] === DAMAGED)) throw new Error('A page failed its checksum');
        told = known;
        const own: Row[] = [{ source_id: first, ra: 1, dec: 1, phot_g_mean_mag: 15 }];
        if (first < KNOWN.id && rows > 1)
          own.push({
            source_id: KNOWN.id,
            ra: KNOWN.ra,
            dec: KNOWN.dec,
            phot_g_mean_mag: KNOWN.g,
            bp_rp: KNOWN.colour,
          });
        const small = readArchivePage(pagesOf(own), own.length, first);
        const records = new Float32Array(9 * rows),
          sources = new ArrayBuffer(16 * rows);
        records.set(small.records);
        new Uint8Array(sources).set(new Uint8Array(small.sources));
        return { records, sources, light: small.light };
      },
      shelf,
    );

  it('is an object like any star: found by its number, named, placed', async () => {
    const survey = new StarSurvey(manifests, read, undefined, played()),
      catalog = catalogFrom(survey, read, readPacked<CatalogMeta>(await gunzip(publicFile('data/sky/catalog.bin'))));
    const id = (await resolve(catalog, `Gaia DR4 ${KNOWN.id}`))!;
    expect(id).toBeGreaterThanOrEqual(ARCHIVE_FIRST);
    expect(isStar(catalog, id)).toBe(true);
    expect(objectName(catalog, id)).toBe(`Gaia DR4 ${KNOWN.id}`);
    expect(objectType(catalog, id)).toBe('Gaia source');
    expect(survey.measurement(id)!.g).toBeCloseTo(KNOWN.g, 3);
    expect(asked.length).toBe(COLUMNS.length);
    // The page was told of the stars of HYG in it, and of no others.
    const [page] = [(await survey.archive!.holding(KNOWN.id))!];
    for (const source of told!) {
      expect(gaiaPixel(source)).toBeGreaterThanOrEqual(page.from);
      expect(gaiaPixel(source)).toBeLessThanOrEqual(page.to);
    }
    // One that the survey has stays the star it is.
    const star = survey.gaia + 1000;
    await survey.ensureSources(star);
    expect(await survey.find(survey.measurement(star)!.id)).toBe(star);
  });

  it('gives way to those of another view, and comes back by its id', async () => {
    const survey = new StarSurvey(manifests, read, undefined, played()),
      id = (await survey.find(KNOWN.id))!;
    for (let pixel = 0; pixel < 13; pixel++) await survey.find((await survey.archive!.part(10 * pixel))[1]!.first);
    expect(survey.record(id)).toBeUndefined();
    await survey.ensure(id);
    expect(survey.measurement(id)!.id).toBe(KNOWN.id);
  });

  it('is asked for only where the view is narrow, and what the GPU holds stays', async () => {
    const survey = new StarSurvey(manifests, read, undefined, played()),
      u = pixelCentre(12, gaiaPixel(KNOWN.id));
    await survey.archive!.holding(KNOWN.id);
    expect(survey.reach(u, 3 * DEG, () => true)).toEqual([]);
    const tiles = survey.reach(u, 1e-3, () => true);
    expect(tiles.length).toBeGreaterThan(0);
    expect(survey.reach(u, 1e-3, () => true)).toEqual(tiles);
    await Promise.all(tiles.map((tile) => survey.fetch(tile)));
    for (const tile of tiles) expect(survey.records[tile]!.length).toBe(9 * survey.size[tile]!);
    expect(survey.light(tiles[0]!)!.some((x) => x > 0)).toBe(true);
  });

  it('gives its tile back when it is released for others', async () => {
    // Room for no page but the one that has just come.
    const survey = new StarSurvey(manifests, read, 1, played());
    for (let k = 0; k < 15; k++) {
      const { first } = (await survey.archive!.part(10 * k))[1]!;
      expect(await survey.find(first), `page ${k}`).toBeDefined();
    }
  });

  it('comes from the nearest page first', async () => {
    const { archive } = new StarSurvey(manifests, read, undefined, played()),
      u = pixelCentre(12, gaiaPixel(KNOWN.id));
    await archive!.holding(KNOWN.id);
    const pages = archive!.near(u, 3e-3, Infinity)!;
    expect(pages.length).toBeGreaterThan(1);
    expect(pages[0]!.row).toBe((await archive!.holding(KNOWN.id))!.row);
  });

  it('is read from the device the next time, unless it came damaged', async () => {
    const kept = new Map<string, ArrayBuffer>(),
      shelf: PageShelf = {
        find: async (key) => kept.get(key),
        keep: (key, parts) => void kept.set(key, Uint8Array.from(parts.flatMap((p) => [...new Uint8Array(p)])).buffer),
        drop: (key) => void kept.delete(key),
      };
    let from = 0,
      fill = DAMAGED;
    const find = () => {
      const range: ReadRange = async (_url, _from, size) => (from++, new Uint8Array(size).fill(fill).buffer);
      return new StarSurvey(manifests, read, undefined, played(range, shelf)).find(KNOWN.id);
    };
    await expect(find()).rejects.toThrow('checksum');
    expect([from, kept.size]).toEqual([COLUMNS.length, 0]);
    fill = 1;
    const id = await find();
    expect([from, kept.size]).toEqual([2 * COLUMNS.length, 1]);
    expect(await find()).toBe(id);
    expect(from).toBe(2 * COLUMNS.length);
    // One cut short is none.
    for (const key of kept.keys()) kept.set(key, new ArrayBuffer(5));
    expect(await find()).toBe(id);
    expect(from).toBe(3 * COLUMNS.length);
  });

  it('is left alone where one column of its page does not come', async () => {
    const signals: AbortSignal[] = [];
    const survey = new StarSurvey(
      manifests,
      read,
      undefined,
      played((_url, _from, _size, signal) => {
        signals.push(signal!);
        return signals.length === 4 ? Promise.reject(new Error('gone')) : new Promise(() => {});
      }),
    );
    await expect(survey.find(KNOWN.id)).rejects.toThrow('gone');
    expect(signals.map((signal) => signal.aborted)).toEqual(COLUMNS.map(() => true));
  });

  describe('in the view', () => {
    const identity: Mat3 = [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ];
    function view(survey: StarSurvey) {
      (globalThis as { GPUBufferUsage?: unknown }).GPUBufferUsage ??= { STORAGE: 0x80, COPY_DST: 0x8 };
      const device = { createBuffer: () => ({}), queue: { writeBuffer: () => {} } } as unknown as GPUDevice,
        tiles = new StarTiles(device, survey);
      const look = (u: Vec3, cone = 1e-3) =>
        tiles.select(identity, u, cone, -1, undefined, { forward: u, cone, x: cone, y: cone });
      return { tiles, look };
    }

    it('comes also where a search takes the tile that waited for it', async () => {
      const waiting: { from: number; come: () => void }[] = [];
      const survey = new StarSurvey(
          manifests,
          read,
          undefined,
          played((_url, from, _size, signal) => {
            return new Promise((resolve, reject) => {
              waiting.push({ from, come: () => resolve(new ArrayBuffer(0)) });
              signal!.addEventListener('abort', () => reject(signal!.reason as Error));
            });
          }),
        ),
        { tiles, look } = view(survey),
        warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const u = pixelCentre(12, gaiaPixel(KNOWN.id));
      const others = await Promise.all(Array.from({ length: 14 }, (_, k) => survey.archive!.part(10 * k)));
      await survey.archive!.holding(KNOWN.id);
      look(u);
      const { distant } = tiles;
      expect(distant).toBeGreaterThan(0);
      await vi.waitFor(() => expect(waiting.length).toBe(COLUMNS.length * distant));
      // More searches than there are tiles, while the pages of the view are on their way.
      const found = others.map((part) => survey.find(part[1]!.first));
      await vi.waitFor(() => expect(waiting.length).toBeGreaterThanOrEqual(COLUMNS.length * (distant + 14)));
      for (const { come } of waiting) come();
      await Promise.allSettled(found);
      await vi.waitFor(() => {
        look(u);
        for (const { come } of waiting) come();
        expect([tiles.distant, tiles.drawnShare.at(-1)]).toEqual([0, 1]);
      });
      expect(warned).not.toHaveBeenCalled();
      warned.mockRestore();
    });

    it('stays in a view that moves on with a few pages more, and goes from one with too many', async () => {
      const survey = new StarSurvey(manifests, read, undefined, played()),
        { tiles } = view(survey),
        u = pixelCentre(12, gaiaPixel(KNOWN.id));
      tiles.smooth = true;
      await survey.archive!.holding(KNOWN.id);
      const pages = (cone: number) => survey.archive!.near(u, 1.1 * cone + 1.5e-4, Infinity)!.length,
        cones = Array.from({ length: 200 }, (_, k) => 1e-4 * 1.03 ** k),
        few = cones.findLast((cone) => pages(cone) <= PAGES_IN_VIEW)!,
        more = cones.findLast((cone) => pages(cone) <= PAGES_KEPT)!;
      expect(pages(more)).toBeGreaterThan(PAGES_IN_VIEW);
      const share = async (cone: number) => {
        const narrow = { forward: u, cone, x: cone, y: cone };
        await vi.waitFor(() => {
          for (let i = 0; i < 20; i++) tiles.select(identity, u, cone, -1, undefined, narrow, undefined, 0.05);
          expect([tiles.distant, tiles.easing]).toEqual([0, false]);
        });
        return tiles.drawnShare.at(-1);
      };
      expect(await share(more)).toBe(0);
      expect(await share(few)).toBe(1);
      expect(await share(more)).toBe(1);
      expect(await share(1.2 * more)).toBe(0);
      expect(await share(more)).toBe(0);
      // One that opens at once has no crowd of stars in its middle.
      expect(await share(few)).toBe(1);
      const wide = (times: number) => {
        const cone = times * few;
        tiles.select(identity, u, cone, -1, undefined, { forward: u, cone, x: cone, y: cone }, undefined, 0.001);
        return tiles.drawnShare.at(-1)!;
      };
      expect(wide(2)).toBeLessThan(0.05);
      const drawn = tiles.count;
      expect(wide(20)).toBe(0);
      expect(tiles.count).toBeLessThan(drawn);
    });

    it('begins with what a view closes in on, and gives the line to what the view waits for', async () => {
      const on = new Map<string, AbortSignal>();
      const survey = new StarSurvey(
          manifests,
          read,
          undefined,
          played((url, from, _size, signal) => {
            on.set(url + from, signal!);
            return new Promise((_, reject) => signal!.addEventListener('abort', () => reject(signal!.reason as Error)));
          }),
        ),
        { tiles } = view(survey),
        archive = survey.archive!,
        goal = pixelCentre(12, gaiaPixel(KNOWN.id));
      tiles.smooth = true;
      await archive.holding(KNOWN.id);
      const about = archive.near(goal, 1.5e-4, 2)!,
        keys = (pages: readonly PagePlace[]) => pages.flatMap(({ url, at }) => at.map(([from]) => url + from)).sort(),
        wide = { forward: goal, cone: 0.04, x: 0.04, y: 0.04 },
        closing = { forward: goal, cone: 0.04, narrow: wide, goal, opens: 1 };
      expect(about.length).toBeGreaterThan(0);
      expect(archive.near(goal, 0.04, PAGES_KEPT)).toBeUndefined();
      tiles.select(identity, goal, 0.16, -1, undefined, undefined, closing, 0.05);
      await vi.waitFor(() => expect([...on.keys()].sort()).toEqual(keys(about)));
      expect(tiles.distant).toBe(0);
      // It stops elsewhere, and waits for the pages there.
      const signals = [...on.values()],
        [other] = await archive.part(50),
        there = pixelCentre(12, other!.to - 1),
        stands = { forward: there, cone: 1e-4, x: 1e-4, y: 1e-4 };
      expect(signals.some((signal) => signal.aborted)).toBe(false);
      tiles.select(identity, there, 1e-4, -1, undefined, stands, undefined, 0.05);
      expect(tiles.distant).toBeGreaterThan(0);
      expect(signals.every((signal) => signal.aborted)).toBe(true);
    });

    it('is not asked for while a view opens that will soon have too much of it', async () => {
      const survey = new StarSurvey(manifests, read, undefined, played()),
        { tiles } = view(survey),
        u = pixelCentre(12, gaiaPixel(KNOWN.id)),
        narrow = { forward: u, cone: 1e-3, x: 1e-3, y: 1e-3 };
      tiles.smooth = true;
      await survey.archive!.holding(KNOWN.id);
      const before = asked.length,
        look = (opens: number) =>
          tiles.select(identity, u, 1e-3, -1, undefined, narrow, { forward: u, cone: opens * 1e-3, opens }, 0.05);
      look(100);
      await new Promise((resolve) => setTimeout(resolve));
      expect([asked.length, tiles.distant]).toEqual([before, 0]);
      look(1);
      expect(tiles.distant).toBeGreaterThan(0);
      await vi.waitFor(() => expect(asked.length).toBeGreaterThan(before));
    });

    it('is asked for at night, and not by day nor before the disc of the Moon', () => {
      const degrees = (fov: number) => (fov * DEG) / 1080;
      /** A display key as in adapt.wgsl, over what the eye is adapted to. */
      const shows = (fov: number, adapted: number, key: number) => faintShows(degrees(fov), 0, key / adapted, key);
      expect(shows(1, 4000, 0.7)).toBe(false);
      expect(shows(0.6, 2500, 0.66)).toBe(false);
      expect(shows(1, 1e-3, 0.05)).toBe(true);
      expect(shows(0.05, 500, 0.4)).toBe(true);
      // A disc of half a degree hides a view inside it, and nothing of one with a corner beyond its limb.
      const moon = { direction: unit([0, 1, 0.1]), angularRadius: 0.25 * DEG },
        beside = (degrees: number) => unit([Math.tan(degrees * DEG), ...moon.direction.slice(1)] as Vec3);
      expect(covers(moon, moon.direction, 0.1 * DEG)).toBe(true);
      expect(covers(moon, beside(0.1), 0.1 * DEG)).toBe(true);
      expect(covers(moon, beside(0.2), 0.1 * DEG)).toBe(false);
      expect(covers(moon, moon.direction, 0.3 * DEG)).toBe(false);
    });
  });
});

it('the checksum of Parquet', async () => {
  expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926 | 0);
  expect((await digest(new Uint8Array())).length).toBe(64);
});
