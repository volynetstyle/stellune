// What the live shader answers for twilight: skyRadiance of skymap.wgsl for the suns and directions of check.py, over the Sun's irradiance.
// Only the two sources are swapped for a Sun at a chosen height and none; the tables of the place are the program's own.
// usage: node --experimental-strip-types lab/twilight/program.mts <out.json>
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { benign, launchChrome, openSky, root, startServer } from '../../checks/browser.mts';
import type { RenderState } from '../../src/render/frame.ts';

type App = { stellune: { renderer: RenderState } };
const SUNS = [5, 0, -3, -6, -9];
const ALTITUDE = [1.5, 10, 30, 50, 70];
const AZIMUTH = [0, 22.5, 45, 90, 135, 180];
const views = [...ALTITUDE.flatMap((h) => AZIMUTH.map((a) => [h, a])), [89.99, 0]];
const RAD = Math.PI / 180;
// The Sun stands in the north: x to the east, y to the north, z up.
const towards = (h: number, a: number) => [
  Math.sin(a * RAD) * Math.cos(h * RAD),
  Math.cos(a * RAD) * Math.cos(h * RAD),
  Math.sin(h * RAD),
];
// Pairs of view and Sun, w its irradiance; the last sun is dark and leaves the night's own light.
const pairs = [...SUNS, null].flatMap((sun) =>
  views.flatMap(([h, a]) => [...towards(h!, a!), 0, ...towards(sun ?? 0, 0), sun === null ? 0 : 1]),
);

const swap = (text: string, from: string, to: string) => {
  const parts = text.split(from);
  assert.equal(parts.length, 2, `${from} is to stand once in the shader`);
  return parts.join(to);
};
let code = ['common', 'atmosphere', 'skymap']
  .map((name) => readFileSync(`${root}src/render/shaders/${name}.wgsl`, 'utf8'))
  .join('\n');
code = swap(code, 'light(sources.sun, dir, layer)', 'chosenSun(dir)');
code = swap(code, 'light(sources.moon, dir, layer)', 'noLight()');
code += `
  @group(2) @binding(0) var<storage, read> rays: array<vec4f>;
  @group(2) @binding(1) var<storage, read_write> spectra: array<vec4f>;
  var<private> chosen: vec4f;
  fn chosenSun(dir: vec3f) -> Light {
    let c = dot(dir, chosen.xyz);
    return Light(chosen.xyz, 0.0046524, vec4f(chosen.w), vec2f(phaseRayleigh(c), phaseAerosol(c, atmo.aerosolG)));
  }
  fn noLight() -> Light { return Light(vec3f(0.0, 0.0, 1.0), 0.0046524, vec4f(0.0), vec2f(0.0)); }
  @compute @workgroup_size(4)
  fn probe(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) layer: u32) {
    chosen = rays[2u * group.x + 1u];
    spectra[group.x * 4u + layer] = skyRadiance(rays[2u * group.x].xyz, 32u, layer);
  }`;

const { server, url } = await startServer(5197);
const browser = await launchChrome({ fresh: true });
const errors: string[] = [];
try {
  const page = await browser.newPage({ viewport: { width: 321, height: 181 }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() !== 'error' || benign(m.text())) return;
    if (errors.length < 5) console.log('the page:', m.text().slice(0, 500));
    errors.push(m.text());
  });
  await openSky(
    page,
    `${url}?t=2026-06-21T12:00:00.000Z&rate=0&lat=45&lon=0&h=0&az=0&el=48&fov=42&terrain=0&milkyway=0&labels=0`,
  );
  assert.equal(await page.evaluate(() => document.body.dataset.error), undefined);
  const bands = await page.evaluate(
    async ({ code, pairs }) => {
      const { renderer: r } = (window as unknown as App).stellune;
      holdFrames(true);
      const { device, skyMap, atmosphere } = r;
      const B = GPUBufferUsage;
      const count = pairs.length / 8;
      const input = device.createBuffer({ size: pairs.length * 4, usage: B.STORAGE | B.COPY_DST });
      device.queue.writeBuffer(input, 0, Float32Array.from(pairs));
      const output = device.createBuffer({ size: count * 64, usage: B.STORAGE | B.COPY_SRC });
      const staging = device.createBuffer({ size: count * 64, usage: B.COPY_DST | B.MAP_READ });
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
      pass.dispatchWorkgroups(count);
      pass.end();
      encoder.copyBufferToBuffer(output, 0, staging, 0, count * 64);
      device.queue.submit([encoder.finish()]);
      await staging.mapAsync(GPUMapMode.READ);
      return Array.from(new Float32Array(staging.getMappedRange()));
    },
    { code, pairs },
  );
  const at = (sun: number, view: number) => {
    const i = 16 * (sun * views.length + view);
    return bands.slice(i, i + 16);
  };
  const radiance = SUNS.map((_, s) =>
    views.map((_, v) => {
      const night = at(SUNS.length, v);
      return at(s, v).map((x, b) => x - night[b]!);
    }),
  );
  assert.ok(radiance.flat(2).every((x) => Number.isFinite(x) && x > 0));
  // Written first, so that an error of the page that does not touch these numbers does not lose them.
  writeFileSync(process.argv[2]!, JSON.stringify({ suns: SUNS, views, radiance }));
  assert.deepEqual(errors, []);
  // Nothing of them is said here: whether they may be read is decided by steps 1 and 2.
  console.log(`${radiance.flat(2).length} numbers, all above zero`);
} finally {
  await browser.close();
  await server.close();
}
