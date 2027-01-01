// The objects of the sky, by id. An object is a number: the survey's stars are [0, stars) (src/astro/survey.ts), the
// other sources of Gaia DR4 are those from ARCHIVE_FIRST on (src/astro/archive.ts), and every other object is an entry between: the Sun, the Moon and the planets, the constellations, the deep-sky
// objects and the exoplanet hosts fainter than the survey. Only the space station, STATION, is in no file of them. What each is, is called and relates to is in packed
// columns compiled offline (tools/build-catalog.mts); relations are id ranges. What arrives later joins as it does: the
// HIP, HD and HR numbers, the atlas geometry (src/astro/atlas.ts), a star's tile and its Gaia DR4 identity. Every
// operation is a function of the catalogue and an id: however an object is reached (search, a designation, a tap on its
// point, a relation, a Gaia source_id), it is the same id.
import type { ReadAsset } from '../asset.ts';
import { root } from '../roots.ts';
import { AU_KM } from './apparent.ts';
import {
  BODIES,
  ENTRY,
  STAR_FLAG,
  type AtlasMeta,
  type Body,
  type CatalogMeta,
  type Layer,
  type ObjectId,
} from './catalog-format.ts';
import { constellationAt, readAtlas, type Atlas } from './atlas.ts';
import { ARCHIVE_FIRST } from './archive.ts';
import { canonical, gaiaSourceId, numbered } from './designations.ts';
import type { GaiaMeasurement } from './gaia.ts';
import { gunzip, readPacked, type Packed } from './packed.ts';
import { starDirection, type ObservedBody, type Sky } from './sky.ts';
import { numberDesignations, readNumbers, starByNumber, type StarNumbers } from './stars.ts';
import { FLAG, RECORD, type StarSurvey } from './survey.ts';
import type { Vec3 } from './vec.ts';

export {
  ATLAS_ORDER,
  BODIES,
  BODY_NAMES,
  BODY_TYPES,
  ENTRY,
  NONE,
  STAR_FLAG,
  type AtlasMeta,
  type Body,
  type CatalogMeta,
  type Layer,
  type ObjectId,
} from './catalog-format.ts';

export interface Catalog {
  readonly survey: StarSurvey;
  readonly read: ReadAsset;
  /** The first entry's id. */
  readonly stars: number;
  readonly strings: readonly string[];
  readonly types: readonly string[];
  readonly labelStarIds?: readonly ObjectId[];
  readonly entryKind: Uint8Array;
  readonly entryType: Uint8Array;
  readonly entryDirection: Float64Array;
  readonly entryV: Float64Array;
  readonly entryShape: Float64Array;
  readonly entryStart: Uint32Array;
  readonly entryDesignations: Uint32Array;
  readonly relatedStart: Uint32Array;
  readonly relatedName: Uint32Array;
  readonly relatedTarget: Uint32Array;
  readonly starId: Uint32Array;
  readonly starFlags: Uint8Array;
  readonly starStart: Uint32Array;
  readonly starDesignations: Uint32Array;
  readonly starSystem: Int32Array;
  readonly systemLabel: Uint32Array;
  readonly systemStart: Uint32Array;
  readonly systemMembers: Uint32Array;
  readonly hostObject: Uint32Array;
  readonly hostName: Uint32Array;
  readonly hostDistance: Float64Array;
  readonly planetStart: Uint32Array;
  readonly planetName: Uint32Array;
  readonly planetPeriod: Float64Array;
  readonly searchStart: Uint32Array;
  readonly searchKeys: Uint32Array;
  readonly searchTarget: Uint32Array;
  /** Joined when fetched (loadNumbers, loadAtlas). */
  numbers?: StarNumbers;
  atlas?: Atlas;
  /** Grows whenever names, designations or layers may have changed. */
  revision: number;
  readonly loading: { numbers?: Promise<void>; atlas?: Promise<void> };
}

