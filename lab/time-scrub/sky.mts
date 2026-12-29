// The sky lit by one source, by the shader of the table (src/render/shaders/skytable.wgsl) and by the one that is shown
// now (skymap.wgsl), in 16 bands over the irradiance of the source. For table.mts and walks.mts.
//
//   node --experimental-strip-types lab/time-scrub/sky.mts <folder> <query of the place> <what> ...
//
// what: steps   few heights of the Sun: straight and bent lines of sight, by different numbers of steps, and today's
//       judge   what one variant of the tables is judged by over another
//       fine    every 1/8 of a degree of the Sun, 65 azimuths: what a table is judged by
//       moon    the spectra of the Moon over that of the Sun, at some instants
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { benign, launchChrome, openSky, root, startServer } from '../../checks/browser.mts';
import { atmosphereProfile } from '../../src/physics/atmosphere.ts';
import { placeColumn } from '../../src/physics/place.ts';
import { sightTable } from '../../src/physics/sight.ts';
import type { RenderState } from '../../src/render/frame.ts';
import type { Place } from '../../src/render/state.ts';

type App = { stellune: { renderer: RenderState; state: { place: Place }; show(query: string): Promise<void> } };
const [folder, query, ...what] = process.argv.slice(2) as [string, string, ...string[]];
mkdirSync(folder, { recursive: true });

/** Elevations of the view, degrees: those of the walks of lab/twilight among them. */
const VIEWS = [89.99, 80, 70, 60, 50, 40, 30, 20, 14, 10, 7, 4.5, 3, 1.5, 0.8, 0.3, 0.05, -0.1, -0.5, -1, -1.5, -2.5, -6];
const range = (from: number, to: number, step: number) =>
  Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => from + i * step);
const FEW = [80, 60, 45, 30, 20, 10, 5, 3, 1, 0, -1, -2, -3, -4, -5, -6, -7.5, -9, -12, -15, -18];
const MANY = [...range(-24, 8, 0.125), ...range(9, 90, 1)];
/** For one variant over another: between the nodes of any table, and those of the walks. */
const JUDGED = [80, 70, 57, 45, 35, 25, 15, 10, 7, 5, 3, 1, 0, -1, -2, -3, -4, -5, -6, -7, -8, -9, -10, -12, -14, -16, -18, -20];

const RAD = Math.PI / 180;
const text = (names: string[]) =>
  names.map((name) => readFileSync(`${root}src/render/shaders/${name}.wgsl`, 'utf8')).join('\n');
const swap = (code: string, from: string, to: string) => {
  assert.equal(code.split(from).length, 2, `${from} is to stand once in the shader`);
  return code.replace(from, () => to);
};
const io = `
  @group(2) @binding(0) var<uniform> asked: vec4f;                 // rows, azimuths, suns
  @group(2) @binding(1) var<storage, read> suns: array<f32>;       // radians
  @group(2) @binding(2) var<storage, read_write> spectra: array<vec4f>;
  @group(2) @binding(3) var<storage, read> views: array<f32>;      // radians
  @compute @workgroup_size(64)
  fn probe(@builtin(global_invocation_id) id: vec3u) {
    let rows = u32(asked.x);
    let azimuths = u32(asked.y);
    let index = id.y * 4096u * 64u + id.x;
    if (index >= rows * azimuths * u32(asked.z)) { return; }
    let row = index / azimuths % rows;
    let sun = suns[index / (azimuths * rows)];
    let phi = PI * f32(index % azimuths) / f32(azimuths - 1u);
    let source = vec3f(cos(sun) * cos(phi), cos(sun) * sin(phi), sin(sun));
    for (var layer = 0u; layer < 4u; layer++) {
      answer(index * 8u + layer, row, source, layer);
    }
  }`;
const table = (steps: number) =>
  swap(text(['common', 'atmosphere', 'skytable']), 'SIGHT_STEPS = 64u', `SIGHT_STEPS = ${steps}u`) +
  io +
  `fn answer(at: u32, row: u32, source: vec3f, layer: u32) {
    let light = scattered(row, source, layer);
    spectra[at] = light.smoothly;
    spectra[at + 4u] = light.haze;
  }`;
