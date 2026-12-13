// The registry: every catalogue Stellune carries, read into SkyObjects (objects.ts) so that one physical object is
// one instance however it is reached: by search under any designation, by a tap on its point, through the atlas
// layers, or as the relation of another object. Stars are the survey's (survey.ts), one id each; cross-identifications
// are made at build time and are exact (a star id, a Gaia source_id); names only find objects, they never merge them.
import { Atlas, constellation, vector, type Figure } from './atlas.ts';
import { PLANETS } from './bodies.ts';
import { canonical, gaiaSourceId, numbered } from './designations.ts';
import { fixed, recordPosition, type Relation, type SkyObject } from './objects.ts';
import type { StarIdentities } from './stars.ts';
import { FLAG, type StarSurvey, type StarTile } from './survey.ts';

/** [name, designations, RA°, Dec°, type, V, major′, minor′, PA°, related designations] (tools/build-atlas.mts). */
export type DeepSky = [
  string,
  string[],
  number,
  number,
  string,
  number | null,
  number | null,
  number | null,
  number | null,
  string[] | null,
];
/** [host, star id, RA°, Dec°, V, pc, [[planet, period d]]] (tools/build-atlas.mts); no star id beyond the survey. */
export type Exoplanets = [
  string,
  number | null,
  number | null,
  number | null,
  number | null,
  number | null,
  [string, number | null][],
];
export type Catalogue = 'deep-sky' | 'exoplanets' | 'constellations' | 'numbers';
export const CATALOGUES: readonly Catalogue[] = ['deep-sky', 'exoplanets', 'constellations', 'numbers'];

/** Where the registry reads public/data/sky from. */
export interface DataSource {
  json<T>(file: string): Promise<T>;
  bytes(file: string): Promise<ArrayBuffer>;
}

const DEEP_TYPES: Record<string, string> = {
  oc: 'Open cluster',
  gc: 'Globular cluster',
  gg: 'Galaxy group',
  dn: 'Dark nebula',
  bn: 'Bright nebula',
  sfr: 'Star-forming region',
  rn: 'Reflection nebula',
  en: 'Emission nebula',
  pn: 'Planetary nebula',
  snr: 'Supernova remnant',
  double: 'Double star',
};
const title = (s: string) => s[0]!.toUpperCase() + s.slice(1);
/** What a star is called until a designation is known. */
const unnamed = (i: number) => 'Star ' + (i + 1);
const gaiaName = (id: bigint) => 'Gaia DR4 ' + id;
const period = (days: number | null) => (days ? Number(days.toPrecision(5)).toLocaleString('en') + ' d' : undefined);

/** A designation's owner: an object, or a star of the survey by id, made when its tile is loaded. */
interface Entry {
  readonly keys: string[];
  readonly target: SkyObject | number;
}
/** A search result: enough to list it, and the object once its data is loaded. */
export interface Hit {
  readonly name: string;
  readonly type: string;
  readonly open: () => Promise<SkyObject>;
}

export class Registry {
  readonly atlas = new Atlas();
  /** The Sun, the Moon and the planets. */
  readonly bodies: SkyObject[];
  /** Grows whenever objects, designations or layers change. */
  revision = 0;
  private entries: Entry[] = [];
  /**
   * The named stars' search keys (canonical() of every designation and alias: the costliest part of the start), made
   * in slices after the first frame (prepareIndex) or at once when first needed. They go right after the bodies, and
   * are made from the designations before the HR, HD and HIP numbers load, exactly as if made in the constructor.
   */
  private pending?: { ids: number[]; next: number; entries: Entry[] };
  private readonly stars = new Map<number, SkyObject>();
  /** Gaia DR4 source_id → star id, for the stars made so far. */
  private readonly sources = new Map<bigint, number>();
  private readonly hostRows = new Map<number, Exoplanets[]>();
  /** Host stars whose tile has not been loaded: marked when it arrives. */
  private readonly unmarked = new Set<number>();
  private readonly loading = new Map<Catalogue, Promise<void>>();
  private readonly regions = new WeakMap<SkyObject, string | undefined>();
  /** Provenance flags (survey.ts FLAG) of the stars made so far. */
  private readonly origins = new Map<number, number>();
  private readonly data: DataSource;
  readonly survey: StarSurvey;
  readonly identities: StarIdentities;

