// The encyclopedia of the object cards (src/app/objects/encyclopedia.ts), compiled from outside sources so that the app needs
// none of them at run time:
//   Wikidata (CC0)       the item of each object, its description, discovery, picture and Wikipedia title;
//   Wikimedia Commons    author and licence of each picture (the picture itself is not bundled);
//   JPL Solar System Dynamics   radius, mass, gravity and orbital period of the bodies.
//
//   pnpm data:encyclopedia        writes public/data/encyclopedia.json
//
// Objects: the bodies, the deep-sky objects and the stars with a proper name. An item is found by catalogue code (P528)
// and accepted only if its position, where it has one, agrees with the catalogue's.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Article, Encyclopedia } from '../src/app/objects/encyclopedia.ts';
import { SUN_RADIUS_KM } from '../src/astro/bodies.ts';
import { canonical } from '../src/astro/designations.ts';
import { icrs } from '../src/astro/gaia.ts';
import { StarIdentities, type StarIdsFile } from '../src/astro/stars.ts';
import { RECORD, readRecords, tilePath, type SurveyManifest } from '../src/astro/survey.ts';
import { angle, DEG, type Vec3 } from '../src/astro/vec.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const sky = `${root}public/data/sky/`;
const AGENT = 'generic-astronomy-data-build/1.0';
const G = 6.6743e-11; // CODATA 2018

async function request(url: string, form?: Record<string, string>): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, {
      headers: { 'User-Agent': AGENT, Accept: 'application/sparql-results+json, application/json, text/html' },
      ...(form ? { method: 'POST', body: new URLSearchParams(form) } : {}),
    }).catch((error: Error) => error);
    if (response instanceof Response && response.ok) return response.text();
    const reason = response instanceof Response ? response.status : response.message;
    if (attempt === 5) throw Error(`${url}: ${reason}`);
    const wait = response instanceof Response ? Number(response.headers.get('retry-after')) : 0;
    await new Promise((done) => setTimeout(done, 1000 * (wait || 2 ** attempt)));
  }
}
function* batches<T>(list: T[], size: number) {
  for (let i = 0; i < list.length; i += size) yield list.slice(i, i + size);
}

// ---------------------------------------------------------------- the objects
interface Wanted {
  name: string;
  codes: string[];
  at?: Vec3;
  /** Agreement asked of the position, radians. */ within: number;
  qid?: string;
}
const BODIES: Record<string, string> = {
  Sun: 'Q525',
  Moon: 'Q405',
  Mercury: 'Q308',
  Venus: 'Q313',
  Mars: 'Q111',
  Jupiter: 'Q319',
  Saturn: 'Q193',
  Uranus: 'Q324',
  Neptune: 'Q332',
};
const wanted: Wanted[] = Object.entries(BODIES).map(([name, qid]) => ({ name, qid, codes: [], within: 0 }));

type DeepSky = [string, string[], number, number, string, number | null, number | null];
for (const [name, designations, ra, dec, , , major] of JSON.parse(
  readFileSync(`${root}tools/data/sky/deep-sky.json`, 'utf8'),
) as DeepSky[])
  wanted.push({
    name,
    codes: [...new Set([name, ...designations])].filter((d) => /\d/.test(d)),
    at: icrs(ra * DEG, dec * DEG),
    within: Math.max(0.2, (major ?? 0) / 60) * DEG,
  });

const identities = new StarIdentities(
  JSON.parse(readFileSync(`${root}tools/data/sky/star-ids.json`, 'utf8')) as StarIdsFile,
);
const bytes = (path: string) => {
  const b = readFileSync(path);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer;
};
identities.setNumbers(bytes(sky + 'star-numbers.bin'));
const proper = identities.named().filter((i) => identities.name(i));
const manifest = JSON.parse(readFileSync(sky + 'stars.json', 'utf8')) as SurveyManifest;
for (const { order, tiles } of manifest.levels)
  for (const [pixel, start, count] of tiles) {
    const inside = proper.filter((i) => i >= start && i < start + count);
    if (!inside.length) continue;
    const records = readRecords(bytes(sky + tilePath(order, pixel)), count);
    for (const i of inside) {
      const o = (i - start) * RECORD;
      wanted.push({
        name: identities.name(i)!,
        codes: identities.designations(i).filter((d) => /^(HIP|HD|HR) \d/.test(d)),
        at: [records[o]!, records[o + 1]!, records[o + 2]!],
        within: 0.05 * DEG,
      });
    }
  }

// ---------------------------------------------------------------- Wikidata
const byCode = new Map<string, Set<string>>();
for (const codes of batches([...new Set(wanted.flatMap((w) => w.codes))], 250)) {
  const query = `SELECT ?item ?code WHERE { VALUES ?code { ${codes.map((c) => JSON.stringify(c)).join(' ')} } ?item wdt:P528 ?code }`;
  const { results } = JSON.parse(await request('https://query.wikidata.org/sparql', { query })) as {
    results: { bindings: { item: { value: string }; code: { value: string } }[] };
  };
  for (const { item, code } of results.bindings) {
    const set = byCode.get(code.value) ?? new Set<string>();
    byCode.set(code.value, set.add(item.value.split('/').pop()!));
  }
}

