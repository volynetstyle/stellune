import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import type { RenderState } from '../src/render/frame.ts';
import { CIE_X, CIE_Y, CIE_Z, CIE_V_SCOTOPIC } from '../src/physics/spectralData.ts';
import { tolerance } from '../spec/semantics.ts';

// Controlled steps in absolute luminance. Keep the app's pipeline, but give it separate textures,
// time steps and state so that frame scheduling, the observer's previous exposure and the OS clock cannot bias it.
export async function checkAdaptation(page: Page) {
  const steps = [
    { sky: [95, 100, 109, 150], dt: 0, field: 0, reset: true, refresh: true },
    ...[.01, .04, .1, .25, .5, 1, 1, 1, 1, 1, 1, 1].map(dt =>
      ({ sky: [.0003, .0002, .0001, .0005], dt, field: 0, reset: false, refresh: false })),
    ...[0, 0.5, 1, 1, 0].map(field =>
      ({ sky: [1, .8, .4, .9], dt: .25, field, reset: false, refresh: false })),
    { sky: [2, 3, 4, 5], dt: .1, field: 1, reset: true, refresh: true },
  ];
  const rows = await page.evaluate(async steps => {
    const { renderer } = (window as unknown as { stellune: { renderer: RenderState } }).stellune;
    const { device, skyMap, atmosphere } = renderer;
    const { queue } = device, B = GPUBufferUsage, T = GPUTextureUsage;
    const buffer = (size: number, usage: number) => device.createBuffer({ size, usage });
    const params = buffer(80, B.UNIFORM | B.COPY_DST);
    const state = buffer(128, B.STORAGE | B.COPY_SRC);
    const staging = buffer(128 * steps.length, B.COPY_DST | B.MAP_READ);
    const sources = buffer(224, B.UNIFORM);
    // The field of view, one cell of it: its sums are Σ La² and Σ La for both responses.
    const meter = buffer(32, B.UNIFORM | B.COPY_DST);
    queue.writeBuffer(meter, 0, Uint32Array.of(1, 1));
    queue.writeBuffer(meter, 8, Float32Array.of(1, 1, 1));
    const logs = buffer(8, B.STORAGE), sums = buffer(16, B.STORAGE), rows = buffer(8, B.STORAGE);
    const horizon = buffer(16, B.STORAGE);
    const sh = buffer(576, B.STORAGE | B.COPY_DST);
    // Constant unit radiance over the sphere has only the Y00 coefficient, sqrt(4π).
    queue.writeBuffer(sh, 0, new Float32Array(16).fill(Math.sqrt(4 * Math.PI)));
    const texture = (format: GPUTextureFormat) => device.createTexture({
      format, size: [1, 1], usage: T.TEXTURE_BINDING | T.COPY_DST,
    });
    const sky = texture('rgba32float'), hdr = texture('rgba16float'), points = texture('rgba16float');
    // A constant previous scene with Y = 1, V' = 2 in the cached exposure. Points stay black.
    queue.writeTexture({ texture: hdr }, Uint16Array.of(0, 0x3c00, 0, 0x4000), {}, [1, 1]);
    const resources = [{ buffer: params }, sky.createView(), { buffer: state }, { buffer: horizon },
      { buffer: sources }, { buffer: sums }, { buffer: sh }];
    const group = device.createBindGroup({ layout: skyMap.p.adaptLayout,
      entries: resources.map((resource, binding) => ({ binding, resource })) });
    const fieldResources = [{ buffer: meter }, hdr.createView(), points.createView(), { buffer: state }, { buffer: logs }, { buffer: sums }, { buffer: rows }];
    const field = device.createBindGroup({ layout: skyMap.p.meterLayout,
      entries: fieldResources.map((resource, binding) => ({ binding, resource })) });
    for (const [i, step] of steps.entries()) {
      queue.writeTexture({ texture: sky }, Float32Array.from(step.sky), {}, [1, 1]);
      queue.writeBuffer(params, 0, Float32Array.of(0, 0, -1, step.dt, 0, 0, -1, 0, 0, 0, 1, 1,
        Number(step.reset), step.field, Number(step.refresh), .5, .01, .1, 0, 0));
      queue.writeBuffer(params, 76, Uint32Array.of(1));
      const encoder = device.createCommandEncoder();
      for (const pipeline of [skyMap.p.meterCells, skyMap.p.meterRows, skyMap.p.meterField]) {
        const pass = encoder.beginComputePass();
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, field);
        pass.dispatchWorkgroups(1);
        pass.end();
      }
      const pass = encoder.beginComputePass();
      pass.setPipeline(skyMap.p.adapt);
      pass.setBindGroup(0, atmosphere.group);
      pass.setBindGroup(1, group);
      pass.dispatchWorkgroups(1);
      pass.end();
      encoder.copyBufferToBuffer(state, 0, staging, 128 * i, 128);
      queue.submit([encoder.finish()]);
    }
    await staging.mapAsync(GPUMapMode.READ);
    const result = Array.from(new Float32Array(staging.getMappedRange()));
    for (const obj of [params, state, staging, sources, horizon, sh, sky, hdr, points, meter, logs, sums, rows]) obj.destroy();
    return result;
  }, steps);
  // Analytic solution of d log L/dt = (log goal - log L)/τ for each constant interval.
  let p = 1, s = 1, x = 0, y = 0, cached = 1;
  let light = 0, white = 0, mes2 = 0, exposure = 0, ground = 0;
  const unit = [CIE_X, CIE_Y, CIE_Z, CIE_V_SCOTOPIC].map((w, c) =>
    w.reduce((a, b) => a + b) * (c === 3 ? 1700 : 683));
  for (const [i, step] of steps.entries()) {
    const row = rows.slice(i * 32, i * 32 + 32);
    assert.ok(row.length === 32 && row.every(Number.isFinite));
    const [X, Y, Z, V] = step.sky as [number, number, number, number];
    const f = step.reset ? 0 : step.field;
    const old = step.reset ? 0 : Math.exp(-step.dt / .4);
    const relax = (last: number, diffuse: number, field: number) =>
      last ** old * (diffuse ** (1 - f) * (field / cached) ** f) ** (1 - old);
    p = relax(p, Y, 1);
    s = relax(s, V, 2);
    const slow = step.reset ? 0 : Math.exp(-step.dt / 3);
    x = slow * x + (1 - slow) * X / (X + Y + Z);
    y = slow * y + (1 - slow) * Y / (X + Y + Z);
    let m = .5, L = 0;
    for (let n = 0; n < 100; n++) {
      const k = (1 - m) * 683 / 1700;
      L = (m * p + k * s) / (m + k);
      m = Math.min(1, Math.max(0, .767 + .3334 * Math.log10(L)));
    }
    const t = Math.min(1, Math.max(0, Math.log(L / 10 ** -3.5) / Math.log(50 / 10 ** -3.5)));
    const scale = .035 * (.18 / .035) ** t / L;
    if (step.refresh) cached = scale;
    light = Math.max(light, Math.abs(row[1]! / p - 1), Math.abs(row[2]! / s - 1));
    white = Math.max(white, Math.abs(row[14]! - x), Math.abs(row[15]! - y));
    mes2 = Math.max(mes2, Math.abs(row[3]! - m));
    exposure = Math.max(exposure, Math.abs(row[0]! / scale - 1), Math.abs(row[13]! / cached - 1));
    // A white Lambertian surface under constant radiance L receives πL and returns L.
    for (const [c, value] of unit.entries())
      ground = Math.max(ground, Math.abs((row[16+c]! + row[20+c]! + row[24+c]!) / value - 1));
  }
  console.log({ steps: steps.length, light, white, mes2, exposure, ground });
  assert.ok(Math.max(light, white, mes2, exposure) < tolerance('eye.adaptation'));
  assert.ok(ground < tolerance('ground.lambert'));
}