  constructor(data: DataSource, survey: StarSurvey, identities: StarIdentities) {
    this.data = data;
    this.survey = survey;
    this.identities = identities;
    const body = (name: string, type: string, key: SkyObject['position'] & { kind: 'body' }): SkyObject => ({
      name,
      type,
      identities: [name],
      position: key,
      photometry: { kind: 'body' },
      relations: [],
    });
    this.bodies = [
      body('Sun', 'Star', { kind: 'body', body: 'sun' }),
      body('Moon', 'Natural satellite', { kind: 'body', body: 'moon' }),
      ...PLANETS.map(({ name }) => body(title(name), 'Planet', { kind: 'body', body: name })),
    ];
    for (const o of this.bodies) this.index(o);
    this.pending = { ids: identities.named(), next: 0, entries: [] };
    survey.onTile((tile) => this.arrived(tile));
    survey.onSources((tile) => {
      for (let i = tile.first; i < tile.first + tile.count; i++) {
        const o = this.stars.get(i);
        if (o) this.complete(i, o);
      }
    });
  }

  private makeNamed(count: number) {
    const p = this.pending!, end = Math.min(p.ids.length, p.next + count);
    for (; p.next < end; p.next++) {
      const i = p.ids[p.next]!;
      p.entries.push({ keys: [...this.identities.designations(i), ...this.identities.aliases(i)].map(canonical), target: i });
    }
  }

  /** Every entry, the named stars' made now if they are not yet. */
  private get all(): Entry[] {
    const p = this.pending;
    if (p) {
      this.makeNamed(Infinity);
      const n = this.bodies.length;
      this.entries = [...this.entries.slice(0, n), ...p.entries, ...this.entries.slice(n)];
      this.pending = undefined;
    }
    return this.entries;
  }

  /** Makes the search keys in slices, yielding between them; a search or lookup before the end makes the rest at once. */
  async prepareIndex(yieldTo: () => Promise<void>) {
    while (this.pending && this.pending.next < this.pending.ids.length) {
      this.makeNamed(500);
      await yieldTo();
    }
    void this.all;
  }

  private index(o: SkyObject, extra: string[] = []) {
    this.entries.push({ keys: [...o.identities, ...extra].map(canonical), target: o });
  }

  /** Adds a designation unless the object already has one with the same key. */
  private identify(o: SkyObject, designation: string) {
    const key = canonical(designation);
    if (o.identities.some((d) => canonical(d) === key)) return;
    o.identities.push(designation);
    this.entries.push({ keys: [key], target: o.star ?? o });
    this.revision++;
  }

  /** Loads a catalogue once; a failed load can be retried. */
  load(catalogue: Catalogue): Promise<void> {
    let pending = this.loading.get(catalogue);
    if (!pending) {
      pending = this.read(catalogue).then(() => void this.revision++);
      pending.catch(() => this.loading.delete(catalogue));
      this.loading.set(catalogue, pending);
    }
    return pending;
  }
  loadAll() {
    return Promise.all(CATALOGUES.map((c) => this.load(c)));
  }

  private async read(catalogue: Catalogue) {
    if (catalogue === 'numbers') {
      const bytes = await this.data.bytes('star-numbers.bin');
      void this.all; // the named stars' keys from the designations without numbers, as before
      this.identities.setNumbers(bytes);
      for (const [i, o] of this.stars) {
        for (const d of this.identities.designations(i)) this.identify(o, d);
        if (o.name === unnamed(i)) o.name = o.identities[0] ?? o.name;
      }
    } else if (catalogue === 'deep-sky') this.addDeepSky(await this.data.json<DeepSky[]>('deep-sky.json'));
    else if (catalogue === 'exoplanets') this.addExoplanets(await this.data.json<Exoplanets[]>('exoplanets.json'));
    else this.addConstellations(await this.data.json<Figure[]>('constellations.json'));
  }

  private addDeepSky(rows: DeepSky[]) {
    for (const [name, designations, ra, dec, type, v, major, minor, pa, related] of rows) {
      const o: SkyObject = {
        name,
        type: DEEP_TYPES[type] ?? 'Galaxy',
        identities: [name, ...designations.filter((d) => d !== name)],
        position: fixed(vector([ra, dec])),
        photometry: v === null ? undefined : { kind: 'catalogue', v },
        // A missing position angle leaves the orientation, and so the minor axis, unknown.
        morphology: major ? { major, minor: pa !== null && minor ? minor : major, pa: pa ?? undefined } : undefined,
        relations: (related ?? []).map((d) => ({ kind: 'related', name: d, target: () => this.resolve(d) })),
      };
      this.index(o);
      this.atlas.mark('deep', o);
    }
  }

  private addConstellations(rows: Figure[]) {
    this.atlas.addFigures(rows);
    for (const [abbreviation, name, ra, dec] of rows) {
      const o: SkyObject = {
        name,
        type: 'Constellation',
        identities: [name, abbreviation],
        position: fixed(vector([ra, dec])),
        relations: [],
      };
      this.index(o);
      this.atlas.mark('figures', o);
    }
  }