interface Claim {
  rank: string;
  mainsnak: { datavalue?: { value: unknown } };
}
interface Item {
  labels?: { en?: { value: string } };
  descriptions?: { en?: { value: string } };
  sitelinks?: { enwiki?: { title: string } };
  claims?: Record<string, Claim[]>;
}
const items = new Map<string, Item>();
async function fetchItems(ids: string[], props: string) {
  for (const batch of batches(
    [...new Set(ids)].filter((id) => !items.has(id)),
    50,
  )) {
    const { entities } = JSON.parse(
      await request('https://www.wikidata.org/w/api.php', {
        action: 'wbgetentities',
        ids: batch.join('|'),
        props,
        languages: 'en',
        sitefilter: 'enwiki',
        format: 'json',
      }),
    ) as { entities?: Record<string, Item> };
    if (!entities) throw Error('Wikidata returned no entities');
    for (const id of batch) if (entities[id]) items.set(id, entities[id]);
  }
}
/** The values of a property, the preferred ones alone when there are any. */
function values<T>(item: Item, property: string): T[] {
  const claims = (item.claims?.[property] ?? []).filter((c) => c.rank !== 'deprecated' && c.mainsnak.datavalue);
  const preferred = claims.filter((c) => c.rank === 'preferred');
  return (preferred.length ? preferred : claims).map((c) => c.mainsnak.datavalue!.value as T);
}
await fetchItems(
  [...wanted.flatMap((w) => w.qid ?? []), ...[...byCode.values()].flatMap((s) => [...s])],
  'labels|descriptions|claims|sitelinks',
);

const DEGREE = 'Q28390';
interface Quantity {
  amount: string;
  unit: string;
}
function separation(item: Item, at: Vec3): number | undefined {
  const [ra] = values<Quantity>(item, 'P6257'),
    [dec] = values<Quantity>(item, 'P6258');
  if (!ra?.unit.endsWith('/' + DEGREE) || !dec?.unit.endsWith('/' + DEGREE)) return undefined;
  return angle(icrs(Number(ra.amount) * DEG, Number(dec.amount) * DEG), at);
}
let unmatched = 0,
  misplaced = 0;
for (const w of wanted) {
  if (w.qid) continue;
  const votes = new Map<string, number>();
  for (const code of w.codes) for (const id of byCode.get(code) ?? []) votes.set(id, (votes.get(id) ?? 0) + 1);
  if (!votes.size) {
    unmatched++;
    continue;
  }
  const accepted = [...votes]
    .flatMap(([id, count]) => {
      const item = items.get(id),
        distance = item && separation(item, w.at!);
      return !item || (distance !== undefined && distance > w.within)
        ? []
        : [{ id, count, placed: distance !== undefined, article: !!item.sitelinks?.enwiki }];
    })
    .sort((a, b) => b.count - a.count || Number(b.placed) - Number(a.placed) || Number(b.article) - Number(a.article));
  if (!accepted.length) misplaced++;
  w.qid = accepted[0]?.id;
}
const found = wanted.filter((w) => w.qid);
await fetchItems(
  found.flatMap((w) => values<{ id: string }>(items.get(w.qid!)!, 'P61').map((v) => v.id)),
  'labels',
);

