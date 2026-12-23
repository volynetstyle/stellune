// The planets the renderer draws against an independent observer. The image is rebuilt in Float64 from the sky, the
// published constants, the air and the projection: a ray traced spheroid lit from its own place, through the pixel
// integral of the detector's profile, in lux per pixel for X, Y, Z and the scotopic channel. It shares with the renderer the
// definition of the profile (width, floor, reach), never its disc coordinates, its tangent rotation or its packing.
// The same file runs in a checkout of an older revision, which is how a changed image reference is judged.
//   node --experimental-transform-types checks/observer.mts [case name part]
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import type { Sky } from '../src/astro/sky.ts';
import type { RenderState } from '../src/render/frame.ts';
import type { Inspected } from '../src/render/inspect.ts';
import type { View } from '../src/render/projection.ts';
import type { Options, Place } from '../src/render/state.ts';
import { benign, launchChrome, root, startServer } from './browser.mts';
import type { Case, Shot } from './observer-model.ts';
import { pool } from './pool.ts';
import { FIXTURES } from './surface-fixtures.ts';
import { named, shard } from './shard.ts';

const T = {
  jupiter: '2026-01-14T23:00:00Z',
  venus: '2026-11-20T04:30:00Z',
  saturn: '2026-10-04T23:30:00Z',
  uranus: '2026-11-25T23:30:00Z',
};
const KYIV = { lat: 50.45, lon: 30.52 },
  SOUTH = { lat: -17, lon: 0 };
/** From a point to a resolved disc. */
const RADII = [0.05, 0.3, 0.69, 0.71, 2, 8, 20];
/** By place, as a new one takes the page some seconds. */
const CASES: Case[] = [
  // The scenes of check:invariants that show a planet.
  { name: 'scene jupiter', planet: 'jupiter', t: '2026-06-21T19:20:00Z', ...KYIV, fov: 0.3, seeing: 2 },
  { name: 'scene noon', planet: 'venus', t: '2026-06-21T09:30:00Z', ...KYIV, fov: 2 },
  { name: 'scene twilight', planet: 'venus', t: '2026-06-21T19:05:00Z', ...KYIV, fov: 90 },
  { name: 'scene twilight', planet: 'jupiter', t: '2026-06-21T19:05:00Z', ...KYIV, fov: 90 },
  // Both seasons of phase: the full disc, and further below the crescent.
  ...RADII.map((radius) => ({ name: 'opposition', planet: 'jupiter', t: T.jupiter, ...SOUTH, radius })),
  { name: 'wide profile', planet: 'jupiter', t: T.jupiter, ...SOUTH, radius: 8, instrument: 60 },
  { name: 'off axis', planet: 'jupiter', t: T.jupiter, ...SOUTH, fov: 40, off: [1.2, 0.7] },
  // Three models over the same primitives, through the production buffers and passes.
  { name: 'banded', planet: 'jupiter', t: T.jupiter, ...SOUTH, radius: 3, surface: 'jupiter' },
  { name: 'banded', planet: 'jupiter', t: T.jupiter, ...SOUTH, radius: 15, surface: 'jupiter' },
  { name: 'banded', planet: 'jupiter', t: T.jupiter, ...SOUTH, radius: 110, surface: 'jupiter' },
  ...RADII.map((radius): Case => ({ name: 'crescent', planet: 'venus', t: T.venus, radius, off: [0.13, -0.21] })),
  { name: 'off axis', planet: 'saturn', t: T.saturn, fov: 8, off: [-1.4, -0.8] },
  { name: 'tilted', planet: 'saturn', t: T.saturn, radius: 12, off: [0.4, 0.3] },
  { name: 'half phase', planet: 'mercury', t: '2026-02-19T18:00:00Z', radius: 6 },
  { name: 'pole on', planet: 'uranus', t: T.uranus, radius: 12 },
  { name: 'granulated', planet: 'uranus', t: T.uranus, radius: 12, surface: 'sun' },
  { name: 'granulated', planet: 'uranus', t: T.uranus, radius: 2500, surface: 'sun', size: 0.05 },
];
const WIDTH = 640,
  HEIGHT = 360;
const wanted = named[0] ?? '';
interface Runtime {
  renderer: RenderState & Inspected;
  sky: Sky;
  state: { view: View; options: Options; place: Place };
  show(q: string): Promise<void>;
}
const { server, url } = await startServer(5210);
const browser = await launchChrome();
const observer = pool<typeof import('./observer-model.ts')>(new URL('./observer-model.ts', import.meta.url));
const errors: string[] = [],
  rows: object[] = [],
  failures: string[] = [];
