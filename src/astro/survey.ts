// The star survey: every star Stellune draws, from every catalogue, as one HEALPix-tiled set (tools/build-sky.mts).
//
// Each star is wholly from one catalogue, and the two are never in one file, for their licences differ: HYG v3.8 is
// CC BY-SA 4.0 and Gaia DR4 is CC BY-NC 3.0 IGO. public/data/sky/hyg.json and gaia.json list the levels of each. Level k
// holds the stars of one magnitude band, in tiles that are nested HEALPix pixels (Stellarium's "eph" star tiles are built the
// same way): the brightest stars in a few large tiles, Gaia's fainter bands in ever smaller ones, so a view loads the few
// tiles it needs of each band it shows. HYG has few stars, and all its tiles are large.
//
// A tile is two files with the same stars in the same rows, brightest first:
//   {catalogue}/L{level}/{pixel}.bin          count × 9 float32, the GPU record: J2000 ICRS unit vector, proper motion as a
//                                 tangent vector (rad per Julian year), parallax (rad), V, colour temperature (K);
//                                 uploaded to the GPU as it is, and all a view needs to draw;
//   sources/{catalogue}/L{level}/{pixel}.bin  count × 16 bytes, the star's identity in Gaia DR4: u64 source_id (0: none),
//                                 u16 G × 1000 (0xffff: none), i16 BP−RP × 1000 and i16 radial velocity × 10 km/s
//                                 (−32768: none), u16 provenance flags; fetched only to identify a star. All of it is Gaia's.
// A star's id is its tile's `first` plus its row: ids are dense, HYG's first, ordered by level,
// then pixel, then brightness, and every other file (names, catalogue numbers, exoplanet hosts) refers to stars by id.
import { parseJson, type Asset, type ReadAsset } from '../asset.ts';
import { root } from '../roots.ts';
import { ARCHIVE_FIRST, type Archive, type PagePlace, type Screen } from './archive.ts';
import type { GaiaMeasurement } from './gaia.ts';
import { gaiaPixel, pixelCentre, pixelOf, pixelsNear } from './healpix.ts';
import { SharedReads } from '../shared.ts';
import type { Vec3 } from './vec.ts';

/** Floats per star in the GPU record. */
export const RECORD = 9;
/** Bytes per star in the sources file. */
export const META = 16;
/** The paths of the tiles below are within it. */
const SKY = 'data/sky/';
/** Where a star's values come from. Those of a star that has none of Gaia's flags are HYG's. */
export const FLAG = {
  /** The star is in HYG v3.8: its names are in catalog.bin and its catalogue numbers in star-numbers.bin. */
  hyg: 1,
  /** Position, motion and parallax are Gaia DR4's, propagated to J2000. */
  gaiaAstrometry: 2,
  /** V and the colour temperature are made from Gaia's G and BP−RP. */
  gaiaPhotometry: 4,
  /** V, and the colour where B is known, are those of the star's own spectrum by Gaia. */
  gaiaSpectrum: 8,
} as const;
export const NONE_U16 = 0xffff;
export const NONE_I16 = -32768;

/**
 * [pixel, first id, count, radius (rad) bounding every member over 1900–2100 with parallax, SHA-256 prefixes of the
 * records and of the sources].
 */
export type TileEntry = [number, number, number, number, string, string];
export interface SurveyLevel {
  /** HEALPix order of the level's tiles. */
  order: number;
  /** The level holds stars with minV ≤ V < maxV. */
  minV: number;
  maxV: number;
  count: number;
  tiles: TileEntry[];
}
/** The catalogues, in the order of their ids. */
export const CATALOGUES = ['hyg', 'gaia'] as const;
export type Catalogue = (typeof CATALOGUES)[number];
/** The stars of one catalogue. */
export interface SurveyManifest {
  catalogue: Catalogue;
  source: string;
  license: string;
  count: number;
  levels: SurveyLevel[];
}
export const tilePath = (from: Catalogue, level: number, pixel: number) => `${from}/L${level}/${pixel}.bin`;
export const sourcesPath = (from: Catalogue, level: number, pixel: number) => `sources/${from}/L${level}/${pixel}.bin`;

