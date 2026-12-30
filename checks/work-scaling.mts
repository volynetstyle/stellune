// Work of the surface kernel and of the star cull under the perturbations of spec/architecture.md, section 6.
// The served fragment shader writes counts in place of light: evaluated pixels, light evaluations, spatial terms. The
// passes, buffers and geometry are the renderer's. Fixtures are synthetic (surface-fixtures.ts).
//   node --experimental-transform-types checks/work-scaling.mts
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { Surface } from '../src/physics/surface.ts';
import type { Sky } from '../src/astro/sky.ts';
import type { RenderState } from '../src/render/frame.ts';
import type { Inspected } from '../src/render/inspect.ts';
import type { View } from '../src/render/projection.ts';
import type { Options } from '../src/render/state.ts';
import { benign, launchChrome, openSky, root, startServer } from './browser.mts';
import { FIXTURES } from './surface-fixtures.ts';

const original = readFileSync(root + 'src/render/shaders/surface.wgsl', 'utf8').replaceAll('\r\n', '\n');
let counting = original;
const replace = (needle: string, value: string) => {
  assert.equal(counting.split(needle).length, 2, 'One ' + needle);
  counting = counting.replace(needle, value);
};
replace('struct Seen', 'var<private> lightCount = 0.0;\nvar<private> termCount = 0.0;\nstruct Seen');
replace('fn surfaceLight(l: Light, u: f32, v: f32, w: f32) -> f32 {', '$&\n  lightCount += 1.0;');
replace('    let k = surfaceTerms[i].geometry;', '$&\n    termCount += 1.0;');
replace('    let c = surfaceTerms[i].geometry;', '$&\n    termCount += 1.0;');
replace(
  '  if (weight.x <= 0.0 && weight.y <= 0.0) { discard; }\n  return in.flux * (max(vec4f(0.0), mix(vec4f(weight.x), vec4f(weight.y), bodies[in.body].response)) * visibility);',
  '  return vec4f(1.0, lightCount, termCount, select(0.0, 1.0, lightCount == 1.0));',
);

const bands: Surface = {
  id: 'resolved bands',
  waves: FIXTURES.jupiter.waves.slice(0, 3),
  spots: FIXTURES.jupiter.spots,
};
/** Detail of kilometre scale, then a hundred times finer still. */
const fine = (factor: number): Surface => ({
  ...bands,
  waves: [
    ...bands.waves,
    ...[1, 1.3, 1.7].map((k) => ({
      k: [2e5 * factor * k, 1e5 * factor, 3.9e5 * factor] as [number, number, number],
      amplitude: 0.05,
      phase: k,
    })),
  ],
});