try {
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !benign(m.text())) errors.push(m.text());
  });
  const labelOf = (c: Case) => `${c.name} ${c.planet} ${c.radius ? 'r=' + c.radius : 'fov=' + c.fov}`;
  /** The sky of a case, in the page that is open. One of an older revision keeps its place, and is opened again. */
  let opened = false;
  const open = async ({ t, planet, lat = 0, lon = 0 }: Case) => {
    const scene = `t=${t}&lat=${lat}&lon=${lon}&h=0&look=${planet}&fov=5&rate=0&terrain=0&milkyway=0&labels=0&glare=0&eye=0`;
    const at =
      opened &&
      (await page.evaluate(async (scene) => {
        const { stellune } = window as unknown as { stellune: Runtime };
        holdFrames(false);
        await stellune.show(scene);
        return stellune.sky.site;
      }, scene));
    if (at && at.latitude === lat && at.longitude === lon) return;
    await page.goto(`${url}?${scene}&land=field&seeing=0&presentation=native`);
    await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, {
      timeout: 180_000,
    });
    assert.equal(await page.evaluate(() => document.body.dataset.error), undefined);
    opened = true;
  };
  // While one planet is judged, the next is drawn.
  const judged: { label: string; verdict: ReturnType<typeof observer.run<'judge'>> }[] = [];
  for (const c of shard(CASES.filter((c) => labelOf(c).includes(wanted)))) {
    const label = labelOf(c);
    await open(c);
    const shot: Shot = await page.evaluate(
      async ({ c, surface }) => {
        const { renderer: r, state, ...now } = (window as unknown as { stellune: Runtime }).stellune;
        holdFrames(true);
        const index = now.sky.planets.findIndex((p) => p.name === c.planet),
          height = r.targets!.height;
        r.points.probe = { body: index };
        // The body keeps its surface brightness. With its own flux over the larger disc it fell to a hundred of the
        // smallest steps of half-float, and the check measured their rounding.
        const larger = (p: Sky['planets'][number], angularRadius: number) => ({
          ...p,
          angularRadius,
          magnitude: p.magnitude - 5 * Math.log10(angularRadius / p.angularRadius),
        });
        const planets = now.sky.planets.map((p, i) => (c.size && i === index ? larger(p, c.size) : p)),
          sky = c.size ? { ...now.sky, planets } : now.sky,
          body = planets[index]!;
        const apparent = r.apparent(body.direction),
          [x, y] = c.off ?? [0, 0];
        const fov = c.fov ? (c.fov * Math.PI) / 180 : 2 * Math.atan((body.angularRadius * height) / 2 / c.radius!);
        // Turn the camera so that the planet stands off the axis. The exact place comes from the projection.
        const half = Math.tan(Math.min(fov, 1) / 2);
        const view = {
          fov,
          elevation: Math.asin(apparent[2]) - Math.atan(y * half),
          azimuth:
            Math.atan2(apparent[0], apparent[1]) -
            Math.atan(x * half) / Math.max(0.2, apparent[2] < 1 ? Math.sqrt(1 - apparent[2] ** 2) : 1),
        };
        const lighting = r.frame.lighting,
          planet = lighting.planets[index]!;
        if (planet.surface !== surface || c.size) {
          planet.surface = surface;
          lighting.sky = undefined; // light it again
        }
        r.readapt();
        const options = { ...state.options, seeing: c.seeing ?? 0, instrument: c.instrument ?? 0 };
        r.render(sky, view, options, 0, 123.456, 1);
        // Before another frame changes them.
        const { width } = r.targets!,
          pixelAngle = r.view.pixelAngle;
        const [image, meter] = await Promise.all([r.readScene(0, 0, width, height, 'points'), r.readAdaptation()]);
        const lit = r.frame.lighting.planets[index]!;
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
          flux: Array.from(lit.irradiance),
          place: JSON.parse(JSON.stringify(state.place)) as Place,
        };
      },
      { c, surface: c.surface && FIXTURES[c.surface] },
    );

    judged.push({ label, verdict: observer.run('judge', label, c, shot) });
  }
  for (const { label, verdict } of judged) {
    const { row, missed, said } = await verdict;
    rows.push({ ...row, missed });
    if (missed.length) failures.push(`${label}: ${missed.join(', ')}`);
    console.log(said);
  }
} finally {
  await observer.close();
  await browser.close();
  await server.close();
}
mkdirSync(root + 'checks/out', { recursive: true });
writeFileSync(root + 'checks/out/observer.json', JSON.stringify(rows, null, 1));
assert.deepEqual(errors, []);
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log('ok:', rows.length, 'planets as an independent observer sees them');