/** The catalogue (public/data/sky/catalog.bin) over its survey. */
export function catalogFrom(survey: StarSurvey, read: ReadAsset, p: Packed<CatalogMeta>): Catalog {
  if (p.meta.stars !== survey.count)
    throw Error(`catalog.bin is for ${p.meta.stars} stars, the survey has ${survey.count}`);
  return {
    survey,
    read,
    stars: p.meta.stars,
    strings: p.strings,
    types: p.meta.types,
    labelStarIds: p.meta.labelStarIds,
    entryKind: p.column('entry.kind', 'u8'),
    entryType: p.column('entry.type', 'u8'),
    entryDirection: p.column('entry.direction', 'f64'),
    entryV: p.column('entry.v', 'f64'),
    entryShape: p.column('entry.shape', 'f64'),
    entryStart: p.column('entry.start', 'u32'),
    entryDesignations: p.column('entry.designations', 'u32'),
    relatedStart: p.column('related.start', 'u32'),
    relatedName: p.column('related.name', 'u32'),
    relatedTarget: p.column('related.target', 'u32'),
    starId: p.column('star.id', 'u32'),
    starFlags: p.column('star.flags', 'u8'),
    starStart: p.column('star.start', 'u32'),
    starDesignations: p.column('star.designations', 'u32'),
    starSystem: p.column('star.system', 'i32'),
    systemLabel: p.column('system.label', 'u32'),
    systemStart: p.column('system.start', 'u32'),
    systemMembers: p.column('system.members', 'u32'),
    hostObject: p.column('host.object', 'u32'),
    hostName: p.column('host.name', 'u32'),
    hostDistance: p.column('host.distance', 'f64'),
    planetStart: p.column('planet.start', 'u32'),
    planetName: p.column('planet.name', 'u32'),
    planetPeriod: p.column('planet.period', 'f64'),
    searchStart: p.column('search.start', 'u32'),
    searchKeys: p.column('search.keys', 'u32'),
    searchTarget: p.column('search.target', 'u32'),
    revision: 0,
    loading: {},
  };
}

/** Fetches a part once; a failed fetch can be retried. */
function once(c: Catalog, part: 'numbers' | 'atlas', fetch: () => Promise<void>): Promise<void> {
  let pending = c.loading[part];
  if (!pending) {
    pending = fetch().then(() => void c.revision++);
    pending.catch(() => (c.loading[part] = undefined));
    c.loading[part] = pending;
  }
  return pending;
}
/** The HIP, HD and HR numbers (public/data/sky/star-numbers.bin). */
export const loadNumbers = (c: Catalog) =>
  once(c, 'numbers', async () => void (c.numbers = readNumbers(await c.read(root('data/sky/star-numbers.bin')))));
/** The atlas layers and the constellation boundaries (public/data/sky/atlas.bin). */
export const loadAtlas = (c: Catalog) =>
  once(c, 'atlas', async () => {
    const [atlas, hyg, gaia] = await Promise.all([
      c.read(root('data/sky/atlas.bin')),
      c.read(root('data/sky/hosts-hyg.bin')),
      c.read(root('data/sky/hosts-gaia.bin')),
    ]);
    const packed = readPacked<AtlasMeta>(await gunzip(atlas));
    c.atlas = readAtlas(packed, c.stars, c.entryDirection, {
      hyg: new Float32Array(hyg),
      gaia: new Float32Array(gaia),
      first: c.survey.gaia,
    });
  });

// ---------------------------------------------------------------- what an id is