export interface SurveyTile {
  readonly catalogue: Catalogue;
  readonly level: number;
  readonly order: number;
  readonly pixel: number;
  readonly first: number;
  readonly count: number;
  readonly radius: number;
  /** Under public/data/sky. */
  readonly records: string;
  readonly sources: string;
  readonly sums: readonly [records: string, sources: string];
}
/** The tiles of the catalogues together, by the ids of their stars. */
export function surveyTiles(manifests: readonly SurveyManifest[]): SurveyTile[] {
  let next = 0;
  return manifests.flatMap(({ catalogue, levels }) =>
    levels.flatMap(({ order, tiles }, level) =>
      tiles.map(([pixel, first, count, radius, ...sums]) => {
        if (first !== next) throw Error(`Star ${next} is missing before a tile of ${catalogue}`);
        next += count;
        const at = [catalogue, level, pixel] as const;
        return {
          catalogue,
          level,
          order,
          pixel,
          first,
          count,
          radius,
          records: tilePath(...at),
          sources: sourcesPath(...at),
          sums,
        };
      }),
    ),
  );
}

export type TileId = number;
const pageKey = (page: PagePlace) => `page ${page.row}`;

/** Pages of the archive (archive.ts) that are held at once, as tiles after those of the files; the most that a view asks for, and
 *  that it goes on with once it shows them, for their number changes with every step of a view that moves. */
const PAGES = 12;
export const PAGES_IN_VIEW = 6,
  PAGES_KEPT = 9;

/** Dense tile ids let the CPU and GPU keep independent LRU orders without
 * deleting and reinserting every visible tile in a hash table on each turn.
 * Slot n joins the two ends. A detached tile has no predecessor (-1). */
export class TileOrder {
  private readonly prev: Int32Array;
  private readonly next: Int32Array;
  private readonly end: number;
  constructor(end: number) {
    this.end = end;
    this.prev = new Int32Array(end + 1).fill(-1);
    this.next = new Int32Array(end + 1);
    this.prev[end] = this.next[end] = end;
  }

  touch(tile: TileId) {
    const { end, prev, next } = this;
    const last = prev[end]!;
    if (tile === last) return;
    if (prev[tile] !== -1) this.remove(tile);
    next[last] = prev[end] = tile;
    prev[tile] = last;
    next[tile] = end;
  }

  remove(tile: TileId) {
    const a = this.prev[tile]!,
      b = this.next[tile]!;
    this.next[a] = b;
    this.prev[b] = a;
    this.prev[tile] = -1;
  }

  /** Eviction may unlink the current entry. */
  *[Symbol.iterator]() {
    let tile = this.next[this.end]!;
    while (tile !== this.end) {
      const current = tile;
      tile = this.next[tile]!;
      yield current;
    }
  }
}

/** The GPU records of a tile's stars file. */
export function readRecords(bytes: ArrayBuffer, count: number) {
  if (bytes.byteLength !== count * RECORD * 4) throw Error('Star tile has ' + bytes.byteLength + ' bytes');
  return new Float32Array(bytes);
}
/** The identities of a tile's sources file. */
export function readSources(bytes: ArrayBuffer, count: number) {
  if (bytes.byteLength !== count * META) throw Error('Star sources have ' + bytes.byteLength + ' bytes');
  return new DataView(bytes);
}

export const sourceIdAt = (meta: DataView, row: number) => meta.getBigUint64(row * META, true);
export const flagsAt = (meta: DataView, row: number) => meta.getUint16(row * META + 14, true);

/** What Gaia DR4 measured for the star in this row, if it is a Gaia source. */
export function measurementAt(meta: DataView, row: number): GaiaMeasurement | undefined {
  const o = row * META;
  const id = meta.getBigUint64(o, true);
  if (!id) return undefined;
  const g = meta.getUint16(o + 8, true),
    colour = meta.getInt16(o + 10, true),
    velocity = meta.getInt16(o + 12, true);
  return {
    id,
    g: g === NONE_U16 ? NaN : g / 1000,
    colour: colour === NONE_I16 ? NaN : colour / 1000,
    velocity: velocity === NONE_I16 ? NaN : velocity / 10,
  };
}

/**
 * The client's view of the survey: the manifest, the tiles fetched so far and lookups by id. Each file is fetched
 * once however many callers ask; the renderer pins the tiles it draws, and unpinned tiles beyond the budget are
 * released, least recently used first. A tile's sources are fetched only when one of its stars is identified.
 */
