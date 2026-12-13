// The star survey: every star Stellune draws, from every catalogue, as one HEALPix-tiled set (tools/build-sky.mts).
//
// public/data/sky/stars.json lists the survey's levels. Level k holds the stars of one magnitude band in the nested
// HEALPix pixels of order k (Stellarium's "eph" star tiles are built the same way): the brightest stars in 12 large
// tiles, fainter bands in ever smaller ones, so a view loads the few tiles it needs of each band it shows.
//
// A tile is two files with the same stars in the same rows, brightest first:
//   stars/N{order}/{pixel}.bin    count × 9 float32, the GPU record: J2000 ICRS unit vector, proper motion as a
//                                 tangent vector (rad per Julian year), parallax (rad), V, colour temperature (K);
//                                 uploaded to the GPU as it is, and all a view needs to draw;
//   sources/N{order}/{pixel}.bin  count × 16 bytes, the star's identity in Gaia DR4: u64 source_id (0: none),
//                                 u16 G × 1000 (0xffff: none), i16 BP−RP × 1000 and i16 radial velocity × 10 km/s
//                                 (−32768: none), u16 provenance flags; fetched only to identify a star.
// A star's id is its tile's `first` plus its row: ids are dense, ordered by level,
// then pixel, then brightness, and every other file (names, catalogue numbers, exoplanet hosts) refers to stars by id.
import type { GaiaMeasurement } from './gaia.ts';
import { gaiaPixel, pixelCentre, pixelsNear } from './healpix.ts';
import type { Vec3 } from './vec.ts';

