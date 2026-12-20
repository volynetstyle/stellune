// Exercise the production WGSL functions directly, without projection, culling, exposure or screen encoding.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { optimizeWgsl } from '../tools/build/wgsl.ts';
import { tolerance } from '../spec/semantics.ts';
import { moffatPixel } from '../spec/observation.ts';
import type { Vec3 } from '../src/astro/vec.ts';
import type { Sky } from '../src/astro/sky.ts';
import { RECORD, tilePath, type SurveyManifest } from '../src/astro/survey.ts';
import type { RenderState } from '../src/render/frame.ts';
import { benign, launchChrome, root, startServer } from './browser.mts';

const shaderDir = root + 'src/render/shaders/';
const release = optimizeWgsl(
  new Map(
    readdirSync(shaderDir)
      .filter((f) => f.endsWith('.wgsl'))
      .map((f) => [f, readFileSync(shaderDir + f, 'utf8')]),
  ),
);
const shader = (name: string) => release.get(name + '.wgsl')!.code;
const common = shader('common') + '\n' + shader('atmosphere') + '\n';
const probes = {
  stars:
    common +
    shader('points') +
    `
    @group(0) @binding(10) var<storage, read_write> results: array<vec4f>;
    @compute @workgroup_size(64) fn probe(@builtin(global_invocation_id) id: vec3u) {
      if (id.x < arrayLength(&results)) { results[id.x] = vec4f(starDirection(id.x), 1.0); }
    }`,
  eye:
    common +
    shader('eye') +
    shader('adapt') +
    `
    @group(0) @binding(10) var<storage, read_write> samples: array<vec4f>;
    @compute @workgroup_size(64) fn probe(@builtin(global_invocation_id) id: vec3u) {
      if (id.x < arrayLength(&samples)) {
        let a = samples[id.x];
        samples[id.x].w = mes2(a.x, a.y);
      }
    }`,
  psf:
    common +
    shader('points') +
    `
    @group(0) @binding(10) var<storage, read_write> samples: array<vec4f>;
    @compute @workgroup_size(64) fn probe(@builtin(global_invocation_id) id: vec3u) {
      if (id.x < arrayLength(&samples)) {
        let a = samples[id.x];
        let alpha = a.z * MOFFAT_ALPHA;
        samples[id.x].w = moffatPixel(a.xy, alpha * alpha);
      }
    }`,
  place:
    common +
    shader('display') +
    `
    @group(0) @binding(10) var<storage, read_write> samples: array<vec4f>;
    @compute @workgroup_size(64) fn probe(@builtin(global_invocation_id) id: vec3u) {
      // Two to a pixel: where it is and the grid, then the line through the last centres.
      if (id.x < arrayLength(&samples) && id.x % 2u == 0u) {
        let a = samples[id.x];
        samples[id.x].w = placeAt(a.xx, a.yy, a.z, samples[id.x + 1u].xxyy).x;
      }
    }`,
};

// Independent fixed-point iteration (CIE 191:2010) with the unrounded V'(555.016 nm).
function mesopic(p: number, s: number) {
  let m = 0.5;
  for (let i = 0; i < 100; i++) {
    const k = ((1 - m) * 683) / 1700;
    const next = Math.max(0, Math.min(1, 0.767 + 0.3334 * Math.log10((m * p + k * s) / (m + k))));
    if (Math.abs(next - m) < 1e-12) return next;
    m = next;
  }
  throw Error('MES2 reference failed to converge');
}

const eye: number[][] = [],
  psf: number[][] = [];
for (const ratio of [0.5, 1, 1.5, 2, 3])
  for (let i = -16; i <= 8; i++) eye.push([10 ** (i / 4), ratio * 10 ** (i / 4), 0, 0]);
for (const width of [1.6, 2, 4, 8, 16])
  for (const x of [0, 0.25, 0.5, 1, 2, 2.99, 3, 3.01, 4, 8])
    for (const y of [0, -0.25, 0.5, 1, -2]) psf.push([x, y, width, 0]);

/** Pixels of lines of 1 to 20 pixels in cells of 1 to 6, and where they lie between the centres of the cells. */
const lines: { x: number; size: number; cells: number; cell: number }[] = [];
for (let cell = 1; cell <= 6; cell++)
  for (let size = 1; size <= 20; size++)
    for (let x = 0.5; x < size; x++) lines.push({ x, size, cells: Math.ceil(size / cell), cell });
function between(x: number, size: number, cell: number) {
  const centres = Array.from(
    { length: Math.ceil(size / cell) },
    (_, i) => (i * cell + Math.min(size, (i + 1) * cell)) / 2,
  );
  const next = centres.findIndex((c) => c > x);
  return next === 0
    ? 0
    : next < 0
      ? centres.length - 1
      : next - 1 + (x - centres[next - 1]!) / (centres[next]! - centres[next - 1]!);
}

const dir = root + 'public/data/sky/';
const manifest = JSON.parse(readFileSync(dir + 'stars.json', 'utf8')) as SurveyManifest;
// One transfer through the test harness instead of thousands of individual requests.
const records = Buffer.alloc(manifest.count * RECORD * 4);
let count = 0;
for (const level of manifest.levels)
  for (const [pixel, first, size] of level.tiles) {
    const bytes = readFileSync(dir + tilePath(level.order, pixel));
    assert.equal(first, count);
    assert.equal(bytes.length, size * RECORD * 4);
    bytes.copy(records, first * RECORD * 4);
    count += size;
  }
