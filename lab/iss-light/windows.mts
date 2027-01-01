// When the space station can be photographed from a place for its brightness (OBSERVING.md): it is in the whole Sun, over 20°, and
// the sky dark enough for stars. From NASA's newest trajectory, two weeks ahead at most.
//
//   node --experimental-transform-types lab/iss-light/windows.mts <latitude> <longitude> [height, m] [days] [from, as 2027-01-20]
//
// The place goes nowhere: only NASA's store is asked, for a file that does not depend on it.
import { horizontal, observerFrame, type Site } from '../../src/astro/earth.ts';
import { NAIF } from '../../src/astro/ephemeris.ts';
import { Orbit } from '../../src/astro/orbit.ts';
import { passes } from '../../src/astro/passes.ts';
import { observeSatellite } from '../../src/astro/satellite.ts';
import { instant } from '../../src/astro/time.ts';
import { angle, DEG, mul, sub, type Vec3 } from '../../src/astro/vec.ts';
import { publicationDates, read, trajectoryUrl } from '../../tools/orbits/nasa.ts';
import { readOem } from '../../tools/orbits/oem.ts';
import { loadEphemeris } from '../../tests/helpers.ts';

const [latitude, longitude, height = 0, days = 15] = process.argv.slice(2, 6).map(Number);
if (!(Math.abs(latitude!) <= 90 && Math.abs(longitude!) <= 360)) throw new Error('windows.mts <latitude> <longitude> [height, m] [days] [from]');
const site: Site = { latitude: latitude!, longitude: longitude!, height };
/** Lower the air takes much and unevenly; the Sun so far down leaves stars of the third magnitude. */
const LOW = 20 * DEG,
  DARK = -6 * DEG,
  STEP = 5000;

const newest = (await publicationDates()).at(-1)!,
  { pieces } = readOem((await read(trajectoryUrl(newest)))!.toString('latin1')),
  orbit = new Orbit(pieces);
const from = process.argv[6] ? Date.parse(process.argv[6]) : Date.now(),
  to = Math.min(from + days * 86_400_000, Date.UTC(2000, 0, 1, 12) + pieces.at(-1)!.to * 1000 - 70_000),
  ephemeris = loadEphemeris();
for (const ms of [from, to]) await ephemeris.prepare(instant(ms).tdbSec);

function look(ms: number) {
  const t = instant(ms),
    chunk = ephemeris.chunk(t.tdbSec),
    frame = observerFrame(site, t),
    seen = observeSatellite(orbit, chunk, frame, t);
  const sun: Vec3 = [0, 0, 0],
    earth: Vec3 = [0, 0, 0];
  chunk.positionInto(NAIF.sun, t.tdbSec, sun);
  chunk.positionInto(NAIF.earth, t.tdbSec, earth);
  return seen && { seen, sun: horizontal(mul(frame.gcrsToEnu, sub(sun, earth))).elevation };
}
const WINDS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const clock = (ms: number) => new Date(ms).toISOString().slice(11, 19),
  whole = (v: number) => String(Math.round(v)).padStart(4);
console.log(`NASA's trajectory of ${newest}. Times are UTC. Phase: 0° is the whole sunlit side toward you.`);
console.log('day         from      to        elevation    where     phase        km           moves, °/s');
let count = 0;
const why = { all: 0, dark: 0, sunlit: 0, both: 0 };
const phases = new Array<number>(18).fill(0);
for (const pass of passes({ orbit, ephemeris, site, above: LOW }, from, to)) {
  const start = pass.rise?.utcMs ?? from,
    end = pass.set?.utcMs ?? to;
  const good = [];
  for (let ms = start; ms <= end; ms += STEP) {
    const at = look(ms);
    if (at && at.sun < DARK && at.seen.daylight > 1.5) good.push({ ms, ...at });
  }
  const some = Array.from({ length: Math.floor((end - start) / STEP) + 1 }, (_, i) => look(start + i * STEP)).filter((q) => q !== undefined);
  why.all++;
  why.dark += +some.some((q) => q.sun < DARK);
  why.sunlit += +some.some((q) => q.seen.daylight > 1.5);
  why.both += +(good.length > 0);
  if (good.length < 4) continue;
  count++;
  const a = good[0]!,
    b = good.at(-1)!,
    high = good.reduce((x, y) => (y.seen.direction[2] > x.seen.direction[2] ? y : x));
  const wind = ({ seen }: typeof a) => WINDS[Math.round(horizontal(seen.direction).azimuth / DEG / 45) % 8]!,
    up = ({ seen }: typeof a) => whole(horizontal(seen.direction).elevation / DEG),
    phase = ({ seen }: typeof a) => seen.phaseAngle / DEG,
    speed = Math.max(...good.slice(1).map((q, i) => angle(q.seen.direction, good[i]!.seen.direction) / DEG / (STEP / 1000)));
  const all = good.map(phase);
  for (let p = Math.floor(Math.min(...all) / 10); p * 10 <= Math.max(...all); p++) phases[p]!++;
  console.log(
    `${new Date(a.ms).toISOString().slice(0, 10)}  ${clock(a.ms)}  ${clock(b.ms)}  ${up(a)}${up(high)}${up(b)}  ${`${wind(a)}-${wind(high)}-${wind(b)}`.padEnd(9)} ${whole(Math.min(...all))}–${whole(Math.max(...all)).trim().padEnd(4)}  ${whole(Math.min(...good.map((q) => q.seen.distanceKm)))}–${whole(Math.max(...good.map((q) => q.seen.distanceKm))).trim().padEnd(5)}  ${speed.toFixed(2)}`,
  );
}
console.log(
  `Over 20° it comes ${why.all} times until ${new Date(to).toISOString().slice(0, 10)}: ${why.dark} under a dark sky, ${why.sunlit} in the whole Sun, ${why.both} with both at once.`,
);
console.log(`${count} passes to photograph. Of them have a phase of`);
console.log(phases.map((n, i) => (n ? `${i * 10}–${i * 10 + 10}°: ${n}` : '')).filter(Boolean).join(', '));
