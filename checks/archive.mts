// The sky of a narrow field from ESA's own files of Gaia DR4 (src/astro/archive.ts), as they are today: this check needs the
// network, so it is not one of those of a pull request. In an empty and in a crowded part of the sky every page arrives, the stars
// are drawn, their light leaves the scene, and the sum stays what it was. A source is found by its number as the TAP service of ESA has it.
// By day and before the disc of the Moon, where none of those stars could be seen, nothing is asked for.
//   node --experimental-transform-types checks/archive.mts
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import type { Catalog } from '../src/astro/catalog.ts';
import type { RenderState } from '../src/render/frame.ts';
import type { Inspected } from '../src/render/inspect.ts';
import { benign, launchChrome, openSky, startServer } from './browser.mts';

interface Runtime {
  readonly renderer: RenderState & Inspected;
  readonly catalog: Catalog;
  show(query: string): Promise<unknown>;
}

const OUT = 'checks/out/archive';
mkdirSync(OUT, { recursive: true });
const N = 512;
const PLACES = [
  { name: 'pole of the Galaxy', file: 'pole', scene: 't=2026-04-12T00:20:00Z&lat=27.13&lon=0&el=90', fov: 1 },
  { name: 'towards its centre', file: 'centre', scene: 't=2026-07-05T23:00:00Z&lat=-29&lon=0&el=90', fov: 0.03 },
];
const BRIGHT = [
  { name: 'the disc of the Moon', scene: 't=2026-08-28T22:00:00Z&lat=45&lon=0&look=moon&fov=0.1' },
  { name: 'the sky at noon', scene: 't=2026-06-21T12:00:00Z&lat=45&lon=0&az=0&el=60&fov=1' },
];
const COMMON = 'rate=0&terrain=0&labels=0&glare=0&land=field&eye=0&seeing=0&presentation=native&milkyway=1';
const KNOWN = { id: '4057481717933351296', ra: 266.4263490869766, dec: -29.027123965131747, g: 17.371567 };

const { server, url } = await startServer(5247);
const browser = await launchChrome({ archive: true });
const errors: string[] = [];
let begun = 0,
  asked = 0,
  bytes = 0;
