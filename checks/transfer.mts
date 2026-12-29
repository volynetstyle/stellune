// Compare the live shader, its projected HDR image and the observer with independent calculations.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tolerance } from '../spec/semantics.ts';
import { BAND_CENTRE_NM } from '../src/physics/spectralData.ts';
import type { RenderState } from '../src/render/frame.ts';
import type { Inspected } from '../src/render/inspect.ts';
import { checkAdaptation } from './adaptation.mts';
import { benign, launchChrome, openSky, root, startServer } from './browser.mts';
import { integrate, probeSky } from './sky-probe.ts';

type SkyCase = {
  hour: number;
  aod: number;
  az: number;
  directions: number[][];
  spectra: number[][];
  convergence: number;
};
type App = { stellune: { renderer: RenderState & Inspected; show(query: string): Promise<void> } };
const { skies }: { skies: SkyCase[] } = JSON.parse(readFileSync(root + 'tests/fixtures/transfer.json', 'utf8'));
function stats(values: number[]) {
  assert.ok(values.length && values.every(Number.isFinite));
  const sorted = values.map(Math.abs).sort((a, b) => a - b);
  return {
    count: values.length,
    bias: values.reduce((a, b) => a + b, 0) / values.length,
    p95: sorted[Math.ceil(0.95 * sorted.length) - 1]!,
    max: sorted.at(-1)!,
  };
}

const { server, url } = await startServer(5196);
const browser = await launchChrome({ fresh: true });
const errors: string[] = [];
const residuals = [];
const spectral: number[] = [],
  image: number[] = [],
  projection: number[] = [],
  landscape: number[] = [];
try {
  assert.equal(skies.length, 4);
  // One page, which makes the tables of each air as it comes to it.
  const page = await browser.newPage({ viewport: { width: 321, height: 181 }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !benign(m.text())) errors.push(m.text());
  });
  let opened = false;
  for (const sample of skies) {
    const { hour, aod, az, directions, spectra } = sample;
    assert.ok(sample.convergence < 0.005);
    assert.equal(directions.length, 35);
    assert.equal(spectra.length, directions.length);
    const utc = new Date(Date.UTC(2026, 5, 21, hour)).toISOString();
    const scene = `t=${utc}&rate=0&lat=45&lon=0&h=0&az=${az}&el=48&fov=42&aod=${aod}&terrain=0&milkyway=0&labels=0`;
    if (opened) await page.evaluate((q) => (window as unknown as App).stellune.show(q), scene);
    else {
      await openSky(page, `${url}?${scene}`);
      opened = true;
    }
    assert.equal(await page.evaluate(() => document.body.dataset.error), undefined);
    await page.evaluate(() => holdFrames(true));
    const probed = await probeSky(page, directions);
    const result = await page.evaluate(async () => {
      const { renderer: r } = (window as unknown as App).stellune;
      const frame = await r.readScene(0, 0, 321, 181);
      if (frame.width !== 321 || frame.height !== 181) throw Error('Unexpected canvas size');
      const eye = await r.readAdaptation(),
        scale = eye[13]!;
      // X, Y, Z of the light that the whole sky map sends to the ground, without the Sun's own (adapt.wgsl).
      const seen = r.atmosphere.apparentInto(r.frame.lighting.sun.direction, true, [0, 0, 0]),
        sky = [0, 1, 2].map((c) => Math.PI * eye[42 + c]! - eye[4 + c]! * eye[7]! * seen[2]);
      const pixels: number[][] = [];
      for (let y = 10; y <= 170; y += 40)
        for (let x = 10; x <= 310; x += 50) {
          const i = 4 * (y * 321 + x);
          pixels.push(Array.from(frame.data.subarray(i, i + 4), (value) => value / scale));
        }
      holdFrames(false);
      return { pixels, sky };
    });
    for (const [i, reference] of spectra.entries()) {
      const actual = probed.bands[i]!;
      assert.equal(reference.length, 16);
      assert.equal(actual.length, 16);
      spectral.push(...reference.map((ref, b) => actual[b]! / ref - 1));
      const xyzv = integrate(reference),
        joined = integrate(actual);
      const pixel = result.pixels[i]!;
      residuals.push({ hour, aod, az, ray: directions[i], reference, actual, xyzv, pixel });
      image.push(...xyzv.map((ref, c) => pixel[c]! / ref - 1));
      projection.push(...joined.map((ref, c) => pixel[c]! / ref - 1));
    }
    // The landscape is lit by a table of its own, made with the light field: it has to be the light of this sky.
    const lights = integrate(probed.ground);
    landscape.push(...result.sky.map((ref, c) => lights[c]! / ref - 1));
    console.log({
      hour,
      aod,
      az,
      landscape: landscape.slice(-3),
      bands: stats(spectral.slice(-560)),
      hdr: stats(image.slice(-140)),
    });
    if (az === 0) await checkAdaptation(page);
  }
  assert.deepEqual(errors, []);
  const byBand = BAND_CENTRE_NM.map((nm, b) => ({ nm, ...stats(spectral.filter((_, i) => i % 16 === b)) }));
  const byChannel = ['X', 'Y', 'Z', 'Vprime'].map((channel, c) => ({
    channel,
    ...stats(image.filter((_, i) => i % 4 === c)),
  }));
  const summary = {
    spectral: stats(spectral),
    image: stats(image),
    projection: stats(projection),
    landscape: stats(landscape),
    byBand,
    byChannel,
  };
  console.log(summary);
  mkdirSync(root + 'checks/out', { recursive: true });
  writeFileSync(root + 'checks/out/transfer.json', JSON.stringify({ summary, residuals }, null, 2));
  assert.ok(stats(spectral).max < tolerance('sky.radiance'));
  assert.ok(stats(spectral).p95 < tolerance('sky.radiance', 'p95'));
  assert.ok(stats(image).max < tolerance('scene.xyzv'));
  assert.ok(stats(image).p95 < tolerance('scene.xyzv', 'p95'));
  assert.ok(stats(projection).max < tolerance('scene.xyzv', 'projection'));
  assert.ok(stats(landscape).max < tolerance('ground.skylight'));
} finally {
  await browser.close();
  await server.close();
}