export class StarSurvey {
  readonly count: number;
  /** The first star of Gaia: those before it are HYG's. */
  readonly gaia: number;
  readonly levels: {
    readonly minV: number;
    readonly maxV: number;
    readonly tiles: TileId[];
    /** The tiles by catalogue, each of one order and sorted by pixel. */
    readonly parts: { readonly order: number; readonly tiles: TileId[] }[];
  }[];
  // A tile id indexes the same row in the survey and in the GPU pool.
  readonly level: Uint8Array;
  readonly order: Uint8Array;
  readonly pixel: Uint32Array;
  readonly first: Uint32Array;
  readonly size: Uint32Array;
  readonly radius: Float64Array;
  readonly centre: readonly Vec3[];
  readonly records: (Float32Array<ArrayBuffer> | undefined)[];
  readonly sources: (DataView | undefined)[];
  readonly pins: Uint32Array;
  private readonly files: readonly SurveyTile[];
  readonly tiles: TileId[];
  /** Grows whenever a tile's records arrive or are evicted. */
  revision = 0;
  /** Grows whenever a tile's sources arrive: stars take their Gaia identities. */
  identifications = 0;
  private readonly pending = new SharedReads<TileId>();
  /** Tiles from least to most recently used. */
  private readonly used: TileOrder;
  private readonly read: ReadAsset;
  private readonly budget: number;
  /** Every source of Gaia DR4 beyond the files. A page of it takes one of the tiles from `files.length` on. */
  readonly archive?: Archive;
  /** What each of those tiles holds, or is to hold. */
  private readonly pages: (PagePlace | undefined)[] = new Array<undefined>(PAGES).fill(undefined);
  /** The light of each of them by V (archive.ts). */
  private readonly lights: (Float64Array | undefined)[] = new Array<undefined>(PAGES).fill(undefined);
  /** All tiles there may be, those of the archive with them. */
  readonly capacity: number;

  /** `budget`: stars kept in unpinned tiles. */
  constructor(manifests: readonly SurveyManifest[], read: ReadAsset, budget = 400_000, archive?: Archive) {
    this.read = read;
    this.budget = budget;
    this.archive = archive;
    const files = (this.files = surveyTiles(manifests)),
      n = (this.capacity = files.length + (archive ? PAGES : 0)),
      room = <A extends { set(from: A): void }>(all: A, own: A) => {
        all.set(own);
        return all;
      };
    this.count = files.reduce((sum, tile) => sum + tile.count, 0);
    this.gaia = files.find(({ catalogue }) => catalogue === 'gaia')?.first ?? this.count;
    this.used = new TileOrder(n);
    this.level = room(
      new Uint8Array(n),
      Uint8Array.from(files, (tile) => tile.level),
    );
    this.order = room(
      new Uint8Array(n),
      Uint8Array.from(files, (tile) => tile.order),
    );
    this.pixel = room(
      new Uint32Array(n),
      Uint32Array.from(files, (tile) => tile.pixel),
    );
    this.first = room(
      new Uint32Array(n),
      Uint32Array.from(files, (tile) => tile.first),
    );
    this.size = room(
      new Uint32Array(n),
      Uint32Array.from(files, (tile) => tile.count),
    );
    this.radius = room(
      new Float64Array(n),
      Float64Array.from(files, (tile) => tile.radius),
    );
    this.centre = files.map(({ order, pixel }) => pixelCentre(order, pixel));
    this.level.fill(manifests[0]!.levels.length, files.length);
    this.pins = new Uint32Array(n);
    this.records = new Array<Float32Array<ArrayBuffer> | undefined>(n);
    this.sources = new Array<DataView | undefined>(n);
    this.tiles = files.map((_, id) => id);
    this.levels = manifests[0]!.levels.map(({ minV, maxV }, k) => {
      const parts = manifests.map(({ catalogue, levels }) => {
        const level = levels[k];
        if (level?.minV !== minV || level.maxV !== maxV) throw Error('The catalogues have other levels');
        return {
          order: level.order,
          tiles: this.tiles.filter((id) => files[id]!.level === k && files[id]!.catalogue === catalogue),
        };
      });
      return { minV, maxV, tiles: parts.flatMap(({ tiles }) => tiles), parts };
    });
  }