/** The row of an id in a sorted column, or −1. */
function rowOf(column: Uint32Array, id: number) {
  let lo = 0,
    hi = column.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (column[mid]! < id) lo = mid + 1;
    else hi = mid;
  }
  return column[lo] === id ? lo : -1;
}
export const isStar = (c: Catalog, id: ObjectId) => id < c.stars || id >= ARCHIVE_FIRST;
/** The body an id is, if it is one. */
export function bodyOf(c: Catalog, id: ObjectId): Body | undefined {
  const k = id - c.stars;
  return k >= 0 && c.entryKind[k] === ENTRY.body ? BODIES[k] : undefined;
}
/** The id of a body. */
export const bodyId = (c: Catalog, body: Body): ObjectId => c.stars + BODIES.indexOf(body);
/** Every body's id: the Sun, the Moon, the planets. */
export const bodyIds = (c: Catalog): ObjectId[] => BODIES.map((_, k) => c.stars + k);

/** The International Space Station: no entry of the catalogue, for only the sky of the moment has it (Sky.station). */
export const STATION: ObjectId = ARCHIVE_FIRST - 1;
const STATION_NAMES = ['International Space Station', 'ISS', 'Zarya', 'NORAD 25544'],
  STATION_KEYS = [...STATION_NAMES, '25544', 'Space Station'].map(canonical);

const starRow = (c: Catalog, id: ObjectId) => rowOf(c.starId, id);
const starFlags = (c: Catalog, id: ObjectId) => {
  const row = starRow(c, id);
  return row < 0 ? 0 : c.starFlags[row]!;
};
/** A star's designations from its catalogue row and its planetary systems (not its numbers or Gaia identity). */
function starDesignations(c: Catalog, id: ObjectId): string[] {
  const row = starRow(c, id);
  if (row < 0) return [];
  const out: string[] = [];
  for (let k = c.starStart[row]!; k < c.starStart[row + 1]!; k++) out.push(c.strings[c.starDesignations[k]!]!);
  return out;
}
const hostRow = (c: Catalog, id: ObjectId) => rowOf(c.hostObject, id);
/** What Gaia DR4 measured, once the star's sources are resident. */
export const gaia = (c: Catalog, id: ObjectId): GaiaMeasurement | undefined =>
  isStar(c, id) ? c.survey.measurement(id) : undefined;
const gaiaName = (id: bigint) => 'Gaia DR4 ' + id;

/** The preferred name; a catalogue designation when it has none. */
export function objectName(c: Catalog, id: ObjectId): string {
  if (id === STATION) return STATION_NAMES[0]!;
  if (!isStar(c, id)) return c.strings[c.entryDesignations[c.entryStart[id - c.stars]!]!]!;
  const flags = starFlags(c, id);
  const own = flags & STAR_FLAG.titled ? starDesignations(c, id)[0] : undefined;
  // A star without a traditional name goes by its planetary system, then by any designation it has.
  const host = flags & STAR_FLAG.host ? c.strings[c.hostName[hostRow(c, id)]!] : undefined;
  const g = gaia(c, id);
  return (
    own ??
    host ??
    starDesignations(c, id)[0] ??
    (c.numbers && numberDesignations(c.numbers, id)[0]) ??
    (g ? gaiaName(g.id) : 'Star ' + (id + 1))
  );
}

/** Classification, e.g. "Star", "Variable star", "Globular cluster". */
export function objectType(c: Catalog, id: ObjectId): string {
  if (id === STATION) return 'Space station';
  if (!isStar(c, id)) return c.types[c.entryType[id - c.stars]!]!;
  // Among the faint ones are galaxies and quasars.
  if (id >= ARCHIVE_FIRST) return 'Gaia source';
  return starFlags(c, id) & STAR_FLAG.variable ? 'Variable star' : 'Star';
}

/** Every designation in every catalogue: a star's own, its systems', its numbers, then its Gaia identity. */
export function designations(c: Catalog, id: ObjectId): string[] {
  if (id === STATION) return STATION_NAMES;
  if (!isStar(c, id)) {
    const k = id - c.stars,
      out: string[] = [];
    for (let j = c.entryStart[k]!; j < c.entryStart[k + 1]!; j++) out.push(c.strings[c.entryDesignations[j]!]!);
    return out;
  }
  const out = starDesignations(c, id);
  const keys = new Set(out.map(canonical));
  const g = gaia(c, id);
  for (const d of [...(c.numbers ? numberDesignations(c.numbers, id) : []), ...(g ? [gaiaName(g.id)] : [])]) {
    const key = canonical(d);
    if (!keys.has(key)) {
      keys.add(key);
      out.push(d);
    }
  }
  return out;
}

