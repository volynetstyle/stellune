// How a forecast of NASA's ages: each publication against what every later one says of the instant that it begins at, which is
// the nearest to a measurement that is published. It is not the distance from where the station was, for the later one errs too.
//
//   node --experimental-strip-types tools/orbits/aging.mts [--from 2021-01-01] [--cache <directory>]
//
// The age is counted from the making of the earlier file. If an engine has burned in the meantime, by either plan, the pair is
// counted apart: a burn that was put off or changed moves the station by more than the air does.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Orbit, type OrbitPiece } from '../../src/astro/orbit.ts';
import { cross, dot, norm, sub, unit, type Vec3 } from '../../src/astro/vec.ts';
import { each, publicationDates, read, trajectoryUrl } from './nasa.ts';
import { readOem } from './oem.ts';

const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i]!.replace(/^--/, ''), process.argv[i + 1]!);
const cache = args.get('cache');
if (cache) mkdirSync(cache, { recursive: true });

const dates = (await publicationDates()).filter((date) => date >= (args.get('from') ?? '2021-01-01'));
const publications = (
  await each(dates, async (date) => {
    const kept = cache && join(cache, `${date}.txt`);
    const bytes = kept && existsSync(kept) ? readFileSync(kept) : await read(trajectoryUrl(date));
    if (bytes && kept) writeFileSync(kept, bytes);
    try {
      const { pieces } = readOem(bytes!.toString('latin1'));
      return [{ pieces, orbit: new Orbit(pieces), from: pieces[0]!.from, published: pieces[0]!.published }];
    } catch {
      return [];
    }
  })
)
  .flat()
  .sort((a, b) => a.from - b.from);

/** Engine burns have nodes every two seconds; an event that only falls between two nodes has one such step at most. */
const burnsOf = (pieces: readonly OrbitPiece[]) =>
  pieces.filter(({ nodes }) => nodes.length >= 7 * 10 && nodes[7]! - nodes[0]! < 2.001).map(({ from }) => from);
const burns = publications.map(({ pieces }) => burnsOf(pieces));

interface Pair {
  /** Hours. */
  readonly age: number;
  readonly burned: boolean;
  /** Ahead of the later estimate, out to the side, and up, km. */
  readonly along: number;
  readonly across: number;
  readonly up: number;
}
const pairs: Pair[] = [];
publications.forEach((later, j) => {
  for (let i = j - 1; i >= 0; i--) {
    const earlier = publications[i]!,
      age = (later.from - earlier.published) / 3600;
    if (later.from - earlier.from > 16 * 86400) break;
    const then: Vec3 = [0, 0, 0],
      now: Vec3 = [0, 0, 0],
      velocity: Vec3 = [0, 0, 0];
    if (age <= 0 || !earlier.orbit.stateInto(later.from, then) || !later.orbit.stateInto(later.from, now, velocity))
      continue;
    const d = sub(then, now),
      up = unit(now),
      across = unit(cross(now, velocity)),
      along = cross(across, up);
    pairs.push({
      age,
      burned: burns.slice(i, j).some((list) => list.some((t) => t >= earlier.from && t <= later.from)),
      along: dot(d, along),
      across: dot(d, across),
      up: dot(d, up),
    });
  }
});

const quantile = (values: readonly number[], q: number) => {
  const sorted = [...values].sort((a, b) => a - b),
    x = q * (sorted.length - 1),
    i = Math.floor(x);
  return sorted[i]! + (sorted[Math.min(i + 1, sorted.length - 1)]! - sorted[i]!) * (x - i);
};
const BINS: readonly (readonly [name: string, from: number, to: number])[] = [
  ['6 h', 0, 12],
  ['24 h', 12, 36],
  ['2 d', 36, 60],
  ['3 d', 60, 84],
  ['5 d', 108, 132],
  ['7 d', 156, 180],
  ['10 d', 228, 252],
  ['14 d', 318, 354],
];
console.log(`${publications.length} publications, ${pairs.length} pairs\n`);
const speed = norm(
  (() => ((v: Vec3) => (publications[0]!.orbit.stateInto(publications[0]!.from, [0, 0, 0], v), v))([0, 0, 0]))(),
);
for (const burned of [false, true]) {
  console.log(burned ? '\nAn engine has burned in between' : 'Free flight');
  console.log(
    '| age | pairs | median age, h | \\|along\\| median, km | 95 % | worst | the same, s: median | 95 % | across 95 %, km | up 95 %, km |',
  );
  console.log('|---|---|---|---|---|---|---|---|---|---|');
  for (const [name, from, to] of BINS) {
    const bin = pairs.filter((p) => p.burned === burned && p.age >= from && p.age < to);
    if (!bin.length) continue;
    const of = (value: (p: Pair) => number, q: number) =>
      quantile(
        bin.map((p) => Math.abs(value(p))),
        q,
      );
    const along = [0.5, 0.95, 1].map((q) => of((p) => p.along, q));
    console.log(
      `| ${[
        name,
        bin.length,
        quantile(
          bin.map((p) => p.age),
          0.5,
        ).toFixed(1),
        ...along.map((x) => x.toFixed(2)),
        ...along.slice(0, 2).map((x) => (x / speed).toFixed(2)),
        of((p) => p.across, 0.95).toFixed(2),
        of((p) => p.up, 0.95).toFixed(2),
      ].join(' | ')} |`,
    );
  }
}
