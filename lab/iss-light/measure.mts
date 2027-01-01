// The pictures of one job, one after the other: fetched from ESO, tested, measured by trail.mts, thrown away. Each leaves a file of its own, also when it
// fails, so a job that is cut off loses one picture at most, and a picture that is done is not fetched again.
//
//   node --experimental-transform-types lab/iss-light/measure.mts <folder of plan.mts> <results> <job | all> [minutes]
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import type { PlannedPass, Shot } from './plan.mts';

const run = promisify(execFile);
const [plan = '', results = '', job = 'all', minutes = '100'] = process.argv.slice(2);
const until = Date.now() + Number(minutes) * 60_000;
const { passes } = JSON.parse(readFileSync(join(plan, 'plan.json'), 'utf8')) as { passes: PlannedPass[] };
const work = '.tmp/work',
  trail = 'lab/iss-light/out';
for (const d of [work, results]) mkdirSync(d, { recursive: true });

const fileOf = (s: Shot) => join(results, `${s.id.replaceAll(':', '-')}.json`);
/** Done is what was measured, and what can never be: a fault of the line is tried again. */
const done = (s: Shot) => existsSync(fileOf(s)) && (JSON.parse(readFileSync(fileOf(s), 'utf8')) as { status: string }).status !== 'not fetched';
const write = (s: Shot, what: object) => {
  writeFileSync(`${fileOf(s)}.new`, JSON.stringify(what));
  renameSync(`${fileOf(s)}.new`, fileOf(s));
};
class Broken extends Error {}

async function fetchPicture(s: Shot) {
  const packed = join(work, 'picture.fits.Z'),
    fits = join(work, 'picture.fits');
  for (let attempt = 1; ; attempt++)
    try {
      for (const f of [packed, fits]) rmSync(f, { force: true });
      const response = await fetch(`https://dataportal.eso.org/dataPortal/file/${s.id}`, { signal: AbortSignal.timeout(s.camera === 'ALPACA' ? 400_000 : 60_000) });
      if (!response.ok || !response.body) throw Error(`HTTP ${response.status}`);
      await pipeline(Readable.fromWeb(response.body as never), createWriteStream(packed));
      const told = Number(response.headers.get('content-length')),
        bytes = statSync(packed).size;
      if (told && told !== bytes) throw Error(`${bytes} bytes of ${told}`);
      const hash = createHash('sha256');
      await pipeline(createReadStream(packed), hash);
      await run('bash', ['-c', 'set -e; if [ "$(head -c 6 "$1")" = SIMPLE ]; then cp "$1" "$2"; else gzip -dc < "$1" > "$2"; fi', '-', packed, fits]);
      check(readFileSync(fits), s);
      return { bytes, sha256: hash.digest('hex') };
    } catch (error) {
      console.log(`  try ${attempt}: ${String(error)}`);
      if (attempt === 3) throw new Broken(String(error));
      await new Promise((go) => setTimeout(go, 10_000 * 3 ** (attempt - 1)));
    }
}
/** The length that its header tells, the name that was asked for, and its own sum where it has one. */
function check(raw: Buffer, s: Shot) {
  const cards: string[] = [];
  let at = 0;
  for (let end = false; !end; at += 2880) {
    if (at + 2880 > raw.length || at > 2880 * 100) throw Error('The header has no end');
    for (let k = 0; k < 36 && !end; k++) {
      const card = raw.toString('latin1', at + k * 80, at + k * 80 + 80);
      if (card.startsWith('END ')) end = true;
      else cards.push(card);
    }
  }
  const card = (name: string) => cards.find((c) => c.startsWith(name.padEnd(8) + '='))?.slice(10).split(' /')[0]!.trim().replace(/^'|'$/g, '').trim();
  const size = (Number(card('NAXIS1')) * Number(card('NAXIS2')) * Math.abs(Number(card('BITPIX')))) / 8;
  if (!(size > 0) || raw.length < at + size) throw Error(`The picture has ${raw.length - at} bytes of ${size}`);
  const date = card('DATE-OBS') ?? '';
  if (Math.abs(Date.parse(date + 'Z') - s.ms) > 1000) throw Error(`It is of ${date}, not of ${s.id}`);
  const told = card('DATASUM');
  if (told && Number(told)) {
    let sum = 0;
    const end = Math.min(raw.length, at + Math.ceil(size / 2880) * 2880);
    for (let o = at; o + 4 <= end; o += 4) {
      sum += raw.readUInt32BE(o);
      if (sum > 0xffffffff) sum -= 0xffffffff;
    }
    if (sum !== Number(told)) throw Error(`Its sum is ${sum}, not ${told}`);
  }
}

const mine = passes.filter((p) => job === 'all' || p.job === Number(job)).flatMap((p) => p.shots.map((s) => ({ p, s })));
console.log(`${mine.length} pictures, ${mine.filter(({ s }) => done(s)).length} of them done before`);
let failed = 0;
for (const { p, s } of mine) {
  if (done(s)) continue;
  if (Date.now() > until) {
    console.log('The time of this job is over; what is left goes to the next');
    break;
  }
  const began = Date.now(),
    about = { id: s.id, pass: p.pass, shot: s };
  try {
    const source = await fetchPicture(s),
      fetched = Date.now();
    rmSync(trail, { recursive: true, force: true });
    try {
      const { stdout } = await run('node', ['--experimental-transform-types', '--no-warnings', 'lab/iss-light/trail.mts', join(work, 'picture.fits'), join(plan, 'orbits')], { timeout: 300_000, maxBuffer: 1 << 26 });
      const name = s.id.replaceAll(':', '-'),
        measured = JSON.parse(readFileSync(join(trail, 'result.json'), 'utf8')) as object;
      write(s, { status: 'measured', ...about, source, ...measured });
      writeFileSync(join(results, `${name}.log`), stdout);
      for (const kind of ['sky', 'trail']) if (existsSync(join(trail, `${kind}.webp`))) renameSync(join(trail, `${kind}.webp`), join(results, `${name}-${kind}.webp`));
    } catch (error) {
      const { stderr = '', stdout = '', killed } = error as { stderr?: string; stdout?: string; killed?: boolean };
      const reason = killed ? 'It took more than 5 minutes' : (/Error: (.*)/.exec(stderr)?.[1] ?? String(error).slice(0, 300));
      failed++;
      write(s, { status: 'not measured', ...about, source, reason, tail: stdout.slice(-1500) });
      console.log(`  ${s.id}: ${reason}`);
    }
    console.log(`${s.id}: fetched in ${((fetched - began) / 1000).toFixed(0)} s, measured in ${((Date.now() - fetched) / 1000).toFixed(0)} s`);
  } catch (error) {
    if (!(error instanceof Broken)) throw error;
    failed++;
    write(s, { status: 'not fetched', ...about, reason: error.message });
  }
  for (const f of ['picture.fits.Z', 'picture.fits']) rmSync(join(work, f), { force: true });
}
console.log(`${mine.filter(({ s }) => done(s)).length} of ${mine.length} done, ${failed} without a measurement in this job`);