/** The atlas layer that marks an object. */
export function layerOf(c: Catalog, id: ObjectId): Layer | undefined {
  if (isStar(c, id)) return starFlags(c, id) & STAR_FLAG.host ? 'hosts' : undefined;
  const kind = c.entryKind[id - c.stars];
  return kind === ENTRY.deep
    ? 'deep'
    : kind === ENTRY.constellation
      ? 'figures'
      : kind === ENTRY.host
        ? 'hosts'
        : undefined;
}

/** A star's record (9 floats: direction, motion, parallax, V, Teff), while its tile is resident. */
export const record = (c: Catalog, id: ObjectId) => (isStar(c, id) ? c.survey.record(id) : undefined);

/** The J2000 ICRS direction of an object with a fixed place; a star's while its tile is resident. */
export function position(c: Catalog, id: ObjectId): Vec3 | undefined {
  if (id === STATION) return undefined;
  if (isStar(c, id)) {
    const r = c.survey.record(id);
    return r && [r[0]!, r[1]!, r[2]!];
  }
  const k = id - c.stars;
  if (c.entryKind[k] === ENTRY.body) return undefined;
  return [c.entryDirection[3 * k]!, c.entryDirection[3 * k + 1]!, c.entryDirection[3 * k + 2]!];
}

const ZERO: Vec3 = [0, 0, 0];
/** A star's direction and motion, read from its record for starDirection, which keeps neither. */
const U: Vec3 = [0, 0, 0],
  MOTION: Vec3 = [0, 0, 0];
/** Apparent airless ENU direction in this sky; a star's while its tile is resident, the space station's while its way is known. */
export function direction(c: Catalog, sky: Sky, id: ObjectId): Vec3 | undefined {
  if (id === STATION) return sky.station?.direction;
  const k = id - c.stars;
  if (isStar(c, id)) {
    const tile = c.survey.locate(id);
    if (tile === undefined) return undefined;
    const r = c.survey.records[tile];
    if (!r) return undefined;
    const o = (id - c.survey.first[tile]!) * RECORD;
    U[0] = r[o]!;
    U[1] = r[o + 1]!;
    U[2] = r[o + 2]!;
    MOTION[0] = r[o + 3]!;
    MOTION[1] = r[o + 4]!;
    MOTION[2] = r[o + 5]!;
    return starDirection(sky, U, MOTION, r[o + 6]!);
  }
  if (c.entryKind[k] !== ENTRY.body) {
    U[0] = c.entryDirection[3 * k]!;
    U[1] = c.entryDirection[3 * k + 1]!;
    U[2] = c.entryDirection[3 * k + 2]!;
    return starDirection(sky, U, ZERO, 0);
  }
  return k === 0 ? sky.sun.direction : k === 1 ? sky.moon.direction : sky.planets[k - 2]!.direction;
}

/** A body of the Solar System as this sky has it; undefined for anything else. */
export function observedBody(c: Catalog, sky: Sky, id: ObjectId): ObservedBody | undefined {
  const body = bodyOf(c, id);
  return body && (body === 'sun' ? sky.sun : body === 'moon' ? sky.moon : sky.planets[BODIES.indexOf(body) - 2]);
}

/** V of the Sun at 1 AU (Willmer 2018, ApJS 236, 47). */
const SUN_V = -26.76;
/** V magnitude, at the instant of `sky` for a body; undefined when unknown (a star's until its tile is resident). The space
 *  station's is an estimate. */
