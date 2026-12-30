// GPU regression for a scene that used to depend on whether the Milky Way texture had ever loaded.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tolerance } from '../spec/semantics.ts';
import { centrePixelAngle } from '../src/render/projection.ts';
import { depthPerMagnitude, screen } from '../src/physics/extinction.ts';
import line from '../src/physics/line.json' with { type: 'json' };
import anchors from '../tests/fixtures/line-wcs.json' with { type: 'json' };
import type { RenderState } from '../src/render/frame.ts';
import type { Inspected } from '../src/render/inspect.ts';
import { benign, launchChrome, openSky, startServer } from './browser.mts';

const common = 'rate=0&terrain=0&labels=0&glare=1&az=0&el=90&fov=20';
const day = `t=2026-09-11T15:40:00Z&${common}`;
const night = `t=2026-09-11T19:00:00Z&${common}`;
const galaxy = '**/data/milkyway.avif';
type App = {
  renderer: RenderState & Inspected;
  show(query: string): Promise<void>;
  sky: { instant: { utcMs: number } };
};

const { server, url } = await startServer(5197);
const browser = await launchChrome();
let release!: () => void;
const gate = new Promise<void>((resolve) => {
  release = resolve;
});
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !benign(m.text())) errors.push(m.text());
  });
  let requests = 0;
  await page.route(galaxy, async (route) => {
    requests++;
    await gate;
    await route.continue();
  });
  await openSky(page, `${url}?${day}`);
  const show = (query: string) =>
    page.evaluate((q) => (window as unknown as { stellune: App }).stellune.show(q), query);
  const read = () =>
    page.evaluate(async () => {
      const { renderer } = (window as unknown as { stellune: App }).stellune;
      const { width, height } = renderer.targets!;
      const read = (target: 'scene' | 'mask') => renderer.readScene(width / 2 - 6, height / 2 - 6, 12, 12, target);
      const [adaptation, scene, mask] = await Promise.all([renderer.readAdaptation(), read('scene'), read('mask')]);
      return { physical: Array.from(scene.data, (v) => v / adaptation[13]!), mask: Array.from(mask.data) };
    });
  await show(day);
  const coldDay = await read();
  assert.equal(requests, 0, 'Daylight must not request the Galactic map');
  assert.ok(coldDay.physical.every(Number.isFinite) && coldDay.physical.some((channel) => channel > 0));

  const requested = page.waitForRequest(galaxy, { timeout: 180_000 });
  const showNight = show(night);
  await Promise.race([
    requested,
    showNight.then(() => {
      assert.ok(requests > 0, 'The night sky must request its Galactic map');
    }),
  ]);
  await page.waitForFunction(
    (utcMs) => {
      const app = (window as unknown as { stellune: App }).stellune;
      return app.sky.instant.utcMs === utcMs && app.renderer.frame.lighting.sky === app.sky;
    },
    Date.parse('2026-09-11T19:00:00Z'),
    { timeout: 180_000 },
  );
  release();
  await showNight;
  const litNight = await read();
  await show(night + '&milkyway=0');
  const unlitNight = await read();
  assert.ok(
    litNight.physical.some((channel, i) => i % 4 === 1 && channel > unlitNight.physical[i]! + 1e-5),
    'A resident Milky Way must contribute luminance at night',
  );
  assert.deepEqual(litNight.mask, unlitNight.mask, 'The map must leave the sky mask intact');

  await show(day);
  assert.deepEqual(
    await read(),
    coldDay,
    'The physical daytime patch and mask must be identical before and after the map arrives',
  );
  await show(night);
  assert.deepEqual(
    await read(),
    litNight,
    'Returning to the night sky must restore the original Galactic contribution',
  );
  assert.equal(requests, 1, 'The map should be reused when the night sky returns');
  const field = 't=2026-06-14T00:00:00Z&lat=-24&lon=0&rate=0&look=B%2068&fov=0.2&terrain=0&refraction=0&labels=0';
  const sample = async (enabled: number) => {
    await show(field + '&milkyway=' + enabled);
    return page.evaluate(async () => {
      const { renderer: r } = (window as unknown as { stellune: App }).stellune;
      const [row, a] = await Promise.all([r.readScene(220, 180, 201, 1, 'scene'), r.readAdaptation()]);
      return Array.from(
        row.data.filter((_, i) => i % 4 === 1),
        (v) => v / a[13]!,
      );
    });
  };
  const on = await sample(1),
    off = await sample(0);
  const signal = on.map((y, i) => y - off[i]!);
  const outside = Math.min(signal[0]!, signal[200]!);
  console.log('Galactic Y outside and through screen', outside, signal[100]);
  assert.ok(outside > 1e-5 && Math.abs(signal[100]!) < 0.01 * outside);
  assert.ok(off[100]! > 0, 'Local sky remains visible');
  // Unit incident radiance isolates extinction from Gaia mip changes and half-float cancellation.
  const code =
    ['common', 'atmosphere', 'scene']
      .map((name) => readFileSync(new URL('../src/render/shaders/' + name + '.wgsl', import.meta.url), 'utf8'))
      .join('\n') +
    `
    @group(0) @binding(10) var<storage, read> grids: array<vec4f>;
    struct Result { loss: S16, line: f32, position: vec2f };
    @group(0) @binding(11) var<storage, read_write> losses: array<Result>;
    @compute @workgroup_size(8, 8)
    fn probe(@builtin(global_invocation_id) id: vec3u) {
      let grid = grids[id.z];
      let offset = vec2f(id.xy) - grid.w + grid.xy;
      let field = fields[0];
      let width = max(0.55, grid.z / field.stepSize);
      let p = offset * width + 0.5 * (f32(field.side) - 1.0);
      losses[(id.z * 128u + id.y) * 128u + id.x] = Result(screenLoss(screens[0], offset * grid.z, vec2f(grid.z)),
        fieldMean(field, p, width) * field.spectrum.c.w * width * width, vec2f(0.0));
      if (id.z == 0u && id.y == 0u && id.x < arrayLength(&grids) - gridCount) {
        losses[id.x].position = fieldPixel(field, galacticDirection(grids[gridCount + id.x].xyz));
      }
    }`;
  const grids = [
    [0.2, 360],
    [0.5, 720],
    [5, 480],
    [10, 360],
    [45, 720],
    [120, 360],
  ].flatMap(([deg, rows]) =>
    [
      [0, 0],
      [0.25, 0.375],
      [0.5, 0.5],
    ].map(([x, y]) => [x!, y!, centrePixelAngle((deg! * Math.PI) / 180, rows!), 64]),
  );
  const { integrals, positions } = await page.evaluate(
    async ({ code, grids, anchors, radius }) => {
      const { device, scene } = (window as unknown as { stellune: App }).stellune.renderer;
      const sky = (window as unknown as { stellune: { sky: import('../src/astro/sky.ts').Sky } }).stellune.sky;
      const { starDirection } = (await import(
        new URL('/src/astro/sky.ts', location.href).href
      )) as typeof import('../src/astro/sky.ts');
      const rays = anchors.map((a) => [...starDirection(sky, a.icrs as [number, number, number], [0, 0, 0], 0), 0]);
      code = 'const gridCount = ' + grids.length + 'u;\n' + code;
      const B = GPUBufferUsage;
      const size = grids.length * 128 * 128 * 80;
      const input = device.createBuffer({ size: (grids.length + rays.length) * 16, usage: B.STORAGE | B.COPY_DST });
      const output = device.createBuffer({ size, usage: B.STORAGE | B.COPY_SRC });
      const staging = device.createBuffer({ size, usage: B.MAP_READ | B.COPY_DST });
      device.queue.writeBuffer(input, 0, new Float32Array([...grids, ...rays].flat()));
      const pipeline = await device.createComputePipelineAsync({
        layout: 'auto',
        compute: { module: device.createShaderModule({ code }), entryPoint: 'probe' },
      });
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(
        0,
        device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [input, output].map((buffer, i) => ({ binding: 10 + i, resource: { buffer } })),
        }),
      );
      const { fields, screens, samples } = scene.diffuse;
      pass.setBindGroup(
        1,
        device.createBindGroup({
          layout: pipeline.getBindGroupLayout(1),
          entries: [
            { binding: 0, resource: { buffer: scene.uniform } },
            ...[fields, screens, samples].map((buffer, i) => ({ binding: 11 + i, resource: { buffer } })),
          ],
        }),
      );
      pass.dispatchWorkgroups(16, 16, grids.length);
      pass.end();
      encoder.copyBufferToBuffer(output, 0, staging, 0, size);
      device.queue.submit([encoder.finish()]);
      await staging.mapAsync(GPUMapMode.READ);
      const data = new Float32Array(staging.getMappedRange());
      const sums = grids.map((grid, k) => {
        const sum = Array<number>(16).fill(0);
        const pixels: { x: number; y: number; loss: number[] }[] = [];
        let flux = 0;
        for (let i = 0; i < 128 * 128; i++) {
          const offset = (k * 128 * 128 + i) * 20;
          for (let b = 0; b < 16; b++) sum[b]! += data[offset + b]! * grid[2]! ** 2;
          flux += data[offset + 16]!;
          const x = (i % 128) - grid[3]! + grid[0]!,
            y = Math.floor(i / 128) - grid[3]! + grid[1]!;
          if (grid[2]! > radius / 4 && (Math.max(Math.abs(x), Math.abs(y)) - 0.5) * grid[2]! < radius)
            pixels.push({ x, y, loss: [...data.subarray(offset, offset + 16)] });
        }
        return { sum, flux, pixels };
      });
      const positions = anchors.map((_, i) => [data[i * 20 + 18]!, data[i * 20 + 19]!] as const);
      for (const buffer of [input, output, staging]) buffer.destroy();
      return { integrals: sums, positions };
    },
    { code, grids, anchors, radius: screen.radius },
  );
  const residual = Math.max(
    ...positions.map(([x, y], i) => {
      const a = anchors[i]!;
      assert.equal(line.rayleigh[a.y * line.n + a.x], a.intensity);
      return (Math.hypot(x - a.x, y - a.y) * line.step * 648000) / Math.PI;
    }),
  );
  console.log('WCS residual arcsec', residual);
  assert.ok(residual < tolerance('observation.line.position'));
  /** What the screen takes of unit light at r, in its radii. */
  const deficit = (depth: number, r: number) => {
    const k = Math.floor(r * 15);
    return r < 1 ? -Math.expm1(-depth * (screen.av[k]! + (screen.av[k + 1]! - screen.av[k]!) * (r * 15 - k))) : 0;
  };
  const expected = depthPerMagnitude.map((depth) => {
    let sum = 0;
    const n = 15000;
    for (let i = 0; i < n; i++) sum += ((i + 0.5) / n) * deficit(depth, (i + 0.5) / n);
    return (sum * 2 * Math.PI * screen.radius ** 2) / n;
  });
  const inputFlux =
    ((line.rayleigh.reduce((s, v) => s + v, 0) * 1e10) / (4 * Math.PI)) * ((6.62607015e-34 * 299792458) / 656.28e-9);
  const lineError = Math.max(...integrals.map(({ flux }) => Math.abs((flux * 25) / inputFlux - 1)));
  console.log('Line flux worst relative error', lineError);
  assert.ok(lineError < tolerance('observation.line'));
  const worst = Math.max(...integrals.flatMap((row) => row.sum.map((v, b) => Math.abs(v / expected[b]! - 1))));
  console.log('Screen deficit worst relative error', worst);
  assert.ok(worst <= tolerance('observation.deficit'));
  // The sum does not see a deficit in the wrong pixel. Where a pixel holds much of the screen, it has its own integral.
  const single = integrals.map(({ pixels }, k) => {
    const pitch = grids[k]![2]! / screen.radius;
    let worst = 0;
    for (const { x, y, loss } of pixels) {
      const low = [x, y].map((v) => Math.max(-1, (v - 0.5) * pitch)),
        span = [x, y].map((v, i) => Math.min(1, (v + 0.5) * pitch) - low[i]!),
        [nx, ny] = span.map((v) => Math.ceil(200 * v)) as [number, number];
      const sum = Array<number>(16).fill(0);
      for (let i = 0; i < nx * ny; i++) {
        const u = low[0]! + (span[0]! * ((i % nx) + 0.5)) / nx,
          v = low[1]! + (span[1]! * (Math.floor(i / nx) + 0.5)) / ny,
          r = Math.hypot(u, v);
        if (r < 1) for (let b = 0; b < 16; b++) sum[b]! += deficit(depthPerMagnitude[b]!, r);
      }
      const share = (span[0]! * span[1]!) / (nx * ny * pitch ** 2);
      for (let b = 0; b < 16; b++) worst = Math.max(worst, Math.abs(loss[b]! - sum[b]! * share));
    }
    return { pitch, pixels: pixels.length, worst };
  });
  console.log('Screen deficit, worst error of a pixel as a share of its light');
  console.table(single);
  assert.ok(single.every(({ pitch, pixels }) => pixels || pitch <= 0.25));
  assert.ok(Math.max(...single.map(({ worst }) => worst)) <= tolerance('observation.deficit'));
  // Exercise the caller too. At 24° the entire diameter is smaller than a pixel.
  const wide = field.replace('fov=0.2', 'fov=24');
  await show(wide);
  const absorbed = await read();
  const changeDepth = (values: number[]) =>
    page.evaluate((values) => {
      const { renderer } = (window as unknown as { stellune: App }).stellune;
      // Change only Screen.spectrum after its two geometry rows. Keep the same background estimate.
      renderer.device.queue.writeBuffer(renderer.scene.diffuse.screens, 32, new Float32Array(values));
      renderer.invalidateSky();
    }, values);
  try {
    await changeDepth(depthPerMagnitude.map(() => 0));
    await show(wide);
    const clear = await read();
    const deficit = clear.physical.reduce((sum, v, i) => (i % 4 === 1 ? sum + v - absorbed.physical[i]! : sum), 0);
    console.log('Subpixel Y deficit', deficit);
    assert.ok(deficit > 1e-5, 'The scene must apply extinction even below one pixel');
  } finally {
    await changeDepth(depthPerMagnitude);
  }
  const nebula = 't=2026-08-12T22:00:00Z&lat=45&lon=0&look=NGC%207000&fov=4&rate=0&terrain=0&labels=0&milkyway=0';
  await openSky(page, url + '?' + nebula + '&probe=emission');
  const patch = async () => {
    await show(nebula);
    return page.evaluate(async () => {
      const { renderer: r } = (window as unknown as { stellune: App }).stellune;
      const [img, a] = await Promise.all([r.readScene(180, 40, 280, 280), r.readAdaptation()]);
      return Array.from(
        img.data.filter((_, i) => i % 4 === 1),
        (v) => v / a[13]!,
      );
    });
  };
  const isolated = await patch();
  await page.screenshot({ path: 'checks/out/emission.png' });
  await page.keyboard.press('a');
  const withLine = await patch();
  await page.keyboard.press('b');
  const continuum = await patch();
  const error = isolated.reduce((sum, v, i) => sum + Math.abs(v - (withLine[i]! - continuum[i]!)), 0);
  console.log('Mean emission difference error', error / isolated.length);
  assert.ok(error / isolated.length < 2e-7);
  await page.keyboard.press('d');
  assert.deepEqual(await patch(), isolated);
  const peak = withLine.reduce((max, value, i) => Math.max(max, value - continuum[i]!), 0);
  console.log('Hα peak contribution to Y', peak);
  assert.ok(peak > 1e-6 && peak < 2e-5);

  // Same spectrum through two paths. Two overlapping fields must add to the colour of
  // a point beyond the first 64 lanes, even with no screens and no catalogue identity.
  const colours = await page.evaluate(
    async (direction: [number, number, number]) => {
      const { renderer, sky, state } = (
        window as unknown as {
          stellune: {
            renderer: RenderState;
            sky: import('../src/astro/sky.ts').Sky;
            state: typeof import('../src/app/state/settings.ts').state;
          };
        }
      ).stellune;
      const { RenderState } = (await import(
        new URL('/src/render/frame.ts', location.href).href
      )) as typeof import('../src/render/frame.ts');
      const { inspect } = (await import(
        new URL('/src/render/inspect.ts', location.href).href
      )) as typeof import('../src/render/inspect.ts');
      const { starDirection, ICRS_TO_GALACTIC } = (await import(
        new URL('/src/astro/sky.ts', location.href).href
      )) as typeof import('../src/astro/sky.ts');
      const { mul } = (await import(
        new URL('/src/astro/vec.ts', location.href).href
      )) as typeof import('../src/astro/vec.ts');
      const [x, y, z] = mul(ICRS_TO_GALACTIC, direction);
      const [east, north, up] = starDirection(sky, direction, [0, 0, 0], 0);
      const view = { azimuth: Math.atan2(east, north), elevation: Math.asin(up), fov: 0.01 };
      const fields = [2, 6].map((band, i) => ({
        longitude: Math.atan2(y, x),
        z,
        step: 0.001,
        side: 3,
        samples: Array(9).fill(i + 1),
        spectrum: Array.from({ length: 16 }, (_, b) => (b === band ? 1e-8 : 0)),
      }));
      const spectrum = Array.from({ length: 16 }, (_, b) => (b === 2 ? 1e-14 : b === 6 ? 2e-14 : 0));
      const dark = Array<number>(16).fill(0);
      const points = Array.from({ length: 65 }, (_, i) => ({
        direction,
        spectrum: i === 64 ? spectrum : dark,
        intrinsicFwhm: 0,
      }));
      const canvas = document.createElement('canvas');
      canvas.style.cssText = 'position:fixed;width:128px;height:128px';
      document.body.append(canvas);
      const r = inspect(
        await RenderState.create(renderer.device, canvas, renderer.stars.survey, { points, fields, screens: [] }),
      );
      r.setPlace(state.place);
      const { STAR_DISCS } = (await import(
        new URL('/src/render/starDiscs.ts', location.href).href
      )) as typeof import('../src/render/starDiscs.ts');
      r.points.probe = { body: sky.planets.length + STAR_DISCS + 64 };
      r.render(sky, view, { ...state.options, refraction: false, eye: false, seeing: 0, emissionProbe: 'D' }, 0, 0);
      const colour = async (target: 'scene' | 'points') => {
        const { width, height } = r.targets!;
        const { data } = await r.readScene(width / 2, height / 2, 1, 1, target);
        return Array.from(data, (v) => v / data[1]!);
      };
      return Promise.all([colour('scene'), colour('points')]);
    },
    anchors[0]!.icrs as [number, number, number],
  );
  console.log('Two fields and point 65, XYZV / Y', colours);
  colours[0].forEach((v, i) => assert.ok(Math.abs(v / colours[1][i]! - 1) < 0.005));
  assert.deepEqual(errors, []);
} finally {
  release();
  await browser.close();
  await server.close();
}
console.log('ok: daylight is identical before and after the map loads, and night reuses the map');