  static async open(read: ReadAsset, budget?: number, archive?: Archive) {
    const manifests = await Promise.all(
      (['data/sky/hyg.json', 'data/sky/gaia.json'] as const).map(async (id) =>
        parseJson<SurveyManifest>(await read(root(id))),
      ),
    );
    return new StarSurvey(manifests, read, budget, archive);
  }

  /**
   * The tiles of the archive's pages in a cap of the sky (radians) and on the screen in it, the nearest first, if they are not more
   * than `most`. A page takes the tile that was used longest ago, and `vacate` lets that go first; those that it refuses stay.
   */
  reach(u: Vec3, radius: number, vacate: (tile: TileId) => boolean, most = PAGES_IN_VIEW, screen?: Screen): TileId[] {
    const pages = this.archive?.near(u, radius, most, screen);
    if (!pages?.length) return [];
    const rows = new Set(pages.map((page) => page.row));
    const tiles = pages.map((page) => this.tileFor(page, (tile) => !rows.has(this.pageOf(tile)!.row) && vacate(tile)));
    return tiles.filter((tile) => tile !== undefined);
  }
  /** Whether there would be too many of them for a view that shows them to go on with it. */
  crowded(u: Vec3, radius: number, screen?: Screen) {
    this.archive?.near(u, radius, PAGES_KEPT, screen);
    return !!this.archive?.crowded;
  }
  private pageOf(tile: TileId): PagePlace | undefined {
    return this.pages[tile - this.files.length];
  }
  private tileFor(page: PagePlace, vacate: (tile: TileId) => boolean): TileId | undefined {
    const from = this.files.length;
    const held = this.pages.findIndex((other) => other?.row === page.row);
    if (held >= 0) {
      this.touch(from + held);
      return from + held;
    }
    let tile = from + this.pages.findIndex((other) => !other);
    if (tile < from) {
      tile = -1;
      for (const old of this.used)
        if (old >= from && vacate(old) && !this.pins[old]) {
          tile = old;
          break;
        }
      if (tile < 0) return undefined;
    }
    if (this.records[tile]) this.revision++;
    this.records[tile] = this.sources[tile] = undefined;
    this.pages[tile - from] = page;
    this.lights[tile - from] = undefined;
    this.first[tile] = ARCHIVE_FIRST + page.row;
    this.size[tile] = page.rows;
    this.touch(tile);
    return tile;
  }
  /** The light of a page's stars by V, once it is here. */
  light(tile: TileId): Float64Array | undefined {
    return this.lights[tile - this.files.length];
  }
  /** The sources of a page that the files have as well although they may be faint: the stars of HYG there. */
  private async known(page: PagePlace): Promise<Set<bigint>> {
    const base = [...new Set([page.from, page.to].map((pixel) => Math.floor(pixel / 4 ** 12)))],
      tiles = this.levels.flatMap(({ parts }) =>
        parts[0]!.tiles.filter((tile) => base.includes(pixelOf(0, this.centre[tile]!))),
      );
    const ids = new Set<bigint>();
    // One that has come is not to be released for the next.
    for (const tile of tiles) this.pins[tile]!++;
    try {
      await Promise.all(tiles.map((tile) => this.identify(tile)));
      for (const tile of tiles) {
        const meta = this.sources[tile]!;
        for (let row = 0; row < this.size[tile]!; row++) {
          // The pixel is in the upper bits of the source_id (gaiaPixel).
          const pixel = meta.getUint32(row * META + 4, true) >>> 3;
          if (pixel >= page.from && pixel <= page.to) ids.add(sourceIdAt(meta, row));
        }
      }
    } finally {
      for (const tile of tiles) this.pins[tile]!--;
    }
    return ids;
  }
  private turn(tile: TileId, signal?: AbortSignal, priority?: number): Promise<TileId> {
    const page = this.pageOf(tile);
    if (!page) return Promise.reject(new Error('No page of the archive is there'));
    return this.pending.read(pageKey(page), signal, async (loading) => {
      const { records, sources, light } = await this.archive!.load(page, this.known(page), loading, priority);
      // Another may have taken its tile by now.
      if (this.pageOf(tile) !== page) throw new Error('The page is not wanted any more');
      this.records[tile] = records;
      this.sources[tile] = new DataView(sources);
      this.lights[tile - this.files.length] = light;
      this.revision++;
      this.identifications++;
      this.touch(tile);
      this.trim(tile);
      return tile;
    });
  }
  /** The tile of a page that is wanted for one of its stars. */
  private async bring(page: PagePlace | undefined, signal?: AbortSignal): Promise<TileId | undefined> {
    // The view's own pages that are on their way keep their tiles, if there is any other.
    const waits = (tile: TileId) => this.pending.has(pageKey(this.pageOf(tile)!)),
      tile = page && (this.tileFor(page, (old) => !waits(old)) ?? this.tileFor(page, () => true));
    return tile === undefined ? undefined : this.fetch(tile, signal);
  }

