// The whole of Gaia DR4, read from the archive of ESA as a view needs it: 2,000,033,276 sources, where our own files (survey.ts)
// end at G 11.5. ESA keeps gaia_source as Parquet files on a CDN that lets any page read a range of bytes. The rows go by
// source_id, which begins with the source's HEALPix pixel, and come in pages of 20,000, so a narrow field is in a few pages of 1 MB.
// Where the pages lie is in archive.json and archive/{pixel}.bin, made by tools/build-archive.mts.
//
// A source has an id like any object: ARCHIVE_FIRST plus its row in the whole catalogue.
import { parseJson, type ReadAsset } from '../asset.ts';
import { root } from '../roots.ts';
import { SharedReads } from '../shared.ts';
import { pixelRadius, pixels, pixelsNear } from './healpix.ts';
import { gunzip } from './packed.ts';
import type { Vec3 } from './vec.ts';

/** The survey's stars and the entries of the catalogue have the ids below. Those above end under 2³¹. */
export const ARCHIVE_FIRST = 2 ** 23;
/** The columns that are read, in this order. */
export const COLUMNS = [
  'source_id',
  'ra',
  'dec',
  'parallax',
  'pmra',
  'pmdec',
  'phot_g_mean_mag',
  'bp_rp',
  'radial_velocity',
] as const;
/** The survey has every source brighter than this in G. */
export const SURVEY_G = 11.5;
/** V of a row that shows nothing: its star is in the survey, or Gaia has no G of it. */
export const HIDDEN_V = 99;
/** The light of a page by V: bins of half a magnitude from FAINT_FROM on, in stars of V = 10. */
export const FAINT_FROM = 6,
  FAINT_STEP = 0.5,
  FAINT_BINS = 40;
/** A page as a star tile (survey.ts), made by readArchivePage. */
export interface ArchivePage {
  /** As a tile's stars file. The rows are those of the page. */
  readonly records: Float32Array<ArrayBuffer>;
  /** As a tile's sources file. */
  readonly sources: ArrayBuffer;
  readonly light: Float64Array<ArrayBuffer>;
}

/** HEALPix order of the parts of the index. */
export const PART_ORDER = 2;

export interface ArchiveManifest {
  source: string;
  license: string;
  address: string;
  rows: number;
  /** region/sector/part of each file. */
  files: string[];
  /** By pixel of PART_ORDER: its pages, the first row of the first, and the bytes and SHA-256 prefix of its file. */
  parts: [pages: number, firstRow: number, bytes: number, sha256: string][];
}
export function pathOf(file: string) {
  const [region, sector, part] = file.split('/');
  return `data/region=${region}/sector_${sector}/GaiaSource_${region}_${sector}_${part}.parquet`;
}

/** Of a page: source_id of its first source (low and high half), row of that in the catalogue, file, rows, then each column's place. */
const HEAD = 5,
  WORDS = HEAD + 2 * COLUMNS.length;
/** A part before it is packed: the columns one after another, places as the gap to the page before, so that it packs well. */
export function partWords(
  pages: readonly { first: bigint; row: number; file: number; rows: number; at: readonly [number, number][] }[],
): Uint32Array<ArrayBuffer> {
  const n = pages.length,
    words = new Uint32Array(n * WORDS);
  for (const [k, page] of pages.entries()) {
    const own = [Number(page.first & 0xffffffffn), Number(page.first >> 32n), page.row, page.file, page.rows];
    for (const [c, [offset, size]] of page.at.entries()) {
      const last = k ? pages[k - 1]!.at[c]! : [0, 0];
      own.push((offset - last[0]! - last[1]!) >>> 0, size);
    }
    if (own.length !== WORDS) throw new Error('A page lacks a column');
    for (const [w, value] of own.entries()) words[w * n + k] = value;
  }
  return words;
}

/** Bytes of a file in the archive. */
export type ReadRange = (url: string, from: number, size: number, signal?: AbortSignal) => Promise<ArrayBuffer>;
/** readArchivePage (archivePage.ts), on some thread. */
export type DecodePage = (
  pages: ArrayBuffer[],
  rows: number,
  first: bigint,
  known: ReadonlySet<bigint>,
  signal?: AbortSignal,
) => Promise<ArchivePage>;

/** One page: where it lies, and the pixels of order 12 of its first source and of the next page's. */
export interface PagePlace {
  readonly first: bigint;
  readonly row: number;
  readonly rows: number;
  readonly from: number;
  readonly to: number;
  readonly url: string;
  readonly at: readonly (readonly [offset: number, size: number])[];
}

export class Archive {
  private manifest?: ArchiveManifest;
  private readonly parts = new Map<number, PagePlace[]>();
  private readonly pending = new SharedReads<void>();
  /** Until when a part that failed is not asked for again. */
  private readonly rests = new Map<string, number>();
  /** Grows whenever more of the index is here. */
  revision = 0;
  /** Whether the last near() is waiting for the index. */
  awaits = false;