/** Today's sky, all of it as smooth. */
const today = (steps: number) => {
  let code = text(['common', 'atmosphere', 'skymap']);
  code = swap(code, 'light(sources.sun, dir, layer)', 'chosenSun(dir)');
  code = swap(code, 'light(sources.moon, dir, layer)', 'noLight()');
  code = swap(code, 'let night = 0.5', 'let night = 0.0');
  code = swap(code, 'return radiance + trans * glow;', 'return radiance;');
  return (
    code +
    io +
    `var<private> chosen: vec3f;
  fn chosenSun(dir: vec3f) -> Light {
    let c = dot(dir, chosen);
    return Light(chosen, vec4f(1.0), vec2f(phaseRayleigh(c), phaseAerosol(c, atmo.aerosolG)));
  }
  fn noLight() -> Light { return Light(vec3f(0.0, 0.0, 1.0), vec4f(0.0), vec2f(0.0)); }
  fn answer(at: u32, row: u32, source: vec3f, layer: u32) {
    chosen = source;
    spectra[at] = skyRadiance(vec3f(cos(views[row]), 0.0, sin(views[row])), ${steps}u, layer);
    spectra[at + 4u] = vec4f(0.0);
  }`
  );
};

const { server, url } = await startServer(5197);
const browser = await launchChrome();
const errors: string[] = [];
try {
  const page = await browser.newPage({ viewport: { width: 321, height: 181 }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() !== 'error' || benign(m.text())) return;
    if (errors.length < 5) console.log('the page:', m.text().slice(0, 800));
    errors.push(m.text());
  });
  const scene = `t=2026-06-21T12:00:00.000Z&rate=0&az=0&el=48&fov=42&terrain=0&milkyway=0&labels=0&${query}`;
  const asked = performance.now();
  await openSky(page, `${url}?${scene}`, { draw: false });
  console.log(`the page with its tables: ${((performance.now() - asked) / 1000).toFixed(1)} s`);
  assert.equal(await page.evaluate(() => document.body.dataset.error), undefined);
  await page.evaluate(() => holdFrames(true));
  // What the tables cost, twice: the first time some programs are compiled.
  for (let i = 0; i < 2; i++) {
    const spent = await page.evaluate(async () => {
      const { renderer, state } = (window as unknown as App).stellune,
        told: [string, number][] = [];
      let last = performance.now();
      const made = await renderer.atmosphere.check(state.place, undefined, {
        follow: (name, done) =>
          done.then(() => {
            const now = performance.now();
            told.push([name, now - last]);
            last = now;
          }),
      });
      made.discard();
      return told;
    });
    console.log(`tables: ${spent.reduce((sum, [, ms]) => sum + ms, 0).toFixed(0)} ms;`, spent.map(([n, ms]) => `${n} ${ms.toFixed(0)}`).join(', '));
  }
  const place = await page.evaluate(() => {
    const { place } = (window as unknown as App).stellune.state;
    return JSON.parse(JSON.stringify({ ...place, site: place.site, atmosphere: place.atmosphere })) as Place;
  });
  const { earthRadiusKm, observerKm } = placeColumn(place.site, place.eyeHeight),
    profile = atmosphereProfile(place.atmosphere);

  const run = async (name: string, code: string, suns: number[], azimuths: number, steps: number, bent: boolean) => {
    const from = performance.now();
    const sight = sightTable(profile, earthRadiusKm, observerKm, {
      elevations: VIEWS.map((e) => e * RAD),
      steps,
      ...(bent ? undefined : { refractivity: 0 }),
    });
    const traced = performance.now();
    const parts: Buffer[] = [];
    const together = Math.max(1, Math.floor(20000 / (VIEWS.length * azimuths)));
    for (let i = 0; i < suns.length; i += together) {
      const some = suns.slice(i, i + together).map((e) => e * RAD);
      const answer = await page.evaluate(
        async ({ code, sight, views, suns, azimuths }) => {
          const { renderer: r } = (window as unknown as App).stellune,
            { device, skyMap, atmosphere } = r,
            B = GPUBufferUsage;
          const read = { type: 'read-only-storage' } as const,
            of = (...buffers: GPUBufferBindingLayout[]) =>
              device.createBindGroupLayout({
                entries: buffers.map((buffer, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE, buffer })),
              });
          const now = code.includes('fn chosenSun'),
            own = now ? skyMap.p.skyLayout : of(read),
            layout = of({ type: 'uniform' }, read, { type: 'storage' }, read);
          const pipeline = await device.createComputePipelineAsync({
            layout: device.createPipelineLayout({ bindGroupLayouts: [skyMap.p.atmoLayout, own, layout] }),
            compute: { module: device.createShaderModule({ code }), entryPoint: 'probe' },
          });
          const buffer = (data: Float32Array<ArrayBuffer>, usage: number) => {
            const made = device.createBuffer({ size: data.byteLength, usage: usage | B.COPY_DST });
            device.queue.writeBuffer(made, 0, data);
            return made;
          };
          const count = views.length * azimuths * suns.length,
            bytes = count * 128;
          const rays = buffer(Float32Array.from(sight), B.STORAGE);
          const buffers = [
            buffer(Float32Array.of(views.length, azimuths, suns.length, 0), B.UNIFORM),
            buffer(Float32Array.from(suns), B.STORAGE),
            device.createBuffer({ size: bytes, usage: B.STORAGE | B.COPY_SRC }),
            buffer(Float32Array.from(views), B.STORAGE),
          ];
          const staging = device.createBuffer({ size: bytes, usage: B.COPY_DST | B.MAP_READ });
          const group = (layout: GPUBindGroupLayout, all: GPUBuffer[]) =>
            device.createBindGroup({ layout, entries: all.map((buffer, binding) => ({ binding, resource: { buffer } })) });
          const encoder = device.createCommandEncoder(),
            pass = encoder.beginComputePass();
          pass.setPipeline(pipeline);
          pass.setBindGroup(0, atmosphere.group);
          pass.setBindGroup(1, now ? skyMap.live.group : group(own, [rays]));
          pass.setBindGroup(2, group(layout, buffers));
          pass.dispatchWorkgroups(Math.min(4096, Math.ceil(count / 64)), Math.ceil(count / 64 / 4096));
          pass.end();
          encoder.copyBufferToBuffer(buffers[2]!, 0, staging, 0, bytes);
          device.queue.submit([encoder.finish()]);
          await staging.mapAsync(GPUMapMode.READ);
          const blob = new Blob([staging.getMappedRange().slice(0)]);
          for (const b of [staging, rays, ...buffers]) b.destroy();
          return new Promise<string>((resolve) => {
            const reader = new FileReader();
            reader.onload = () => resolve((reader.result as string).split(',')[1]!);
            reader.readAsDataURL(blob);
          });
        },
        { code, sight: Array.from(sight), views: VIEWS.map((e) => e * RAD), suns: some, azimuths },
      );
      parts.push(Buffer.from(answer, 'base64'));
    }
    const data = Buffer.concat(parts);
    assert.equal(data.length, suns.length * VIEWS.length * azimuths * 128);
    const values = new Float32Array(data.buffer, data.byteOffset, data.length / 4);
    let least = Infinity;
    for (const v of values) {
      assert.ok(Number.isFinite(v), `${name}: not a number`);
      least = Math.min(least, v);
    }
    writeFileSync(`${folder}/${name}.f32`, data);
    writeFileSync(
      `${folder}/${name}.json`,
      JSON.stringify({ place, topKm: profile.topKm, views: VIEWS, suns, azimuths, steps, bent }),
    );
    console.log(
      `${name}: ${values.length} numbers, the least ${least}; rays ${(traced - from).toFixed(0)} ms, all ${((performance.now() - from) / 1000).toFixed(1)} s`,
    );
  };

  if (what.includes('steps')) {
    for (const steps of [24, 32, 48, 64, 128, 512])
      for (const bent of [false, true]) await run(`${bent ? 'bent' : 'straight'}-${steps}`, table(steps), FEW, 17, steps, bent);
    await run('today-32', today(32), FEW, 17, 32, false);
    await run('today-128', today(128), FEW, 17, 128, false);
  }
  if (what.includes('judge')) {
    await run('bent-64', table(64), JUDGED, 17, 64, true);
    await run('straight-64', table(64), JUDGED, 17, 64, false);
  }
  if (what.includes('fine')) await run('fine', table(64), MANY, 65, 64, true);
  if (what.includes('moon')) {
    const spectra: Record<string, number[]> = {};
    await page.evaluate(() => {
      skipFrames(true);
      holdFrames(false);
    });
    for (const t of [
      '2026-01-03T10:00:00Z',
      '2026-01-07T06:00:00Z',
      '2026-01-10T16:00:00Z',
      '2026-01-14T06:00:00Z',
      '2026-01-17T06:00:00Z',
      '2026-01-20T16:00:00Z',
      '2026-01-26T05:00:00Z',
      '2026-03-03T09:20:00Z',
      '2026-03-03T10:20:00Z',
      '2026-03-03T10:50:00Z',
      '2026-03-03T11:02:00Z',
      '2026-03-03T11:33:00Z',
    ]) {
      await page.evaluate((q) => (window as unknown as App).stellune.show(q), `t=${t}&az=0&el=48&fov=42&labels=0`);
      spectra[t] = await page.evaluate(() => {
        const { sun, moon } = (window as unknown as App).stellune.renderer.frame.lighting;
        return Array.from(moon.irradiance, (v, b) => v / sun.irradiance[b]!);
      });
    }
    writeFileSync(`${folder}/moon.json`, JSON.stringify(spectra, null, 1));
    console.log('moon:', Object.entries(spectra).map(([t, s]) => `${t} ${s.map((v) => v.toExponential(2)).join(' ')}`).join('\n'));
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await server.close();
}