  private addExoplanets(rows: Exoplanets[]) {
    for (const row of rows) {
      const [name, star, ra, dec, v, , planets] = row;
      const names = planets.map(([planet]) => planet);
      if (star !== null) {
        // A star made before the archive loaded takes its planets now; one made later takes them in star().
        this.hostRows.set(star, [...(this.hostRows.get(star) ?? []), row]);
        this.entries.push({ keys: [name, ...names].map(canonical), target: star });
        const made = this.stars.get(star);
        if (made) this.host(made, row);
        const o = made ?? this.star(star);
        if (o) this.atlas.mark('hosts', o);
        else this.unmarked.add(star);
        continue;
      }
      // A host fainter than the survey: the archive's position and V.
      const o: SkyObject = {
        name,
        type: 'Star',
        identities: [name],
        position: fixed(vector([ra!, dec!])),
        photometry: v === null ? undefined : { kind: 'catalogue', v },
        relations: [],
      };
      this.host(o, row);
      this.index(o, names);
      this.atlas.mark('hosts', o);
    }
  }

  /** Marks the hosts of a tile that has just been loaded. */
  private arrived(tile: StarTile) {
    if (!this.unmarked.size) return;
    let marked = false;
    for (const i of this.unmarked) {
      if (i < tile.first || i >= tile.first + tile.count) continue;
      this.unmarked.delete(i);
      this.atlas.mark('hosts', this.star(i)!);
      marked = true;
    }
    if (marked) this.revision++;
  }

  /** Attaches a planetary system to its host star. The host's name titles a star without a traditional name. */
  private host(o: SkyObject, [name, , , , , pc, planets]: Exoplanets) {
    this.identify(o, name);
    if (o.star !== undefined && !this.identities.titled(o.star) && !o.relations.some((r) => r.kind === 'planet'))
      o.name = name;
    if (pc && !o.distance) o.distance = pc;
    for (const [planet, days] of planets)
      if (!o.relations.some((r) => r.kind === 'planet' && r.name === planet))
        o.relations.push({ kind: 'planet', name: planet, detail: period(days) });
  }

  /**
   * The object of a survey star: the same instance every time. Undefined until its tile has been loaded once; it
   * keeps its values after the tile is released. Its Gaia DR4 identity and provenance join when the tile's sources
   * arrive (enrich fetches them).
   */
  star(i: number): SkyObject | undefined {
    let o = this.stars.get(i);
    if (o) return o;
    const record = this.survey.record(i);
    if (!record) return undefined;
    const ids = this.identities;
    const designations = ids.designations(i);
    const variable = ids.variable(i);
    const system = ids.system(i);
    const relations: Relation[] = (system?.members ?? [])
      .filter((m) => m !== i)
      .map((m) => ({
        kind: 'component',
        name: ids.designations(m)[0] ?? system!.label,
        detail: system!.label,
        target: () => this.object(m),
      }));
    o = {
      name: designations[0] ?? unnamed(i),
      type: variable ? 'Variable star' : 'Star',
      identities: designations,
      position: recordPosition(record),
      photometry: { kind: 'catalogue', v: record[7]!, temperature: record[8]!, variable },
      relations,
      star: i,
    };
    this.stars.set(i, o);
    for (const row of this.hostRows.get(i) ?? []) this.host(o, row);
    this.complete(i, o);
    return o;
  }

  /** Adds what a star's sources tell, once they are resident: its Gaia DR4 identity and its provenance. */
  private complete(i: number, o: SkyObject) {
    if (this.origins.has(i) || !this.survey.identified(i)) return;
    this.origins.set(i, this.survey.flags(i));
    const gaia = this.survey.measurement(i);
    if (gaia) {
      o.gaia = gaia;
      this.sources.set(gaia.id, i);
      this.identify(o, gaiaName(gaia.id));
      // A star without a catalogue name or a planetary system goes by its Gaia designation.
      if (o.name === unnamed(i)) o.name = gaiaName(gaia.id);
    }
    this.revision++;
  }

  /** The object of a survey star, with its Gaia identity, loading its tile and its sources when needed. */
  async object(i: number): Promise<SkyObject> {
    await Promise.all([this.star(i) ? undefined : this.survey.ensure(i), this.survey.ensureSources(i)]);
    const o = this.star(i)!;
    this.complete(i, o);
    return o;
  }