assert.equal(count, manifest.count);
const { server, url } = await startServer(5194);
const browser = await launchChrome();
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 180 } });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !benign(m.text())) errors.push(m.text());
  });
  await page.route('**/probe-records', (route) =>
    route.fulfill({ body: records, contentType: 'application/octet-stream' }),
  );
  await page.goto(url + '?t=2026-08-12T21:30:00Z&rate=0&terrain=0&labels=0');
  await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, {
    timeout: 180000,
  });
  assert.equal(await page.evaluate(() => document.body.dataset.error), undefined);
  const result = await page.evaluate(
    async ({ probes, eye, psf, lines, count }) => {
      const { renderer, sky } = (window as unknown as { stellune: { renderer: RenderState; sky: Sky } }).stellune;
      const { device, points } = renderer;
      const B = GPUBufferUsage;
      const run = async (code: string, n: number, data?: number[][], stars?: GPUBuffer) => {
        const size = n * 16;
        const buffer = device.createBuffer({ size, usage: B.STORAGE | B.COPY_SRC | B.COPY_DST });
        if (data) device.queue.writeBuffer(buffer, 0, new Float32Array(data.flat()));
        const staging = device.createBuffer({ size, usage: B.COPY_DST | B.MAP_READ });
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
            entries: [{ binding: 10, resource: { buffer } }],
          }),
        );
        if (stars)
          pass.setBindGroup(
            1,
            device.createBindGroup({
              layout: pipeline.getBindGroupLayout(1),
              entries: [
                { binding: 0, resource: { buffer: points.uniform } },
                { binding: 1, resource: { buffer: stars } },
              ],
            }),
          );
        pass.dispatchWorkgroups(Math.ceil(n / 64));
        pass.end();
        encoder.copyBufferToBuffer(buffer, 0, staging, 0, size);
        device.queue.submit([encoder.finish()]);
        await staging.mapAsync(GPUMapMode.READ);
        const values = new Float32Array(staging.getMappedRange()).slice();
        staging.destroy();
        buffer.destroy();
        return values;
      };
      const probe = async (code: string, rows: number[][]) => {
        const values = await run(code, rows.length, rows);
        return rows.map((_, i) => values[i * 4 + 3]!);
      };
      const path = '/src/astro/';
      const { starDirection } = (await import(path + 'sky.ts')) as typeof import('../src/astro/sky.ts');
      const { angle, DEG } = (await import(path + 'vec.ts')) as typeof import('../src/astro/vec.ts');
      const records = new Float32Array(await (await fetch('/probe-records')).arrayBuffer());
      const stars = device.createBuffer({ size: records.byteLength, usage: B.STORAGE | B.COPY_DST });
      device.queue.writeBuffer(stars, 0, records);
      const dirs = await run(probes.stars, count, undefined, stars);
      stars.destroy();
      let worst = 0,
        at = 0;
      for (let i = 0; i < count; i++) {
        const k = 9 * i,
          j = 4 * i;
        const cpu = starDirection(
          sky,
          [records[k]!, records[k + 1]!, records[k + 2]!],
          [records[k + 3]!, records[k + 4]!, records[k + 5]!],
          records[k + 6]!,
        );
        const gpu: Vec3 = [dirs[j]!, dirs[j + 1]!, dirs[j + 2]!];
        const error = (angle(cpu, gpu) * 3600) / DEG;
        if (dirs[j + 3] !== 1 || !Number.isFinite(error) || Math.abs(Math.hypot(...gpu) - 1) > 1e-5)
          throw Error('Invalid GPU direction for star ' + i);
        if (error > worst) {
          worst = error;
          at = i;
        }
      }
      const { whitePlane } = (await import('/src/render/' + 'display.ts')) as typeof import('../src/render/display.ts');
      const place = lines.flatMap(({ x, size, cells, cell }) => {
        const [columns, , perPixel, , slope, , offset] = whitePlane(size, size, { columns: cells, rows: cells, cell });
        return [
          [x, columns, perPixel, 0],
          [slope, offset, 0, 0],
        ];
      });
      return {
        worst,
        at,
        eye: await probe(probes.eye, eye),
        psf: await probe(probes.psf, psf),
        place: await probe(probes.place, place),
      };
    },
    { probes, eye, psf, lines, count },
  );
  const m = Math.max(...eye.map(([p, s], i) => Math.abs(result.eye[i]! - mesopic(p!, s!))));
  const flux = Math.max(...psf.map(([x, y, w], i) => Math.abs(result.psf[i]! - moffatPixel(x!, y!, w!))));
  const off = Math.max(...lines.map(({ x, size, cell }, i) => Math.abs(result.place[2 * i]! - between(x, size, cell))));
  console.log({
    count,
    worstArcsec: result.worst,
    star: result.at,
    mesopicCases: eye.length,
    maxDeltaM: m,
    pixels: psf.length,
    maxPixelFluxError: flux,
    places: lines.length,
    maxPlaceError: off,
  });
  assert.deepEqual(errors, []);
  assert.ok(result.worst < tolerance('star.direction.gpu'));
  assert.ok(m < tolerance('eye.mes2'), 'MES2 coefficient');
  assert.ok(flux < tolerance('display.point.pixel'), 'Moffat pixel integral');
  assert.ok(off < 1e-4, 'Place between the cells of the map of whites');
} finally {
  await browser.close();
  await server.close();
}