  private recordsAsset(tile: TileId): Asset {
    const { records, count, sums } = this.files[tile]!;
    return { id: SKY + records, bytes: count * RECORD * 4, sha256: sums[0] };
  }
  private sourcesAsset(tile: TileId): Asset {
    const { sources, count, sums } = this.files[tile]!;
    return { id: SKY + sources, bytes: count * META, sha256: sums[1] };
  }

  /** The tile's records, fetching them once. A caller's abort only cancels the fetch when no one else waits. */
  async fetch(tile: TileId, signal?: AbortSignal, priority?: number): Promise<TileId> {
    signal?.throwIfAborted();
    this.touch(tile);
    if (this.records[tile]) return tile;
    if (tile >= this.files.length) return this.turn(tile, signal, priority);
    const asset = this.recordsAsset(tile);
    return this.pending.read(asset.id, signal, async (loading) => {
      this.records[tile] = readRecords(await this.read(asset, loading, priority), this.size[tile]!);
      this.revision++;
      this.touch(tile);
      this.trim(tile);
      return tile;
    });
  }

  /** The tile's sources, fetching them once. */
  async identify(tile: TileId, signal?: AbortSignal): Promise<TileId> {
    signal?.throwIfAborted();
    this.touch(tile);
    if (this.sources[tile]) return tile;
    if (tile >= this.files.length) return this.turn(tile, signal);
    const asset = this.sourcesAsset(tile);
    return this.pending.read(asset.id, signal, async (loading) => {
      this.sources[tile] = readSources(await this.read(asset, loading), this.size[tile]!);
      this.identifications++;
      this.touch(tile);
      this.trim(tile);
      return tile;
    });
  }

  /** Marks a tile recently used. */
  touch(tile: TileId) {
    this.used.touch(tile);
  }

  /** Releases the least recently used unpinned tiles beyond the budget, keeping `tile`. */
  private trim(tile: TileId) {
    if (this.budget === Infinity) return;
    const held = (t: TileId) => !!(this.records[t] || this.sources[t]) && !this.pins[t];
    let kept = 0;
    for (const t of this.used) if (held(t)) kept += this.size[t]!;
    for (const t of this.used) {
      if (kept <= this.budget) break;
      if (!held(t) || t === tile) continue;
      kept -= this.size[t]!;
      if (this.records[t]) this.revision++;
      this.records[t] = this.sources[t] = undefined;
      this.used.remove(t);
      // A page gives its tile back, for only tiles in use are looked through for another.
      if (t >= this.files.length) this.pages[t - this.files.length] = this.lights[t - this.files.length] = undefined;
    }
  }