export function magnitude(c: Catalog, id: ObjectId, sky?: Sky): number | undefined {
  if (id === STATION) return sky?.station?.magnitude;
  if (isStar(c, id)) return c.survey.magnitude(id);
  const body = bodyOf(c, id);
  if (!body) {
    const v = c.entryV[id - c.stars]!;
    return Number.isNaN(v) ? undefined : v;
  }
  if (!sky || body === 'moon') return undefined;
  if (body === 'sun') return SUN_V + 5 * Math.log10(sky.sun.distanceKm / AU_KM);
  return sky.planets[BODIES.indexOf(body) - 2]!.magnitude;
}

/** Apparent extent of a nebula, cluster or galaxy: axes in arcminutes, position angle east of north in degrees. */
export function shape(c: Catalog, id: ObjectId): { major: number; minor: number; pa?: number } | undefined {
  if (isStar(c, id) || id === STATION) return undefined;
  const k = id - c.stars,
    major = c.entryShape[3 * k]!;
  if (Number.isNaN(major)) return undefined;
  const pa = c.entryShape[3 * k + 2]!;
  return { major, minor: c.entryShape[3 * k + 1]!, pa: Number.isNaN(pa) ? undefined : pa };
}

/** Whether the GCVS lists a star as variable. */
export const variable = (c: Catalog, id: ObjectId) => !!(starFlags(c, id) & STAR_FLAG.variable);

/** Distance in parsecs from a source other than the parallax (the exoplanet archive). */
export function distance(c: Catalog, id: ObjectId): number | undefined {
  const row = hostRow(c, id);
  const pc = row < 0 ? NaN : c.hostDistance[row]!;
  return Number.isNaN(pc) ? undefined : pc;
}

/** The planets of a host: name and orbital period in days (NaN: unknown). */
export function planets(c: Catalog, id: ObjectId): [string, number][] {
  const row = hostRow(c, id),
    out: [string, number][] = [];
  if (row >= 0)
    for (let k = c.planetStart[row]!; k < c.planetStart[row + 1]!; k++)
      out.push([c.strings[c.planetName[k]!]!, c.planetPeriod[k]!]);
  return out;
}

export interface Relation {
  /** component: another star of the same multiple system; related: a neighbour. */
  readonly kind: 'component' | 'related';
  readonly name: string;
  readonly detail?: string;
  /** NONE when the designation names nothing in the catalogue. */
  readonly target: ObjectId;
}
/** The other objects an object leads to. */
export function relations(c: Catalog, id: ObjectId): Relation[] {
  const out: Relation[] = [];
  if (id === STATION) return out;
  if (isStar(c, id)) {
    const row = starRow(c, id),
      system = row < 0 ? -1 : c.starSystem[row]!;
    if (system < 0) return out;
    const label = c.strings[c.systemLabel[system]!]!;
    for (let k = c.systemStart[system]!; k < c.systemStart[system + 1]!; k++) {
      const m = c.systemMembers[k]!;
      if (m !== id) out.push({ kind: 'component', name: starDesignations(c, m)[0] ?? label, detail: label, target: m });
    }
    return out;
  }
  const k = id - c.stars;
  for (let j = c.relatedStart[k]!; j < c.relatedStart[k + 1]!; j++)
    out.push({ kind: 'related', name: c.strings[c.relatedName[j]!]!, target: c.relatedTarget[j]! });
  return out;
}

/** Where a star's values come from, once its sources are resident. */
export function provenance(c: Catalog, id: ObjectId): string | undefined {
  if (!isStar(c, id) || !c.survey.identified(id)) return undefined;
  const flags = c.survey.flags(id);
  const brightness =
    flags & FLAG.gaiaSpectrum ? ', V from its spectrum' : flags & FLAG.gaiaPhotometry ? ', V from G and BP−RP' : '';
  return flags & FLAG.gaiaAstrometry ? 'Gaia DR4' + brightness : 'HYG v3.8';
}

// ---------------------------------------------------------------- finding objects

/**
 * What has exactly this designation, without fetching anything: objects by key, stars by catalogue number and by
 * resident Gaia identity.
 */