  /** Where a star's values come from, for the info panel. */
  provenance(o: SkyObject) {
    const flags = o.star === undefined ? undefined : this.origins.get(o.star);
    if (flags === undefined) return undefined;
    return flags & FLAG.hyg
      ? 'HYG v3.8' + (flags & FLAG.gaiaAstrometry ? ', astrometry from Gaia DR4' : '')
      : 'Gaia DR4' + (flags & FLAG.gaiaPhotometry ? ', V from G and BP−RP' : '');
  }

  /** Fills in what is fetched on demand: a star's sources, the catalogue numbers and the constellation boundaries. */
  async enrich(o: SkyObject) {
    const star = o.star;
    await Promise.all([
      star === undefined ? undefined : this.survey.ensureSources(star).then(() => this.complete(star, o), () => {}),
      this.load('numbers').catch(() => {}),
      this.load('constellations').catch(() => {}),
    ]);
    if (o.star !== undefined && o.name === unnamed(o.star) && o.identities.length) o.name = o.identities[0]!;
  }

  /** The constellation an object lies in, once the boundaries are loaded. */
  region(o: SkyObject) {
    if (o.position.kind !== 'icrs' || o.type === 'Constellation' || !this.atlas.figures.length) return undefined;
    if (!this.regions.has(o)) this.regions.set(o, constellation(this.atlas.figures, o.position.u));
    return this.regions.get(o);
  }

  /** What has exactly this designation among what is loaded: objects, and stars by id. */
  private owners(text: string): (SkyObject | number)[] {
    const key = canonical(text);
    if (!key) return [];
    const found = new Set<SkyObject | number>();
    for (const e of this.all) if (e.keys.includes(key)) found.add(e.target);
    const n = numbered(key);
    const i = n ? this.identities.byNumber(...n) : undefined;
    if (i !== undefined) found.add(i);
    const id = gaiaSourceId(key);
    const star = id === undefined ? undefined : this.sources.get(id);
    if (star !== undefined) found.add(star);
    // One object reached both as itself and as its star.
    return [...found].filter((t) => typeof t === 'number' || t.star === undefined || !found.has(t.star));
  }

  /** Objects with exactly this designation among what is loaded, without fetching star tiles. */
  lookup(text: string): SkyObject[] {
    return this.owners(text).flatMap((t) => (typeof t === 'number' ? (this.star(t) ?? []) : [t]));
  }

  /** The object with this designation in any catalogue, loading what is needed; Gaia DR4 ids are looked up too. */
  async resolve(text: string): Promise<SkyObject | undefined> {
    let found = this.owners(text)[0];
    if (found === undefined) {
      await this.loadAll();
      found = this.owners(text)[0];
    }
    if (found === undefined) {
      const id = gaiaSourceId(canonical(text));
      found = id === undefined ? undefined : await this.survey.find(id);
    }
    return found === undefined ? undefined : typeof found === 'number' ? this.object(found) : found;
  }

  private hit(target: SkyObject | number): Hit {
    if (typeof target !== 'number') return { name: target.name, type: target.type, open: async () => target };
    const o = this.stars.get(target);
    // As star() will title it: a host without a traditional name by its planetary system.
    const host = this.identities.titled(target) ? undefined : this.hostRows.get(target)?.[0]?.[0];
    return {
      name: o?.name ?? host ?? this.identities.designations(target)[0] ?? unnamed(target),
      type: o?.type ?? (this.identities.variable(target) ? 'Variable star' : 'Star'),
      open: () => this.object(target),
    };
  }

  /** Up to `limit` objects whose designations equal, start with or contain the query, in that order. */
  search(text: string, limit: number): Hit[] {
    const q = canonical(text);
    const exact = new Set(this.owners(text));
    const prefix = new Set<SkyObject | number>(),
      partial = new Set<SkyObject | number>();
    for (const { keys, target } of this.all) {
      if (exact.size >= limit) break;
      if (keys.includes(q)) exact.add(target);
      else if (prefix.size < limit && keys.some((k) => k.startsWith(q))) prefix.add(target);
      else if (q && partial.size < limit && keys.some((k) => k.includes(q))) partial.add(target);
      if (!q && prefix.size >= limit) break;
    }
    const ordered = [...new Set([...exact, ...prefix, ...partial])];
    const stars = new Set(ordered.filter((t) => typeof t === 'number'));
    return ordered
      .filter((t) => typeof t === 'number' || t.star === undefined || !stars.has(t.star))
      .slice(0, limit)
      .map((t) => this.hit(t));
  }

  /** Named stars brighter than V among the loaded tiles, for labels. */
  brightNamed(v: number) {
    return this.identities.named().flatMap((i) => {
      const record = this.identities.name(i) ? this.survey.record(i) : undefined;
      return record && record[7]! < v ? [this.star(i)!] : [];
    });
  }
}
