// The way of the space station for the days around now, for the site itself: out of the files of a week that tools/build-orbits.mts
// keeps (branch data/orbits), into one small one that every visitor gets (src/astro/nearWay.ts, spec/satellites.md).
//
//   node --experimental-strip-types tools/build-near.mts --store <directory> --out dist/data/station.bin [--now 2027-01-02T07:00Z]
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';
import { readOrbit, type OrbitManifest } from '../src/astro/orbit.ts';
import { instant } from '../src/astro/time.ts';
import { nearOf } from './orbits/near.ts';

const { values } = parseArgs({
  options: { store: { type: 'string' }, out: { type: 'string' }, now: { type: 'string' } },
});
const { store, out } = values;
if (!store || !out) throw new Error('Usage: build-near.mts --store <directory> --out <file> [--now <UTC>]');
const now = values.now ? Date.parse(values.now) : Date.now();
if (!Number.isFinite(now)) throw new Error(`--now ${values.now} is no time`);

/** It is made anew each day. So it lasts for two days more if that fails. */
const BEFORE = 6 * 3_600_000,
  AFTER = 72 * 3_600_000,
  /** With less than this ahead it is not worth sending. */
  LEAST = 24 * 3_600_000;
const tt = (utcMs: number) => instant(utcMs).ttSec;
const from = tt(now - BEFORE),
  to = tt(now + AFTER);

const { chunks } = JSON.parse(readFileSync(join(store, 'manifest.json'), 'utf8')) as OrbitManifest;
const way = chunks
  .filter((week) => week.end > from && week.start < to)
  .flatMap(({ file, sha256 }) => {
    const data = readFileSync(join(store, file));
    if (createHash('sha256').update(data).digest('hex') !== sha256)
      throw new Error(`${file} is not what the manifest says`);
    return readOrbit(new Uint8Array(data).buffer);
  });
const { bytes, off, pieces, exact } = nearOf(way, from, to);
const ahead = pieces.at(-1)!.to - tt(now);
if (ahead * 1000 < LEAST) throw new Error(`The way is known for ${(ahead / 3600).toFixed(1)} h more only`);

const file = gzipSync(bytes, { level: 9 });
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, file);
console.log(
  `${out}: ${file.length} bytes, ${(ahead / 3600).toFixed(0)} h ahead, ${pieces.length} pieces (${exact} exact), ` +
    `${(off * 1000).toFixed(2)} m off at the most that was found, published ${((tt(now) - pieces.at(-1)!.published) / 3600).toFixed(0)} h ago`,
);