  private readonly read: ReadAsset;
  private readonly range: ReadRange;
  private readonly decode: DecodePage;

  constructor(read: ReadAsset, range: ReadRange, decode: DecodePage) {
    this.read = read;
    this.range = range;
    this.decode = decode;
  }

  private async open() {
    if (this.manifest) return;
    await this.pending.read('manifest', undefined, async () => {
      this.manifest = parseJson<ArchiveManifest>(await this.read(root('data/sky/archive.json')));
      if (this.manifest.parts.length !== pixels(PART_ORDER))
        throw new Error('The index of the archive has other parts');
    });
  }

  /** The pages of a part of the sky, reading its index once. */
  async part(pixel: number): Promise<readonly PagePlace[]> {
    await this.open();
    const here = this.parts.get(pixel);
    if (here) return here;
    await this.pending.read(String(pixel), undefined, async () => {
      const { parts, files, address } = this.manifest!,
        [n, , bytes, sha256] = parts[pixel]!;
      const packed = await this.read({ id: `data/sky/archive/${pixel}.bin`, bytes, sha256 }),
        words = new Uint32Array(await gunzip(packed));
      if (words.length !== n * WORDS) throw new Error('The index of the archive has another length');
      const place = COLUMNS.map(() => 0),
        end = (pixel + 1) * 4 ** (12 - PART_ORDER) - 1;
      this.parts.set(
        pixel,
        Array.from({ length: n }, (_, k) => {
          const word = (w: number) => words[w * n + k]!;
          return {
            first: (BigInt(word(1)) << 32n) | BigInt(word(0)),
            from: word(1) >>> 3,
            to: k + 1 < n ? words[n + k + 1]! >>> 3 : end,
            row: word(2),
            url: address + pathOf(files[word(3)]!),
            rows: word(4),
            at: COLUMNS.map((_, c) => {
              const offset = (place[c]! + word(HEAD + 2 * c)) >>> 0,
                size = word(HEAD + 2 * c + 1);
              place[c] = offset + size;
              return [offset, size] as const;
            }),
          };
        }),
      );
      this.revision++;
    });
    return this.parts.get(pixel)!;
  }

  /** The part if it is here. Else it is sent for, and `revision` tells when it has come. */
  private seek(pixel: number) {
    const here = this.parts.get(pixel);
    if (!here && performance.now() >= (this.rests.get(String(pixel)) ?? 0)) {
      this.rests.set(String(pixel), Infinity);
      this.part(pixel).then(
        () => this.rests.delete(String(pixel)),
        (error: Error) => {
          this.rests.set(String(pixel), performance.now() + 30_000);
          console.warn(error.message);
        },
      );
    }
    return here;
  }

  /** The pages that a cap of the sky (radians) reaches into, if there are not more than `most` and their index is here. */
  near(u: Vec3, radius: number, most: number): PagePlace[] | undefined {
    // Pixels an eighth of the cap across: what they add around it is little.
    let order = PART_ORDER;
    while (order < 12 && pixelRadius(order) > radius / 8) order++;
    const found = new Map<number, PagePlace>(),
      deeper = 4 ** (12 - order);
    let missing = false;
    this.awaits = false;
    for (const pixel of pixelsNear(order, u, radius)) {
      const part = this.seek(Math.floor(pixel / 4 ** (order - PART_ORDER)));
      if (!part) {
        missing = true;
        // One that failed rests for a while.
        this.awaits ||= this.rests.get(String(Math.floor(pixel / 4 ** (order - PART_ORDER)))) === Infinity;
        continue;
      }
      const from = pixel * deeper,
        to = from + deeper - 1;
      let lo = 0,
        hi = part.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (part[mid]!.to < from) lo = mid + 1;
        else hi = mid;
      }
      for (; lo < part.length && part[lo]!.from <= to; lo++)
        if (part[lo]!.to >= from) found.set(part[lo]!.row, part[lo]!);
      if (found.size > most) return undefined;
    }
    return missing ? undefined : [...found.values()];
  }

  /** The page where this source would be. */
  async holding(source: bigint): Promise<PagePlace | undefined> {
    const part = await this.part(Number(source >> 35n) >> (2 * (12 - PART_ORDER)));
    return part.findLast((page) => page.first <= source);
  }
  /** The page of a row of the catalogue. */
  async at(row: number): Promise<PagePlace | undefined> {
    await this.open();
    const { parts, rows } = this.manifest!;
    if (!(row >= 0 && row < rows)) return undefined;
    const part = await this.part(parts.findLastIndex(([, first]) => first <= row));
    return part.findLast((page) => page.row <= row);
  }

  async load(page: PagePlace, known: ReadonlySet<bigint>, signal?: AbortSignal): Promise<ArchivePage> {
    const bytes = await Promise.all(page.at.map(([from, size]) => this.range(page.url, from, size, signal)));
    signal?.throwIfAborted();
    return this.decode(bytes, page.rows, page.first, known, signal);
  }
}