try {
  const page = await browser.newPage({ viewport: { width: N, height: N }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'warning') console.log(m.text());
    if (m.type() === 'error' && !benign(m.text())) errors.push(m.text());
  });
  page.on('request', (request) => void (begun += Number(request.url().includes('gea.esac'))));
  page.on('response', async (response) => {
    if (!response.url().includes('gea.esac')) return;
    asked++;
    bytes += Number(response.headers()['content-length'] ?? 0);
  });
  for (const { name, scene } of BRIGHT) {
    // Opened anew: another scene in the same page is first seen with the eye of the last one.
    await openSky(page, `${url}?${scene}&${COMMON}`);
    await page.evaluate(async () => {
      // The eye is read four times a second, and the view is chosen by what it said.
      const until = performance.now() + 4000;
      while (performance.now() < until) await new Promise(requestAnimationFrame);
    });
    assert.equal(begun, 0, `${name}: ${begun} requests for stars that cannot be seen`);
  }
  await openSky(page, `${url}?t=2026-07-05T23:00:00Z&lat=-29&lon=0&el=90&fov=60&rate=0&labels=0&land=field&terrain=0`);
  for (const { name, file, scene: where, fov } of PLACES) {
    const crowded = file === 'centre',
      scene = `${where}&${COMMON}&fov=${fov}`;
    const seen = await page.evaluate(
      async ({ crowded, scene, KNOWN, N }) => {
        const app = (window as unknown as { stellune: Runtime }).stellune,
          { renderer } = app,
          { survey } = app.catalog;
        const settle = async () => {
          for (let quiet = 0; quiet < 5;) {
            await new Promise(requestAnimationFrame);
            quiet = renderer.stars.pending || renderer.stars.distant ? 0 : quiet + 1;
          }
        };
        const sum = async () => {
          const out: number[] = [];
          for (const target of ['points', 'scene'] as const) {
            const [{ data }, a] = await Promise.all([
              renderer.readScene(0, 0, N, N, target),
              renderer.readAdaptation(),
            ]);
            let y = 0;
            for (let i = 0; i < N * N; i++) y += data[4 * i + 1]!;
            out.push(y / a[target === 'scene' ? 13 : 0]! / (N * N));
          }
          return out;
        };
        await app.show(scene);
        // Wait for the index, then for the pages.
        const began = performance.now();
        for (let i = 0; i < 1200 && !renderer.stars.drawnShare.at(-1); i++) await new Promise(requestAnimationFrame);
        await settle();
        const took = performance.now() - began,
          share = [...renderer.stars.drawnShare],
          many = await sum();
        let stars = 0;
        renderer.stars.visit((r, row, id) => void (id >= 2 ** 23 && r[9 * row + 7]! < 99 && stars++));
        const id = crowded ? await survey.find(BigInt(KNOWN.id)) : undefined,
          record = id === undefined ? undefined : [...survey.record(id)!];
        return {
          took,
          share,
          many,
          stars,
          faint: [...renderer.stars.faintLight].reduce((a, b) => a + b, 0),
          id,
          record,
          g: id === undefined ? 0 : survey.measurement(id)!.g,
        };
      },
      { crowded, scene, KNOWN, N },
    );
    await page.screenshot({ path: `${OUT}/${file}.png` });
    console.log(
      name,
      JSON.stringify({ ...seen, record: undefined }),
      `${asked} requests, ${(bytes / 1e6).toFixed(1)} MB`,
    );
    assert.equal(seen.share.at(-1), 1, `${name}: the pages of the view are not all there`);
    assert.ok(seen.stars > 1000, `${name}: ${seen.stars} sources`);
    if (seen.record) {
      const [x, y, z] = seen.record,
        ra = (KNOWN.ra * Math.PI) / 180,
        dec = (KNOWN.dec * Math.PI) / 180;
      const off =
        Math.hypot(x! - Math.cos(dec) * Math.cos(ra), y! - Math.cos(dec) * Math.sin(ra), z! - Math.sin(dec)) * 206265;
      assert.ok(off < 0.2, `the source is ${off}″ from its place`);
      assert.ok(Math.abs(seen.g - KNOWN.g) < 0.001);
    }
    // The same field from our own files: the light of all those stars is in the scene then.
    const plain = await browser.newContext({ viewport: { width: N, height: N }, deviceScaleFactor: 1 });
    await plain.addInitScript(() => void (globalThis.archive = false));
    const other = await plain.newPage();
    await openSky(other, `${url}?${scene}`);
    const few = await other.evaluate(async (N) => {
      const { renderer } = (window as unknown as { stellune: Runtime }).stellune,
        out: number[] = [];
      for (const target of ['points', 'scene'] as const) {
        const [{ data }, a] = await Promise.all([renderer.readScene(0, 0, N, N, target), renderer.readAdaptation()]);
        let y = 0;
        for (let i = 0; i < N * N; i++) y += data[4 * i + 1]!;
        out.push(y / a[target === 'scene' ? 13 : 0]! / (N * N));
      }
      return out;
    }, N);
    await other.screenshot({ path: `${OUT}/${file}-before.png` });
    await plain.close();
    const [a, b] = [seen.many, few].map(([points, glow]) => points! + glow!) as [number, number];
    console.log(
      `  points and scene, cd/m²: ${seen.many.map((x) => x.toExponential(3)).join(' + ')} with the archive, ${few.map((x) => x.toExponential(3)).join(' + ')} without; ${(100 * (a / b - 1)).toFixed(1)} %`,
    );
    assert.ok(seen.many[1]! < few[1]!, `${name}: the scene keeps the light of the stars drawn`);
    // The map of the faint light is smooth, and so small a field is not: the two agree as far as the sky is even.
    assert.ok(Math.abs(a / b - 1) < 0.35, `${name}: the light has changed`);
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await server.close();
}
console.log('ok');
