// Compare the live shader, its projected HDR image and the observer with independent calculations.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tolerance } from '../spec/semantics.ts';
import { BAND_CENTRE_NM, CIE_X, CIE_Y, CIE_Z, CIE_V_SCOTOPIC } from '../src/physics/spectralData.ts';
import type { RenderState } from '../src/render/frame.ts';
import type { Inspected } from '../src/render/inspect.ts';
import { checkAdaptation } from './adaptation.mts';
import { benign, launchChrome, root, startServer } from './browser.mts';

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
const code =
  ['common', 'atmosphere', 'skymap']
    .map((name) => readFileSync(root + 'src/render/shaders/' + name + '.wgsl', 'utf8'))
    .join('\n') +
  `
  @group(2) @binding(0) var<storage, read> rays: array<vec4f>;
  @group(2) @binding(1) var<storage, read_write> spectra: array<vec4f>;
  @compute @workgroup_size(4)
  fn probe(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) layer: u32) {
    spectra[group.x * 4u + layer] = skyRadiance(rays[group.x].xyz, 32u, layer);
  }`;
const weights = [CIE_X, CIE_Y, CIE_Z, CIE_V_SCOTOPIC];
const integrate = (bands: number[]) =>
  weights.map((w, c) => bands.reduce((sum, v, b) => sum + v * w[b]!, 0) * (c === 3 ? 1700 : 683));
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
  projection: number[] = [];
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
      await page.goto(`${url}?${scene}`);
      await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, {
        timeout: 180000,
      });
      opened = true;
    }
    assert.equal(await page.evaluate(() => document.body.dataset.error), undefined);
    const result = await page.evaluate(
      async ({ code, directions }) => {
        const { renderer: r } = (window as unknown as App).stellune;
        holdFrames(true);
        const { device, skyMap, atmosphere } = r;
        const B = GPUBufferUsage;
        const bytes = directions.length * 64;
        const input = device.createBuffer({ size: bytes / 4, usage: B.STORAGE | B.COPY_DST });
        device.queue.writeBuffer(input, 0, Float32Array.from(directions.flatMap((d) => [...d, 0])));
        const output = device.createBuffer({ size: bytes, usage: B.STORAGE | B.COPY_SRC });
        const staging = device.createBuffer({ size: bytes, usage: B.COPY_DST | B.MAP_READ });
        const layout = device.createBindGroupLayout({
          entries: [
            { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
            { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
          ],
        });
        const pipeline = await device.createComputePipelineAsync({
          layout: device.createPipelineLayout({ bindGroupLayouts: [skyMap.p.atmoLayout, skyMap.p.skyLayout, layout] }),
          compute: { module: device.createShaderModule({ code }), entryPoint: 'probe' },
        });
        const encoder = device.createCommandEncoder();
        const pass = encoder.beginComputePass();
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, atmosphere.group);
        pass.setBindGroup(1, skyMap.live.group);
        pass.setBindGroup(
          2,
          device.createBindGroup({
            layout,
            entries: [
              { binding: 0, resource: { buffer: input } },
              { binding: 1, resource: { buffer: output } },
            ],
          }),
        );
        pass.dispatchWorkgroups(directions.length);
        pass.end();
        encoder.copyBufferToBuffer(output, 0, staging, 0, bytes);
        device.queue.submit([encoder.finish()]);
        await staging.mapAsync(GPUMapMode.READ);
        const bands = Array.from(new Float32Array(staging.getMappedRange()));
        for (const buffer of [staging, input, output]) buffer.destroy();
        const frame = await r.readScene(0, 0, 321, 181);
        if (frame.width !== 321 || frame.height !== 181) throw Error('Unexpected canvas size');
        const scale = (await r.readAdaptation())[13]!;
        const pixels: number[][] = [];
        for (let y = 10; y <= 170; y += 40)
          for (let x = 10; x <= 310; x += 50) {
            const i = 4 * (y * 321 + x);
            pixels.push(Array.from(frame.data.subarray(i, i + 4), (value) => value / scale));
          }
        holdFrames(false);
        return { bands, pixels };
      },
      { code, directions },
    );
    for (const [i, reference] of spectra.entries()) {
      const actual = result.bands.slice(16 * i, 16 * (i + 1));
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
    console.log({ hour, aod, az, bands: stats(spectral.slice(-560)), hdr: stats(image.slice(-140)) });
    if (az === 0) await checkAdaptation(page);
  }
  assert.deepEqual(errors, []);
  const byBand = BAND_CENTRE_NM.map((nm, b) => ({ nm, ...stats(spectral.filter((_, i) => i % 16 === b)) }));
  const byChannel = ['X', 'Y', 'Z', 'Vprime'].map((channel, c) => ({
    channel,
    ...stats(image.filter((_, i) => i % 4 === c)),
  }));
  const summary = { spectral: stats(spectral), image: stats(image), projection: stats(projection), byBand, byChannel };
  console.log(summary);
  mkdirSync(root + 'checks/out', { recursive: true });
  writeFileSync(root + 'checks/out/transfer.json', JSON.stringify({ summary, residuals }, null, 2));
  assert.ok(stats(spectral).max < tolerance('sky.radiance'));
  assert.ok(stats(spectral).p95 < tolerance('sky.radiance', 'p95'));
  assert.ok(stats(image).max < tolerance('scene.xyzv'));
  assert.ok(stats(image).p95 < tolerance('scene.xyzv', 'p95'));
  assert.ok(stats(projection).max < tolerance('scene.xyzv', 'projection'));
} finally {
  await browser.close();
  await server.close();
}
