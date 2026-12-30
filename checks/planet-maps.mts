// The planets with a map of their surface, as the renderer draws them, against an observer who follows every ray from the
// sky, the map's own file and the published law of reflection (planet-map-model.ts): bands and spots, the darkening toward the
// limb, the phase, the rings with their shadows, and the magnitude that all of it adds up to.
//   node --experimental-transform-types checks/planet-maps.mts [case] [--shard=1/2]
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tolerance } from '../spec/semantics.ts';
import type { Sky } from '../src/astro/sky.ts';
import type { RenderState } from '../src/render/frame.ts';
import type { Inspected } from '../src/render/inspect.ts';
import type { View } from '../src/render/projection.ts';
import type { Options, Place } from '../src/render/state.ts';
import { benign, launchChrome, openSky, root, startServer } from './browser.mts';
import type { Shot } from './observer-model.ts';
import type { MappedCase } from './planet-map-model.ts';
import { pool } from './pool.ts';
import { named, shard } from './shard.ts';

const CASES: MappedCase[] = [
  ...[5, 12, 40, 150].map((radius): MappedCase => ({
    name: 'opposition',
    planet: 'jupiter',
    t: '2026-01-14T23:00:00Z',
    radius,
  })),
  { name: 'through the air', planet: 'jupiter', t: '2026-01-14T23:00:00Z', radius: 40, instrument: 2 },
  // The rings from the south, nearly from the side; open; and from the side that the Sun does not light.
  ...[8, 50].map((radius): MappedCase => ({
    name: 'narrow rings',
    planet: 'saturn',
    t: '2026-10-04T23:30:00Z',
    radius,
  })),
  ...[30, 60].map((radius): MappedCase => ({
    name: 'open rings',
    planet: 'saturn',
    t: '2032-12-24T23:30:00Z',
    radius,
  })),
  { name: 'open rings', planet: 'saturn', t: '2032-12-24T23:30:00Z', radius: 8, thin: true },
  { name: 'rings aside', planet: 'saturn', t: '2032-09-24T04:00:00Z', radius: 50 },
  { name: 'dark rings', planet: 'saturn', t: '2025-04-20T08:00:00Z', radius: 40 },
  { name: 'opposition', planet: 'mars', t: '2027-02-19T23:30:00Z', radius: 60 },
  { name: 'gibbous', planet: 'mars', t: '2026-11-20T05:30:00Z', radius: 60 },
  { name: 'pole on', planet: 'uranus', t: '2026-11-25T23:30:00Z', radius: 30 },
  { name: 'opposition', planet: 'neptune', t: '2026-09-26T23:30:00Z', radius: 30 },
];
/** Mean error over the pixels judged, of their light in Y and in the worst of the four channels, and that of the whole. */
const LIMITS = {
  l1: tolerance('display.planet.image'),
  channels: tolerance('display.planet.image', 'channels'),
  flux: tolerance('display.planet.image', 'flux'),
};
const THIN = {
  ...LIMITS,
  l1: tolerance('display.planet.image', 'thinRings'),
  flux: tolerance('display.planet.image', 'thinRingsFlux'),
};
const WIDTH = 640,
  HEIGHT = 360;
interface Runtime {
  renderer: RenderState & Inspected;
  sky: Sky;
  state: { view: View; options: Options; place: Place };
  show(q: string): Promise<void>;
}
const { server, url } = await startServer(5236);
const browser = await launchChrome();
const observer = pool<typeof import('./planet-map-model.ts')>(new URL('./planet-map-model.ts', import.meta.url));
const errors: string[] = [],
  rows: object[] = [],
  failures: string[] = [];
try {
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !benign(m.text())) errors.push(m.text());
  });
  const labelOf = (c: MappedCase) => `${c.planet}, ${c.name}, r=${c.radius}${c.instrument ? `, ${c.instrument}″` : ''}`;
  let opened = false;
  const judged: { label: string; limits: typeof LIMITS; verdict: ReturnType<typeof observer.run<'judge'>> }[] = [];
  for (const c of shard(CASES.filter((c) => labelOf(c).includes(named[0] ?? '')))) {
    const label = labelOf(c);
    // Wide enough for the map to be asked for.
    const scene = `t=${c.t}&lat=-10&lon=0&h=0&look=${c.planet}&fov=0.03&rate=0&terrain=0&milkyway=0&labels=0&glare=0&eye=0`;
    if (!opened) await openSky(page, `${url}?${scene}&land=field&seeing=0&presentation=native`);
    opened = true;
    const shot = await page.evaluate(
      async ({ c, scene }) => {
        const { stellune } = window as unknown as { stellune: Runtime };
        holdFrames(false);
        await stellune.show(scene);
        const { renderer: r, state, sky } = stellune,
          index = sky.planets.findIndex((p) => p.name === c.planet),
          body = sky.planets[index]!;
        for (let i = 0; !r.points.maps.shows(index); i++) {
          if (i > 600) throw new Error(`No map of ${c.planet}`);
          await new Promise((done) => setTimeout(done, 100));
        }
        holdFrames(true);
        r.points.probe = { body: index };
        const height = r.targets!.height,
          apparent = r.apparent(body.direction);
        const view = {
          fov: 2 * Math.atan((body.angularRadius * height) / 2 / c.radius),
          elevation: Math.asin(apparent[2]),
          azimuth: Math.atan2(apparent[0], apparent[1]),
        };
        r.readapt();
        r.render(
          sky,
          view,
          { ...state.options, seeing: 0, instrument: c.instrument ?? 0, planetMaps: true },
          0,
          123.456,
          1,
        );
        const { width } = r.targets!,
          pixelAngle = r.view.pixelAngle;
        const [image, meter] = await Promise.all([r.readScene(0, 0, width, height, 'points'), r.readAdaptation()]);
        return {
          view,
          width,
          height,
          apparent,
          pixelAngle,
          exposure: meter[0]!,
          pixels: image.data,
          direction: body.direction,
          toSun: body.toSun,
          enuToBody: body.enuToBody,
          distance: body.distanceKm,
          flux: Array.from(r.frame.lighting.planets[index]!.irradiance),
          place: JSON.parse(JSON.stringify(state.place)) as Place,
          tdbSec: sky.instant.tdbSec,
        } satisfies Shot & { tdbSec: number };
      },
      { c, scene },
    );
    judged.push({ label, limits: c.thin ? THIN : LIMITS, verdict: observer.run('judge', label, c, shot) });
  }
  for (const { label, limits, verdict } of judged) {
    const { row, said } = await verdict,
      missed: string[] = (Object.keys(limits) as (keyof typeof limits)[]).filter((k) => !(row[k] <= limits[k]));
    // The observer's own sum over the map: the light of the whole planet.
    if (!(Math.abs(row.total[1]! - 1) < 1e-9)) missed.push('total');
    rows.push({ ...row, missed });
    if (missed.length) failures.push(`${label}: ${missed.join(', ')}`);
    console.log(said + (missed.length ? '  MISSED ' + missed.join(', ') : ''));
  }
} finally {
  await observer.close();
  await browser.close();
  await server.close();
}
mkdirSync(root + 'checks/out', { recursive: true });
writeFileSync(root + 'checks/out/planet-maps.json', JSON.stringify(rows, null, 1));
assert.deepEqual(errors, []);
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log('ok:', rows.length, 'mapped planets as an independent observer sees them');
