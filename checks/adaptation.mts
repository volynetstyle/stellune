import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import type { RenderState } from '../src/render/frame.ts';
import { CIE_X, CIE_Y, CIE_Z, CIE_V_SCOTOPIC } from '../src/physics/spectralData.ts';
import { tolerance } from '../spec/semantics.ts';
import { gains, mesopic, PARTS } from './retina.ts';

/** The light that the field of view holds, XYZ and V′, beside a sky of other colours. Exact in half-float. */
const FIELD = [0.75, 1, 1.5, 2] as const;
const HALF = [0x3a00, 0x3c00, 0x3e00, 0x4000];
// Controlled steps in absolute luminance. Keep the app's pipeline, but give it separate textures,
// time steps and state so that frame scheduling, the observer's previous exposure and the OS clock cannot bias it.
export async function checkAdaptation(page: Page) {
  const steps = [
    { sky: [95, 100, 109, 150], dt: 0, field: 0, reset: true, refresh: true },
    ...[0.01, 0.04, 0.1, 0.25, 0.5, 1, 1, 1, 1, 1, 1, 1].map((dt) => ({
      sky: [0.0003, 0.0002, 0.0001, 0.0005],
      dt,
      field: 0,
      reset: false,
      refresh: false,
    })),
    ...[0, 0.5, 1, 1, 0].map((field) => ({ sky: [1, 0.8, 0.4, 0.9], dt: 0.25, field, reset: false, refresh: false })),
    // The memory of the eye: half a minute in the eyepiece, then back.
    ...[1, 1, 1, 0, 0].flatMap((field) =>
      Array.from({ length: 10 }, () => ({ sky: [900, 800, 1400, 2000], dt: 1, field, reset: false, refresh: false })),
    ),
    { sky: [2, 3, 4, 5], dt: 0.1, field: 1, reset: true, refresh: true },
  ];
  const rows = await page.evaluate(
    async ({ steps, HALF }) => {
      const { renderer } = (window as unknown as { stellune: { renderer: RenderState } }).stellune;
      const { device, skyMap, atmosphere } = renderer;
      const { queue } = device,
        B = GPUBufferUsage,
        T = GPUTextureUsage;
      const buffer = (size: number, usage: number) => device.createBuffer({ size, usage });
      const params = buffer(96, B.UNIFORM | B.COPY_DST);
      const state = buffer(196, B.STORAGE | B.COPY_SRC);
      const staging = buffer(208 * steps.length, B.COPY_DST | B.MAP_READ);
      const sources = buffer(224, B.UNIFORM);
      // The field of view, one cell of it: neither the optics nor the pooling can change a uniform light.
      const meter = buffer(64, B.UNIFORM | B.COPY_DST);
      queue.writeBuffer(meter, 0, Uint32Array.of(1, 1, 1));
      queue.writeBuffer(meter, 12, Float32Array.of(1, 0.064, 0.165, 0));
      queue.writeBuffer(meter, 28, Uint32Array.of(0, 0, 1, 1, 1, 1));
      // The same field for the colours, its grids and sums after the others. No Moon.
      const colours = buffer(64, B.UNIFORM | B.COPY_DST),
        white = buffer(32, B.UNIFORM | B.COPY_DST);
      queue.writeBuffer(colours, 0, Uint32Array.of(1, 1, 1));
      queue.writeBuffer(colours, 12, Float32Array.of(1, 0.128, 0.165, 0));
      queue.writeBuffer(colours, 28, Uint32Array.of(2, 3, 1, 1, 1, 1));
      queue.writeBuffer(white, 0, Uint32Array.of(1, 1, 1, 1, 1));
      queue.writeBuffer(white, 20, Float32Array.of(1, 0.01, 0.1));
      const whites = device.createTexture({
        format: 'rgba16float',
        size: [1, 1],
        usage: T.STORAGE_BINDING | T.COPY_SRC,
      });
      const grids = buffer(96, B.STORAGE),
        logs = buffer(16, B.STORAGE),
        sums = buffer(64, B.STORAGE),
        rows = buffer(96, B.STORAGE),
        kept = buffer(16, B.STORAGE);
      // The same field for the luminance of the whole eye (place.wgsl), one cell of one pixel, without glare.
      const display = buffer(640, B.UNIFORM | B.COPY_DST);
      const seen = Float32Array.from({ length: 160 }, () => 0);
      seen.set([1, 1], 12);
      seen[23] = 1;
      seen.set([1, 1, 1, 1], 60);
      const own = [16, 16, 8, 32, 32].map((size) => buffer(size, B.STORAGE));
      const horizon = buffer(16, B.STORAGE);
      const sh = buffer(576, B.STORAGE | B.COPY_DST);
      // Constant unit radiance over the sphere has only the Y00 coefficient, sqrt(4π).
      queue.writeBuffer(sh, 0, new Float32Array(16).fill(Math.sqrt(4 * Math.PI)));
      const texture = (format: GPUTextureFormat) =>
        device.createTexture({
          format,
          size: [1, 1],
          usage: T.TEXTURE_BINDING | T.COPY_DST,
        });
      const sky = texture('rgba32float'),
        hdr = texture('rgba16float'),
        points = texture('rgba16float'),
        lunar = texture('rgba16float');
      // A constant previous scene in the cached exposure. Points stay black.
      queue.writeTexture({ texture: hdr }, Uint16Array.from(HALF), {}, [1, 1]);
      const resources = [
        { buffer: params },
        sky.createView(),
        { buffer: state },
        { buffer: horizon },
        { buffer: sources },
        { buffer: sums },
        { buffer: sh },
        { buffer: own[4]! },
      ];
      const group = device.createBindGroup({
        layout: skyMap.p.adaptLayout,
        entries: resources.map((resource, binding) => ({ binding, resource })),
      });
      const bind = (layout: GPUBindGroupLayout, all: (GPUBuffer | GPUTextureView)[]) =>
        device.createBindGroup({
          layout,
          entries: all.map((v, binding) => ({ binding, resource: v instanceof GPUBuffer ? { buffer: v } : v })),
        });
      const light = bind(skyMap.p.lightLayout, [
          display,
          hdr.createView(),
          state,
          points.createView(),
          lunar.createView(),
        ]),
        place = bind(skyMap.p.placeLayout, own);
      const fieldResources = (uniform: GPUBuffer) => [
        { buffer: uniform },
        hdr.createView(),
        points.createView(),
        { buffer: state },
        { buffer: grids },
        { buffer: sums },
        { buffer: rows },
        { buffer: logs },
        lunar.createView(),
        device.createSampler({ magFilter: 'linear', minFilter: 'linear' }),
        { buffer: kept },
      ];
      const fields = [meter, colours].map((uniform) =>
        device.createBindGroup({
          layout: skyMap.p.meterLayout,
          entries: fieldResources(uniform).map((resource, binding) => ({ binding, resource })),
        }),
      );
      const places = device.createBindGroup({
        layout: skyMap.p.whiteLayout,
        entries: [{ buffer: white }, { buffer: state }, { buffer: logs }, whites.createView()].map(
          (resource, binding) => ({ binding, resource }),
        ),
      });
      for (const [i, step] of steps.entries()) {
        queue.writeTexture({ texture: sky }, Float32Array.from(step.sky), {}, [1, 1]);
        queue.writeBuffer(
          params,
          0,
          Float32Array.of(
            0,
            0,
            -1,
            step.dt,
            0,
            0,
            -1,
            0,
            0,
            0,
            1,
            1,
            Number(step.reset),
            1 - step.field,
            Number(step.refresh),
            1,
            0.01,
            0.1,
            1,
            0,
          ),
        );
        queue.writeBuffer(params, 76, Uint32Array.of(1, 1, 2));
        const encoder = device.createCommandEncoder();
        const {
          meterLight,
          meterMerge,
          meterCoarse,
          opticsRows,
          opticsColumns,
          retina,
          pool,
          meterField,
          whitePlaces,
        } = skyMap.p;
        const each = [
          [meterCoarse, 2],
          [opticsRows, 3],
          [opticsColumns, 2],
          [retina, 1],
          [pool, 1],
          [meterField, 1],
        ] as const;
        const runs = [
          [fields[0]!, meterLight, 1],
          [fields[1]!, meterMerge, 1],
          ...fields.flatMap((field) => each.map(([pipeline, grids]) => [field, pipeline, grids] as const)),
        ] as const;
        for (const [field, pipeline, grids] of runs) {
          const pass = encoder.beginComputePass();
          pass.setPipeline(pipeline);
          pass.setBindGroup(0, field);
          pass.dispatchWorkgroups(1, 1, grids);
          pass.end();
        }
        seen[51] = 1 - step.field;
        queue.writeBuffer(display, 0, seen);
        for (const pipeline of [skyMap.p.placeLight, skyMap.p.placeTotal]) {
          const pass = encoder.beginComputePass();
          pass.setPipeline(pipeline);
          pass.setBindGroup(0, light);
          pass.setBindGroup(1, place);
          pass.dispatchWorkgroups(1);
          pass.end();
        }
        const pass = encoder.beginComputePass();
        pass.setPipeline(skyMap.p.adapt);
        pass.setBindGroup(0, atmosphere.group);
        pass.setBindGroup(1, group);
        pass.dispatchWorkgroups(1);
        pass.end();
        const last = encoder.beginComputePass();
        last.setPipeline(whitePlaces);
        last.setBindGroup(0, places);
        last.dispatchWorkgroups(1);
        last.end();
        encoder.copyBufferToBuffer(state, 0, staging, 208 * i, 192);
        encoder.copyTextureToBuffer({ texture: whites }, { buffer: staging, offset: 208 * i + 192 }, [1, 1]);
        queue.submit([encoder.finish()]);
      }
      await staging.mapAsync(GPUMapMode.READ);
      const bytes = staging.getMappedRange(),
        result = Array.from(new Float32Array(bytes)),
        halves = new Uint16Array(bytes);
      // The map holds the gains less 1 in half-float.
      for (let i = 0; i < steps.length; i++)
        for (let c = 0; c < 4; c++) {
          const h = halves[104 * i + 96 + c]!,
            e = (h >> 10) & 31,
            m = (h & 1023) / 1024;
          result[52 * i + 48 + c] = 1 + (h >> 15 ? -1 : 1) * (e ? (1 + m) * 2 ** (e - 15) : m * 2 ** -14);
        }
      for (const obj of [
        params,
        state,
        staging,
        sources,
        horizon,
        sh,
        sky,
        hdr,
        points,
        meter,
        grids,
        logs,
        sums,
        rows,
        kept,
        lunar,
        colours,
        white,
        whites,
        display,
        ...own,
      ])
        obj.destroy();
      return result;
    },
    { steps, HALF },
  );
  // Analytic solution of d log L/dt = (log goal - log L)/τ for each constant interval.
  let p = 1,
    s = 1,
    cached = 1,
    fast = [1, 1, 1],
    slow = [1, 1, 1];
  let light = 0,
    white = 0,
    colour = 0,
    place = 0,
    mes2 = 0,
    exposure = 0,
    ground = 0;
  const unit = [CIE_X, CIE_Y, CIE_Z, CIE_V_SCOTOPIC].map((w, c) => w.reduce((a, b) => a + b) * (c === 3 ? 1700 : 683));
  for (const [i, step] of steps.entries()) {
    const row = rows.slice(i * 52, i * 52 + 52);
    assert.ok(row.length === 52 && row.every(Number.isFinite));
    const [X, Y, Z, V] = step.sky as [number, number, number, number];
    const f = step.reset ? 0 : step.field;
    const old = step.reset ? 0 : Math.exp(-step.dt / 0.4);
    const field = FIELD.map((v) => v / cached),
      goal = [Y ** (1 - f) * field[1]! ** f, V ** (1 - f) * field[3]! ** f] as const;
    p = p ** old * goal[0] ** (1 - old);
    s = s ** old * goal[1] ** (1 - old);
    const [m, L] = mesopic(p, s);
    // The surroundings light a white surface: uniform radiance over the upper hemisphere, E / π = L.
    const around = [X, Y, Z],
      local = around.map((v, c) => v * (1 - f) + field[c]! * f),
      sum = local[0]! + local[1]! + local[2]!;
    const lasting = mesopic(...goal)[0],
      here = gains(local, goal[0], lasting),
      full = gains(around, Y, mesopic(Y, V)[0]);
    const memory = (last: number[], half: number) =>
      here.map((v, c) => (step.reset ? v : v + (last[c]! - v) * 2 ** (-step.dt / half)));
    fast = memory(fast, PARTS.fastHalf);
    slow = memory(slow, PARTS.slowHalf);
    const t = Math.min(1, Math.max(0, Math.log(L / 10 ** -3.5) / Math.log(50 / 10 ** -3.5)));
    const scale = (0.035 * (0.18 / 0.035) ** t * Math.cbrt(Math.max(L / 50, 1))) / L;
    if (step.refresh) cached = scale;
    light = Math.max(light, Math.abs(row[1]! / p - 1), Math.abs(row[2]! / s - 1));
    white = Math.max(white, Math.abs(row[14]! - local[0]! / sum), Math.abs(row[15]! - local[1]! / sum));
    for (let c = 0; c < 3; c++)
      colour = Math.max(
        colour,
        Math.abs(
          row[28 + c]! / (PARTS.atOnce * (full[c]! * (1 - f) + f) + PARTS.fast * fast[c]! + PARTS.slow * slow[c]!) - 1,
        ),
        Math.abs(row[35 + c]! / slow[c]! - 1),
      );
    // The one place of an even field: its own light at once, the rest as the whole eye.
    if (!step.reset)
      for (let c = 0; c < 3; c++)
        place = Math.max(
          place,
          Math.abs(
            row[48 + c]! / (PARTS.atOnce * (full[c]! * (1 - f) + f) + PARTS.fast * here[c]! + PARTS.slow * slow[c]!) -
              1,
          ),
        );
    mes2 = Math.max(mes2, Math.abs(row[3]! - m));
    exposure = Math.max(exposure, Math.abs(row[0]! / scale - 1), Math.abs(row[13]! / cached - 1));
    // A white Lambertian surface under constant radiance L receives πL and returns L.
    for (const [c, value] of unit.entries())
      ground = Math.max(ground, Math.abs((row[16 + c]! + row[20 + c]! + row[24 + c]!) / value - 1));
  }
  console.log({ steps: steps.length, light, white, colour, place, mes2, exposure, ground });
  assert.ok(Math.max(light, white, colour, mes2, exposure) < tolerance('eye.adaptation'));
  assert.ok(place < tolerance('eye.adaptation'));
  assert.ok(ground < tolerance('ground.lambert'));
}
