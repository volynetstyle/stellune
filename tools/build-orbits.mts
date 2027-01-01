// Keeps the way of the space station from NASA's publications (tools/orbits/) in files of a week each (src/astro/orbit.ts).
//
//   node --experimental-strip-types tools/build-orbits.mts --store <directory> [--from 2021-01-01] [--cache <directory>]
//
// The directory holds
//   iss-<Monday>-<digest>.sorb   a week, named by its content: another content is another file
//   manifest.json                the present files; written last, so that it never names one that is not there
//   publications.json            each publication that was taken: its date, when it was made, and the digest of NASA's file
// A week that the newest publication begins after can no longer change, and stays as it is. The others are made anew, and the
// files that they had are left for one more time, for readers who still have the manifest from before.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { clipPiece, Orbit, packOrbit, readOrbit, type OrbitManifest } from '../src/astro/orbit.ts';
import { merge, weeksOf } from './orbits/archive.ts';
import { each, publicationDates, read, SOURCE, trajectoryUrl } from './orbits/nasa.ts';
import { ISS, readOem } from './orbits/oem.ts';

const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i]!.replace(/^--/, ''), process.argv[i + 1]!);
const store = args.get('store');
if (!store) throw new Error('Usage: build-orbits.mts --store <directory> [--from 2021-01-01] [--cache <directory>]');
const cache = args.get('cache');
for (const directory of [store, cache]) if (directory) mkdirSync(directory, { recursive: true });

interface Taken {
  readonly date: string;
  readonly created: string;
  readonly sha256: string;
}
const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
const at = (file: string) => join(store, file);
const json = <T,>(file: string) =>
  existsSync(at(file)) ? (JSON.parse(readFileSync(at(file), 'utf8')) as T) : undefined;
const save = (file: string, value: unknown) => writeFileSync(at(file), `${JSON.stringify(value, null, 1)}\n`);

const before = json<OrbitManifest>('manifest.json'),
  takenBefore = json<Taken[]>('publications.json') ?? [];
const closed = before?.chunks.filter((chunk) => chunk.end <= before.since) ?? [];
/** A publication goes 15 days ahead, and its folder is of the day it begins or the next. */
const REACH_DAYS = 17;
const openFrom = closed.length
  ? new Date(Date.UTC(2000, 0, 1, 12) + (closed.at(-1)!.end - REACH_DAYS * 86400) * 1000).toISOString().slice(0, 10)
  : (args.get('from') ?? '2021-01-01');

const dates = (await publicationDates()).filter((date) => date >= openFrom);
const refused: string[] = [];
const refuse = (date: string, why: string) => void refused.push(`${date}: ${why}`);
const found = await each(dates, async (date) => {
  const kept = cache && join(cache, `${date}.txt`);
  const bytes = kept && existsSync(kept) ? readFileSync(kept) : await read(trajectoryUrl(date));
  if (!bytes) return refuse(date, 'no file');
  if (kept) writeFileSync(kept, bytes);
  try {
    const publication = readOem(bytes.toString('latin1'));
    return { ...publication, date, sha256: sha256(bytes) };
  } catch (error) {
    return refuse(date, (error as Error).message);
  }
});
const publications = found.flatMap((p) => p ?? []);
if (!publications.length) throw new Error(`NASA has nothing from ${openFrom} on that can be used`);

const way = merge(publications);
const newest = publications.reduce((a, b) => (b.pieces[0]!.from > a.pieces[0]!.from ? b : a));
const last = closed.at(-1)?.file ?? '';
const chunks = [...closed];
for (const week of weeksOf(way[0]!.from, way.at(-1)!.to)) {
  if (`iss-${week.monday}` <= last.slice(0, 14)) continue;
  const pieces = way.flatMap((piece) => clipPiece(piece, week.from, week.to) ?? []);
  if (!pieces.length) continue;
  const data = new Uint8Array(packOrbit(pieces)),
    digest = sha256(data),
    file = `iss-${week.monday}-${digest.slice(0, 12)}.sorb`;
  writeFileSync(at(file), data);
  chunks.push({ file, start: pieces[0]!.from, end: pieces.at(-1)!.to, bytes: data.length, sha256: digest });
}
const manifest: OrbitManifest = {
  object: ISS,
  source: SOURCE,
  frame: 'EME2000',
  published: newest.created,
  since: newest.pieces[0]!.from,
  chunks,
};

// Everything that is named is there, whole, and makes one way without an overlap.
const whole = new Orbit(
  chunks.flatMap(({ file, sha256: digest }) => {
    const data = readFileSync(at(file));
    if (sha256(data) !== digest) throw new Error(`${file} is not what the manifest says`);
    return readOrbit(new Uint8Array(data).buffer);
  }),
);
save('manifest.json', manifest);
const taken = new Map(
  [...takenBefore, ...publications].map(({ date, created, sha256 }) => [date, { date, created, sha256 }]),
);
save(
  'publications.json',
  [...taken.values()].sort((a, b) => a.date.localeCompare(b.date)),
);
const named = new Set([...chunks, ...(before?.chunks ?? [])].map(({ file }) => file));
for (const file of readdirSync(store)) if (file.endsWith('.sorb') && !named.has(file)) rmSync(at(file));

const date = (tt: number) => new Date(Date.UTC(2000, 0, 1, 12) + (tt - 69.184) * 1000).toISOString().slice(0, 16);
console.log(
  [
    `${publications.length} publications from ${openFrom} on, the newest of ${newest.created}`,
    `${chunks.length} weeks (${closed.length} closed before), ${(chunks.reduce((n, c) => n + c.bytes, 0) / 1e6).toFixed(1)} MB`,
    ...whole.pieces.flatMap((piece, i) => {
      const last = whole.pieces[i - 1];
      return last && piece.from - last.to > 1 ? [`  unknown from ${date(last.to)} to ${date(piece.from)}`] : [];
    }),
    ...refused.map((line) => `  not taken: ${line}`),
  ].join('\n'),
);
// NASA publishes some three times a week, and has been silent for eleven days.
const silent = (Date.now() - Date.parse(`${newest.created}Z`)) / 86_400_000;
if (silent > 12) console.log(`::warning::NASA has published nothing for ${silent.toFixed(0)} days`);