export function lookup(c: Catalog, text: string): ObjectId[] {
  const key = canonical(text);
  if (!key) return [];
  const found = new Set<ObjectId>();
  if (STATION_KEYS.includes(key)) found.add(STATION);
  const { searchStart: start, searchKeys: keys, searchTarget: target, strings } = c;
  for (let e = 0; e < target.length; e++)
    for (let k = start[e]!; k < start[e + 1]!; k++)
      if (strings[keys[k]!] === key) {
        found.add(target[e]!);
        break;
      }
  const n = numbered(key);
  const i = n && c.numbers ? starByNumber(c.numbers, ...n) : undefined;
  if (i !== undefined) found.add(i);
  const source = gaiaSourceId(key);
  const star = source === undefined ? undefined : c.survey.findResident(source);
  if (star !== undefined) found.add(star);
  return [...found];
}

/** Up to `limit` objects whose designations equal, start with or contain the query, in that order. */
export function search(c: Catalog, text: string, limit: number): ObjectId[] {
  const q = canonical(text);
  const exact = new Set(lookup(c, text));
  const prefix = new Set<ObjectId>(),
    partial = new Set<ObjectId>();
  if (q.length > 1 && STATION_KEYS.some((key) => key.startsWith(q))) prefix.add(STATION);
  const { searchStart: start, searchKeys: keys, searchTarget: target, strings } = c;
  for (let e = 0; e < target.length; e++) {
    if (exact.size >= limit) break;
    let equal = false,
      starts = false,
      contains = false;
    for (let k = start[e]!; k < start[e + 1]!; k++) {
      const key = strings[keys[k]!]!;
      equal ||= key === q;
      starts ||= key.startsWith(q);
      contains ||= key.includes(q);
    }
    if (equal) exact.add(target[e]!);
    else if (prefix.size < limit && starts) prefix.add(target[e]!);
    else if (q && partial.size < limit && contains) partial.add(target[e]!);
    if (!q && prefix.size >= limit) break;
  }
  return [...new Set([...exact, ...prefix, ...partial])].slice(0, limit);
}

/** Fetches what an object needs to be shown: a star's tile and its sources. */
export async function ensure(c: Catalog, id: ObjectId): Promise<void> {
  if (isStar(c, id)) await Promise.all([c.survey.ensure(id), c.survey.ensureSources(id)]);
}

/** The object with this designation in any catalogue, its tile and sources fetched; Gaia DR4 ids are looked up too, until
 *  `signal` ends that. */
export async function resolve(c: Catalog, text: string, signal?: AbortSignal): Promise<ObjectId | undefined> {
  let found: ObjectId | undefined = lookup(c, text)[0];
  if (found === undefined && numbered(canonical(text))) {
    await loadNumbers(c);
    found = lookup(c, text)[0];
  }
  if (found === undefined) {
    const source = gaiaSourceId(canonical(text));
    found = source === undefined ? undefined : await c.survey.find(source, signal);
  }
  if (found !== undefined) await ensure(c, found);
  return found;
}

/** Fetches what the info panel shows: the star's sources, the catalogue numbers and the constellation boundaries. */
export async function enrich(c: Catalog, id: ObjectId) {
  await Promise.all([
    isStar(c, id) ? c.survey.ensureSources(id).catch(() => {}) : undefined,
    loadNumbers(c).catch(() => {}),
    loadAtlas(c).catch(() => {}),
  ]);
}

/** The constellation an object lies in, once the boundaries are loaded. */
export function region(c: Catalog, id: ObjectId): string | undefined {
  const k = id - c.stars;
  if (!c.atlas || (!isStar(c, id) && (c.entryKind[k] === ENTRY.body || c.entryKind[k] === ENTRY.constellation)))
    return undefined;
  const u = position(c, id);
  if (!u) return undefined;
  const at = constellationAt(c.atlas, u);
  return at === undefined ? undefined : objectName(c, at);
}