  /** The tile holding a star id. */
  locate(id: number): TileId | undefined {
    if (id >= ARCHIVE_FIRST) {
      for (let tile = this.files.length; tile < this.capacity; tile++)
        if (this.pageOf(tile) && id >= this.first[tile]! && id < this.first[tile]! + this.size[tile]!) return tile;
      return undefined;
    }
    if (!(id >= 0 && id < this.count)) return undefined;
    let lo = 0,
      hi = this.tiles.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1;
      if (this.first[mid]! <= id) lo = mid;
      else hi = mid - 1;
    }
    return this.tiles[lo];
  }

  /** The record of a star whose tile is resident. */
  record(id: number): Float32Array | undefined {
    const tile = this.locate(id);
    if (tile === undefined || !this.records[tile]) return undefined;
    const o = (id - this.first[tile]!) * RECORD;
    return this.records[tile].subarray(o, o + RECORD);
  }
  /** V of a star whose tile is resident. */
  magnitude(id: number): number | undefined {
    const tile = this.locate(id);
    return tile === undefined ? undefined : this.records[tile]?.[(id - this.first[tile]!) * RECORD + 7];
  }
  /** Whether a star's sources are resident: its measurement and flags are then known. */
  identified(id: number): boolean {
    const tile = this.locate(id);
    return tile !== undefined && !!this.sources[tile];
  }
  measurement(id: number): GaiaMeasurement | undefined {
    const tile = this.locate(id);
    return tile !== undefined && this.sources[tile]
      ? measurementAt(this.sources[tile], id - this.first[tile]!)
      : undefined;
  }
  flags(id: number): number {
    const tile = this.locate(id);
    return tile !== undefined && this.sources[tile] ? flagsAt(this.sources[tile], id - this.first[tile]!) : 0;
  }

  /** Fetches the records of a star id's tile. */
  async ensure(id: number) {
    return this.fetch(await this.tileOf(id));
  }
  /** Fetches the sources of a star id's tile. */
  async ensureSources(id: number) {
    return this.identify(await this.tileOf(id));
  }
  private async tileOf(id: number): Promise<TileId> {
    const tile =
      this.locate(id) ??
      (id >= ARCHIVE_FIRST ? await this.bring(await this.archive?.at(id - ARCHIVE_FIRST)) : undefined);
    if (tile === undefined) throw Error('No star ' + id);
    return tile;
  }

  /**
   * The id of a Gaia DR4 source. Its source_id names its level-12 HEALPix pixel; each level's tiles within 0.002 rad
   * of that pixel (its 0.9′ size and the proper motion between J2016 and J2000 of any survey star) are searched;
   * only their sources are fetched. One that none of them has is looked for in the archive.
   */
  async find(source: bigint, signal?: AbortSignal): Promise<number | undefined> {
    for (const tile of this.near(source)) {
      await this.identify(tile, signal);
      const sources = this.sources[tile];
      const row = rowOf(sources!, this.size[tile]!, source);
      if (row >= 0) return this.first[tile]! + row;
    }
    const page = await this.archive?.holding(source);
    signal?.throwIfAborted();
    const tile = await this.bring(page, signal),
      row = tile === undefined ? -1 : rowOf(this.sources[tile]!, this.size[tile]!, source);
    return row < 0 ? undefined : this.first[tile!]! + row;
  }
  /** The id of a Gaia DR4 source among the tiles whose sources are resident, without fetching. */
  findResident(source: bigint): number | undefined {
    for (const tile of this.near(source)) {
      const row = this.sources[tile] ? rowOf(this.sources[tile], this.size[tile]!, source) : -1;
      if (row >= 0) return this.first[tile]! + row;
    }
    for (let tile = this.files.length; tile < this.capacity; tile++) {
      const sources = this.sources[tile],
        row = sources ? rowOf(sources, this.size[tile]!, source) : -1;
      if (row >= 0) return this.first[tile]! + row;
    }
    return undefined;
  }
  /** The tiles that may hold a source, brightest level first. */
  private *near(source: bigint) {
    const u = pixelCentre(12, gaiaPixel(source));
    for (const level of this.levels)
      for (const { order, tiles } of level.parts)
        for (const pixel of pixelsNear(order, u, 0.002)) {
          const tile = tileAt(this.pixel, tiles, pixel);
          if (tile !== undefined) yield tile;
        }
  }
}

/** The tile of a pixel in a catalogue's tiles of one level (sorted by pixel). */
function tileAt(pixels: Uint32Array, tiles: readonly TileId[], pixel: number): TileId | undefined {
  let lo = 0,
    hi = tiles.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (pixels[tiles[mid]!]! < pixel) lo = mid + 1;
    else hi = mid;
  }
  return lo < tiles.length && pixels[tiles[lo]!] === pixel ? tiles[lo] : undefined;
}
const rowOf = (sources: DataView, count: number, source: bigint) => {
  for (let row = 0; row < count; row++) if (sourceIdAt(sources, row) === source) return row;
  return -1;
};