// ---------------------------------------------------------------- Commons
const plain = (html: string) =>
  html
    .replace(/<(style|script)[\s\S]*?<\/\1>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
const FREE = /^(public domain|CC0|CC BY(-SA)? \d)/i;
const pictures = new Map<string, NonNullable<Article['picture']>>();
const fileOf = (w: Wanted) => values<string>(items.get(w.qid!)!, 'P18')[0]?.replaceAll('_', ' ');
for (const files of batches([...new Set(found.flatMap((w) => fileOf(w) ?? []))], 50)) {
  const { query } = JSON.parse(
    await request('https://commons.wikimedia.org/w/api.php', {
      action: 'query',
      titles: files.map((f) => 'File:' + f).join('|'),
      prop: 'imageinfo',
      iiprop: 'extmetadata',
      iiextmetadatafilter: 'Artist|LicenseShortName',
      iiextmetadatalanguage: 'en',
      format: 'json',
      formatversion: '2',
    }),
  ) as {
    query: { pages: { title: string; imageinfo?: { extmetadata: Record<string, { value: string } | undefined> }[] }[] };
  };
  for (const { title, imageinfo } of query.pages) {
    const meta = imageinfo?.[0]?.extmetadata,
      name = title.slice('File:'.length);
    const licence = plain(meta?.LicenseShortName?.value ?? ''),
      author = plain(meta?.Artist?.value ?? '');
    // A picture without its author or under other terms is not shown.
    if (FREE.test(licence) && author)
      pictures.set(name, {
        file: name,
        licence,
        author: author.length > 90 ? author.slice(0, 89).trimEnd() + '…' : author,
      });
  }
}

// ---------------------------------------------------------------- JPL
const rows = (html: string) =>
  html
    .replace(/<!--[\s\S]*?-->/g, '')
    .split(/<tr\b/)
    .slice(1)
    .map((row) =>
      row
        .split(/<td\b[^>]*>/)
        .slice(1)
        .map((cell) => plain(cell)),
    );
const first = (cell: string | undefined) => {
  const n = parseFloat(cell ?? '');
  if (!(n > 0)) throw Error(`JPL: expected a positive number, got "${cell}"`);
  return n;
};
const physical: Record<string, NonNullable<Article['physical']>> = {};
const [planetPage, satellitePage, elementPage, constantPage] = await Promise.all(
  ['planets/phys_par.html', 'sats/phys_par/', 'sats/elem/', 'astro_par.html'].map((path) =>
    request('https://ssd.jpl.nasa.gov/' + path),
  ),
);
for (const name of Object.keys(BODIES)) {
  const row = rows(planetPage!).find((r) => r[0] === name);
  // Name, equatorial and mean radius, mass (10²⁴ kg), density, rotation, orbital period (y), V(1,0), albedo, gravity.
  if (row)
    physical[name] = {
      radius: first(row[2]),
      mass: first(row[3]) * 1e24,
      gravity: first(row[9]),
      period: first(row[6]) * 365.25,
    };
}
const fromGM = (gm: number, radius: number, period?: number) => ({
  radius,
  mass: Number((gm / G).toPrecision(5)),
  gravity: Number((gm / (radius * 1000) ** 2).toPrecision(4)),
  period,
});
const moon = rows(satellitePage!).find((r) => r[1] === 'Moon'),
  orbit = rows(elementPage!).find((r) => r[2] === 'Moon');
physical.Moon = fromGM(first(moon?.[3]) * 1e9, first(moon?.[6]), first(orbit?.[13]));
const solar = /heliocentric gravitational constant[\s\S]*?([\d.]+) x 10<sup>20<\/sup>/.exec(constantPage!);
physical.Sun = fromGM(first(solar?.[1]) * 1e20, SUN_RADIUS_KM);
const expected = (name: string, key: 'radius' | 'gravity' | 'period', value: number) => {
  const got = physical[name]?.[key] ?? NaN;
  if (!(Math.abs(got / value - 1) < 0.01))
    throw Error(`JPL: ${name} ${key} is ${got}, expected about ${value}: did a table change?`);
};
for (const name of Object.keys(BODIES)) if (!physical[name]) throw Error(`JPL: no row for ${name}`);
expected('Moon', 'radius', 1737.4);
expected('Moon', 'gravity', 1.62);
expected('Moon', 'period', 27.32);
expected('Sun', 'gravity', 274);
expected('Jupiter', 'gravity', 24.79);
expected('Neptune', 'period', 60190);

// ---------------------------------------------------------------- the file
const objects: Encyclopedia['objects'] = {};
for (const w of found) {
  const item = items.get(w.qid!)!,
    key = canonical(w.name);
  if (Object.hasOwn(objects, key)) {
    console.warn(`${w.name}: the key ${key} is taken`);
    continue;
  }
  const discoverers = values<{ id: string }>(item, 'P61').flatMap((v) => items.get(v.id)?.labels?.en?.value ?? []);
  const time = values<{ time: string; precision: number }>(item, 'P575')[0];
  const year = time && time.precision >= 9 && time.time.startsWith('+') ? String(Number(time.time.slice(1, 5))) : '';
  const summary = item.descriptions?.en?.value;
  objects[key] = {
    qid: w.qid!,
    summary: summary && summary[0]!.toUpperCase() + summary.slice(1),
    wikipedia: item.sitelinks?.enwiki?.title,
    // A year or a name alone is often of something else (Andromeda: 1964): both, or nothing.
    discovery: year && discoverers.length ? `${year} · ${discoverers.slice(0, 3).join(', ')}` : undefined,
    picture: pictures.get(fileOf(w) ?? ''),
    physical: physical[w.name],
  };
}
const sorted = Object.entries(objects).sort(([a], [b]) => (a < b ? -1 : 1));
// One object per line, so that a rebuild can be read as a diff.
const text =
  `{"retrieved":"${new Date().toISOString().slice(0, 10)}","objects":{\n` +
  sorted.map(([key, a]) => `${JSON.stringify(key)}:${JSON.stringify(a)}`).join(',\n') +
  '\n}}\n';
writeFileSync(`${root}public/data/encyclopedia.json`, text);
const all = sorted.map(([, a]) => a);
console.log(
  `${all.length} of ${wanted.length} objects (${unmatched} without an item, ${misplaced} in another place), ` +
    `${all.filter((a) => a.picture).length} pictures, ${all.filter((a) => a.discovery).length} discoveries, ${(text.length / 1024).toFixed(0)} KiB`,
);