/** Floats per star in the GPU record. */
export const RECORD = 9;
/** Bytes per star in the sources file. */
export const META = 16;
/** Where a star's values come from. */
export const FLAG = {
  /** The star is in HYG v3.8: its names are in catalog.bin and its catalogue numbers in star-numbers.bin. */
  hyg: 1,
  /** Position, motion and parallax are Gaia DR4's, propagated to J2000. */
  gaiaAstrometry: 2,
  /** V and the colour temperature are estimated from Gaia G and BP−RP. */
  gaiaPhotometry: 4,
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
export interface SurveyManifest {
  source: string;
  count: number;
  levels: SurveyLevel[];
}
export const tilePath = (order: number, pixel: number) => `stars/N${order}/${pixel}.bin`;
export const sourcesPath = (order: number, pixel: number) => `sources/N${order}/${pixel}.bin`;

export class StarTile {
  readonly order: number;
  readonly pixel: number;
  readonly first: number;
  readonly count: number;
  /** Bound of every member's direction from the pixel centre, rad. */
  readonly radius: number;
  readonly centre: Vec3;
  records?: Float32Array<ArrayBuffer>;
  /** The rows' identities in Gaia DR4, once fetched (StarSurvey.identify). */
  sources?: DataView;
  /** Holders that need the records kept (the renderer's working set). */
  pins = 0;
  constructor(order: number, [pixel, first, count, radius]: TileEntry) {
    this.order = order;
    this.pixel = pixel;
    this.first = first;
    this.count = count;
    this.radius = radius;
    this.centre = pixelCentre(order, pixel);
  }
  get path() {
    return tilePath(this.order, this.pixel);
  }
  get sourcesPath() {
    return sourcesPath(this.order, this.pixel);
  }
  get resident() {
    return !!this.records;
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
  readonly levels: { readonly order: number; readonly minV: number; readonly maxV: number; readonly tiles: StarTile[] }[];
  /** Every tile, in id order. */
  readonly tiles: StarTile[];
  /** Grows whenever a tile's records arrive. */
  revision = 0;
  /** Grows whenever a tile's sources arrive: stars take their Gaia identities. */
  identifications = 0;
  private readonly pending = new Map<string, { promise: Promise<StarTile>; abort: AbortController; waiters: number }>();
  /** Tiles from least to most recently used. */
  private readonly used = new Set<StarTile>();
  private readonly load: (path: string, signal?: AbortSignal) => Promise<ArrayBuffer>;
  private readonly budget: number;

  /** `budget`: stars kept in unpinned tiles. */
  constructor(manifest: SurveyManifest, load: (path: string, signal?: AbortSignal) => Promise<ArrayBuffer>, budget = 400_000) {
    this.count = manifest.count;
    this.load = load;
    this.budget = budget;
    this.levels = manifest.levels.map((l) => ({
      order: l.order,
      minV: l.minV,
      maxV: l.maxV,
      tiles: l.tiles.map((entry) => new StarTile(l.order, entry)),
    }));
    this.tiles = this.levels.flatMap((l) => l.tiles);
  }

  static async open(load: (path: string, signal?: AbortSignal) => Promise<ArrayBuffer>, budget?: number) {
    const manifest = JSON.parse(new TextDecoder().decode(await load('stars.json'))) as SurveyManifest;
    return new StarSurvey(manifest, load, budget);
  }

  /** The tile's records, fetching them once. A caller's abort only cancels the fetch when no one else waits. */
  fetch(tile: StarTile, signal?: AbortSignal): Promise<StarTile> {
    this.touch(tile);
    if (tile.records) return Promise.resolve(tile);
    return this.shared(tile.path, signal, (bytes) => {
      tile.records = readRecords(bytes, tile.count);
      this.revision++;
      this.touch(tile);
      this.trim(tile);
      return tile;
    });
  }

  /** The tile's sources, fetching them once. */
  identify(tile: StarTile, signal?: AbortSignal): Promise<StarTile> {
    this.touch(tile);
    if (tile.sources) return Promise.resolve(tile);
    return this.shared(tile.sourcesPath, signal, (bytes) => {
      tile.sources = readSources(bytes, tile.count);
      this.identifications++;
      this.touch(tile);
      this.trim(tile);
      return tile;
    });
  }

  /** One fetch of a file for every caller; it is cancelled when the last caller with a signal leaves. */
  private shared(path: string, signal: AbortSignal | undefined, arrive: (bytes: ArrayBuffer) => StarTile): Promise<StarTile> {
    let pending = this.pending.get(path);
    if (!pending) {
      const abort = new AbortController();
      const promise = this.load(path, abort.signal).then(arrive);
      const entry = { promise, abort, waiters: 0 };
      promise.finally(() => this.pending.get(path) === entry && this.pending.delete(path)).catch(() => {});
      this.pending.set(path, (pending = entry));
    }
    // A caller without a signal waits to the end, and so keeps the fetch alive.
    pending.waiters++;
    if (!signal) return pending.promise;
    const entry = pending;
    return new Promise((resolve, reject) => {
      const leave = () => {
        if (--entry.waiters === 0) {
          entry.abort.abort(signal.reason);
          if (this.pending.get(path) === entry) this.pending.delete(path);
        }
        reject(signal.reason);
      };
      if (signal.aborted) return leave();
      signal.addEventListener('abort', leave, { once: true });
      entry.promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', leave));
    });
  }

  /** Marks a tile recently used. */
  touch(tile: StarTile) {
    this.used.delete(tile);
    this.used.add(tile);
  }

  /** Releases the least recently used unpinned tiles beyond the budget, keeping `tile`. */
  private trim(tile: StarTile) {
    const held = (t: StarTile) => !!(t.records || t.sources) && !t.pins;
    let kept = 0;
    for (const t of this.used) if (held(t)) kept += t.count;
    for (const t of this.used) {
      if (kept <= this.budget) break;
      if (!held(t) || t === tile) continue;
      kept -= t.count;
      t.records = t.sources = undefined;
      this.used.delete(t);
    }
  }

  /** The tile holding a star id. */
  locate(id: number): StarTile | undefined {
    if (!(id >= 0 && id < this.count)) return undefined;
    let lo = 0,
      hi = this.tiles.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1;
      if (this.tiles[mid]!.first <= id) lo = mid;
      else hi = mid - 1;
    }
    return this.tiles[lo];
  }

  /** The record of a star whose tile is resident. */
  record(id: number): Float32Array | undefined {
    const tile = this.locate(id);
    if (!tile?.records) return undefined;
    const o = (id - tile.first) * RECORD;
    return tile.records.subarray(o, o + RECORD);
  }
  /** Whether a star's sources are resident: its measurement and flags are then known. */
  identified(id: number): boolean {
    return !!this.locate(id)?.sources;
  }
  measurement(id: number): GaiaMeasurement | undefined {
    const tile = this.locate(id);
    return tile?.sources && measurementAt(tile.sources, id - tile.first);
  }
  flags(id: number): number {
    const tile = this.locate(id);
    return tile?.sources ? flagsAt(tile.sources, id - tile.first) : 0;
  }

  /** Fetches the records of a star id's tile. */
  async ensure(id: number) {
    const tile = this.locate(id);
    if (!tile) throw Error('No star ' + id);
    return this.fetch(tile);
  }
  /** Fetches the sources of a star id's tile. */
  async ensureSources(id: number) {
    const tile = this.locate(id);
    if (!tile) throw Error('No star ' + id);
    return this.identify(tile);
  }

  /**
   * The id of a Gaia DR4 source. Its source_id names its level-12 HEALPix pixel; each level's tiles within 0.002 rad
   * of that pixel (its 0.9′ size and the proper motion between J2016 and J2000 of any survey star) are searched;
   * only their sources are fetched.
   */
  async find(source: bigint): Promise<number | undefined> {
    for (const tile of this.near(source)) {
      const { sources } = await this.identify(tile);
      const row = rowOf(sources!, tile.count, source);
      if (row >= 0) return tile.first + row;
    }
    return undefined;
  }
  /** The id of a Gaia DR4 source among the tiles whose sources are resident, without fetching. */
  findResident(source: bigint): number | undefined {
    for (const tile of this.near(source)) {
      const row = tile.sources ? rowOf(tile.sources, tile.count, source) : -1;
      if (row >= 0) return tile.first + row;
    }
    return undefined;
  }
  /** The tiles that may hold a source, brightest level first. */
  private *near(source: bigint) {
    const u = pixelCentre(12, gaiaPixel(source));
    for (const level of this.levels)
      for (const pixel of pixelsNear(level.order, u, 0.002)) {
        const tile = tileAt(level.tiles, pixel);
        if (tile) yield tile;
      }
  }
}

/** The tile of a pixel in a level's tiles (sorted by pixel). */
function tileAt(tiles: readonly StarTile[], pixel: number): StarTile | undefined {
  let lo = 0, hi = tiles.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (tiles[mid]!.pixel < pixel) lo = mid + 1;
    else hi = mid;
  }
  return tiles[lo]?.pixel === pixel ? tiles[lo] : undefined;
}
const rowOf = (sources: DataView, count: number, source: bigint) => {
  for (let row = 0; row < count; row++) if (sourceIdAt(sources, row) === source) return row;
  return -1;
};
