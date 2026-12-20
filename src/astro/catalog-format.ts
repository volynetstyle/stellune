// The format of the compiled catalogue, shared by its compiler (tools/build-catalog.mts) and its reader
// (src/astro/catalog.ts, src/astro/atlas.ts): what the numbers in catalog.bin and atlas.bin mean. Nothing here depends
// on the app, so the compiler loads only this.
import type { PlanetName } from './bodies.ts';

export type ObjectId = number;
/** No object (a relation whose designation names nothing in the catalogue). */
export const NONE = 0xffffffff;
/** What an entry is. */
export const ENTRY = { body: 0, constellation: 1, deep: 2, host: 3 } as const;
/** What a survey star with a catalogue row has. */
export const STAR_FLAG = { titled: 1, variable: 2, proper: 4, host: 8 } as const;
export type Body = 'sun' | 'moon' | PlanetName;
/** The first entries, in this order: the Sun, the Moon, then src/astro/bodies.ts's PLANETS. */
export const BODIES: readonly Body[] = [
  'sun',
  'moon',
  'mercury',
  'venus',
  'mars',
  'jupiter',
  'saturn',
  'uranus',
  'neptune',
];
export const BODY_NAMES = BODIES.map((b) => b[0]!.toUpperCase() + b.slice(1));
export const BODY_TYPES = BODIES.map((b) => (b === 'sun' ? 'Star' : b === 'moon' ? 'Natural satellite' : 'Planet'));
/** HEALPix order of the atlas buckets: pixels about 7° across. */
export const ATLAS_ORDER = 3;
export type Layer = 'deep' | 'hosts' | 'figures' | 'lines' | 'bounds';

export interface CatalogMeta {
  /** Stars in the survey: the first entry's id. */
  stars: number;
  types: string[];
  /** Proper-name survey stars with V < 2. Older packs omit this list. */
  labelStarIds?: number[];
}
export interface AtlasMeta {
  order: number;
}