interface Runtime {
  renderer: RenderState & Inspected;
  sky: Sky;
  state: { view: View; options: Options };
}
const { server, url } = await startServer(5211);
const browser = await launchChrome();
const errors: string[] = [];
const report: Record<string, unknown> = {};
async function open(shader?: string) {
  const page = await browser.newPage({ viewport: { width: 800, height: 800 }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !benign(m.text())) errors.push(m.text());
  });
  let served = !shader;
  if (shader)
    await page.route('**/shaders/surface.wgsl?*', (route) => {
      served = true;
      return route.fulfill({ contentType: 'application/javascript', body: 'export default ' + JSON.stringify(shader) });
    });
  await openSky(
    page,
    url +
      '?t=2026-01-14T23:00:00Z&lat=-17&lon=0&h=0&look=Jupiter&fov=5&rate=0&terrain=0&land=field&milkyway=0&labels=0&glare=0&eye=0&maps=0&seeing=0&presentation=native',
  );
  assert.ok(served);
  // Every frame that counts is asked for below.
  await page.evaluate(() => {
    holdFrames(true);
    // Nor is the picture read back for the names and the time bar, which would be a draw in some of them.
    (window as unknown as { stellune: Runtime }).stellune.renderer.look = () => {};
  });
  /** One frame of Jupiter alone at this radius in pixels, its centre moved right by `off` pixels. */
  const draw = (radius: number, surface?: Surface, off = 0, isolate = true) =>
    page.evaluate(
      async ({ radius, surface, off, isolate }) => {
        const { renderer: r, sky, state } = (window as unknown as { stellune: Runtime }).stellune;
        const index = sky.planets.findIndex((p) => p.name === 'jupiter'),
          body = sky.planets[index]!,
          lighting = r.frame.lighting;
        r.points.probe = isolate ? { body: index } : undefined;
        lighting.planets[index]!.surface = surface;
        lighting.sky = undefined;
        const at = r.apparent(body.direction),
          pitch = body.angularRadius / radius;
        const passes: string[] = [],
          begin = GPUCommandEncoder.prototype.beginRenderPass,
          draws = GPURenderPassEncoder.prototype.draw;
        const compute = GPUCommandEncoder.prototype.beginComputePass;
        let calls = 0;
        GPUCommandEncoder.prototype.beginRenderPass = function (d) {
          passes.push(d.label ?? '');
          return begin.call(this, d);
        };
        GPUCommandEncoder.prototype.beginComputePass = function (d) {
          passes.push(d?.label ?? '');
          return compute.call(this, d);
        };
        GPURenderPassEncoder.prototype.draw = function (...a) {
          calls++;
          return draws.apply(this, a);
        };
        const view = {
          fov: 2 * Math.atan(400 * pitch),
          azimuth: Math.atan2(at[0], at[1]) - (off * pitch) / Math.hypot(at[0], at[1]),
          elevation: Math.asin(at[2]),
        };
        r.readapt();
        r.render(sky, view, { ...state.options, instrument: 0 }, 0, 123.456, 1);
        GPUCommandEncoder.prototype.beginRenderPass = begin;
        GPUCommandEncoder.prototype.beginComputePass = compute;
        GPURenderPassEncoder.prototype.draw = draws;
        const radiance = r.points.radiance;
        const [image, meter] = await Promise.all([r.readScene(0, 0, 800, 800, 'points'), r.readAdaptation()]);
        const scale = Math.min(1, 32768 / Math.max(meter[0]! * radiance, 1e-30));
        let pixels = 0,
          lights = 0,
          terms = 0,
          inner = 0,
          most = 0;
        for (let i = 0; i < image.data.length; i += 4) {
          pixels += image.data[i]! * scale;
          lights += image.data[i + 1]! * scale;
          terms += image.data[i + 2]! * scale;
          inner += image.data[i + 3]! * scale;
          most = Math.max(most, image.data[i + 1]! * scale);
        }
        return {
          radius,
          off,
          pixels: Math.round(pixels),
          lights: Math.round(lights),
          terms: Math.round(terms),
          inner: Math.round(inner),
          most: Math.round(most),
          passes,
          calls,
          image: image.data,
        };
      },
      { radius, surface, off, isolate },
    );
  // What had been asked for before that is read in a frame that does not count.
  await draw(15);
  return { page, draw };
}
const short = ({ image: _, passes: __, ...row }: Awaited<ReturnType<Awaited<ReturnType<typeof open>>['draw']>>) => row;
try {
  const { page, draw } = await open(counting);
  // 1. A hundred times finer potential detail at fixed apparent size.
  const base = await draw(15, bands),
    km = await draw(15, fine(1)),
    finer = await draw(15, fine(100));
  console.table([base, km, finer].map(short));
  for (const row of [km, finer])
    assert.deepEqual(short(row), short(base), 'Detail below the footprint must cost nothing');
  assert.ok(base.terms > 0 && base.most <= 60);
  // 2. Twice the diameter at fixed frequencies: the interior grows with the area, the boundary with its length.
  const sizes = [];
  for (const radius of [40, 80, 160, 320]) sizes.push(short(await draw(radius, bands)));
  console.table(
    sizes.map((s) => ({
      ...s,
      'lights / area': s.lights / (Math.PI * s.radius ** 2),
      'inner / area': s.inner / (Math.PI * s.radius ** 2),
    })),
  );
  for (let i = 1; i < sizes.length; i++) {
    const a = sizes[i - 1]!,
      b = sizes[i]!,
      edge = (s: typeof a) => s.lights - s.inner;
    assert.ok(edge(b) / edge(a) < 2.6, 'Boundary work grows with the perimeter');
    // Pixels within ten profile widths of the limb leave the interior: compare against the disc without that rim.
    const area = (s: typeof a) => (s.radius * 0.935 - 15.7) * (s.radius - 15.7);
    assert.ok(b.inner / a.inner < (1.1 * area(b)) / area(a), 'Interior work grows with the area');
  }
  // 3. The support out of the view, then one limb in it with the centre outside.
  const outside = short(await draw(60, bands, 700)),
    partial = short(await draw(60, bands, 430));
  console.table([outside, partial]);
  assert.equal(outside.pixels + outside.lights + outside.terms, 0, 'Nothing is evaluated for a body out of the view');
  assert.ok(partial.pixels > 0 && partial.lights > 0, 'A limb in the view is drawn though its centre is not');
  // 4. A model added out of the view: the same passes and draws.
  const none = await draw(60, undefined, 700),
    added = await draw(60, FIXTURES.sun, 700);
  assert.deepEqual([added.passes, added.calls, added.lights, added.terms], [none.passes, none.calls, 0, 0]);
  // 5. Ten times the stars in tiles out of the view.
  const stars = await page.evaluate(async () => {
    const { renderer: r, sky, state } = (window as unknown as { stellune: Runtime }).stellune,
      t = r.stars,
      s = t.survey;
    const uploads: number[] = [],
      write = r.device.queue.writeBuffer.bind(r.device.queue);
    r.device.queue.writeBuffer = ((b: GPUBuffer, o: number, d: ArrayBufferView, from = 0, n?: number) => {
      if (b.label === 'stars' || b.label === 'visible star groups') uploads.push(n ?? d.byteLength);
      write(b, o, d as Float32Array<ArrayBuffer>, from, n);
    }) as typeof r.device.queue.writeBuffer;
    const at = r.apparent(sky.planets.find((p) => p.name === 'jupiter')!.direction);
    const measure = async () => {
      uploads.length = 0;
      for (const turn of [0.2, 0]) {
        const view = { fov: 1, azimuth: Math.atan2(at[0], at[1]) + turn, elevation: Math.asin(at[2]) };
        r.render(sky, view, state.options, 0, 123.456, 1);
        for (let i = 0; i < 60 && t.pending; i++) {
          await new Promise((f) => setTimeout(f, 100));
          r.render(sky, view, state.options, 0, 123.456, 1);
        }
      }
      let lanes = 0;
      for (let i = 0; i < t.count; i++) lanes += t.groups[i]! >>> 24;
      return { groups: t.count, candidates: lanes, uploads: [...uploads].at(-1) ?? 0 };
    };
    await measure();
    const before = await measure(),
      drawn = new Set<number>();
    t.visit((_, __, id) => drawn.add(s.locate(id)!));
    const size = s.size as unknown as Record<number, number>;
    let total = 0,
      grown = 0;
    for (let i = 0; i < s.size.length; i++) {
      total += size[i]!;
      if (!drawn.has(i) && !s.records[i]) size[i] = size[i]! * 10;
      grown += size[i]!;
    }
    return { before, after: await measure(), total, grown };
  });
  console.log('stars', stars);
  assert.ok(stars.grown > 5 * stars.total);
  assert.deepEqual(stars.after, stars.before, 'Stars out of the view cost nothing');
  await page.close();
  // The image itself: finer potential detail changes nothing the detector resolves.
  const plain = await open();
  const a = await plain.draw(15, bands),
    b = await plain.draw(15, fine(1)),
    c = await plain.draw(15, fine(100));
  const difference = (x: Float32Array, y: Float32Array) =>
    x.reduce((s, v, i) => s + Math.abs(v - y[i]!), 0) / y.reduce((s, v) => s + v, 0);
  const changes = [difference(b.image, a.image), difference(c.image, a.image)];
  console.log('image change', changes);
  assert.ok(changes.every((v) => v < 1e-6));
  Object.assign(report, { detail: [base, km, finer].map(short), sizes, outside, partial, stars, changes });
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await server.close();
}
mkdirSync(root + 'checks/out', { recursive: true });
writeFileSync(root + 'checks/out/work-scaling.json', JSON.stringify(report, null, 1));
console.log('ok: work follows the resolved image');
