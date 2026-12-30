// The light of the sky in chosen directions of a page, in 16 bands, by the shader of the sky table with lines of sight of
// their own and the very height of the source: nothing is kept in half floats, and nothing taken between slices, columns
// or rows. For the checks that compare it with other models (transfer.mts) and with what is drawn (sky-table.mts).
import { readFileSync } from 'node:fs';
import type { Page } from 'playwright-core';
import { CIE_V_SCOTOPIC, CIE_X, CIE_Y, CIE_Z } from '../src/physics/spectralData.ts';
import type { RenderState } from '../src/render/frame.ts';
import type { Place } from '../src/render/state.ts';
import { root } from './browser.mts';

type App = { stellune: { renderer: RenderState; state: { place: Place } } };
const code =
  ['common', 'atmosphere', 'skytable']
    .map((name) => readFileSync(root + 'src/render/shaders/' + name + '.wgsl', 'utf8'))
    .join('\n') +
  `
  // Per direction the source as the azimuth of the view has it, and the cosine between the two as they are seen. After
  // them the source over the landscape.
  @group(2) @binding(0) var<storage, read> rays: array<vec4f>;
  @group(2) @binding(1) var<storage, read_write> spectra: array<vec4f>;
  @compute @workgroup_size(4)
  fn probe(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) layer: u32) {
    let ray = rays[group.x];
    if (group.x + 1u == arrayLength(&rays)) {
      let ground = eyeDiffuse(ray.z);
      spectra[group.x * 4u + layer] = bands4(ground, layer);
      return;
    }
    let light = scattered(group.x, ray.xyz, layer);
    spectra[group.x * 4u + layer] = light.smoothly + light.haze * phaseAerosol(ray.w, atmo.aerosolG);
  }`;

const WEIGHTS = [CIE_X, CIE_Y, CIE_Z, CIE_V_SCOTOPIC];
/** X, Y, Z in cd/m² and V′ of a radiance in 16 bands, W m⁻² sr⁻¹ nm⁻¹. */
export const integrate = (bands: ArrayLike<number>) =>
  WEIGHTS.map((w, c) => (c === 3 ? 1700 : 683) * w.reduce((sum, v, b) => sum + v * bands[b]!, 0));

/**
 * What the lamp of the last frame sends from apparent directions (ENU), 16 bands each, W m⁻² sr⁻¹ nm⁻¹; and its light
 * that the whole sky scatters on the landscape, W m⁻² nm⁻¹.
 */
export async function probeSky(page: Page, directions: readonly (readonly number[])[], lamp: 'sun' | 'moon' = 'sun') {
  const all = await page.evaluate(
    async ({ code, directions, lamp }) => {
      const { renderer, state } = (window as unknown as App).stellune,
        { device, skyMap, atmosphere, frame } = renderer,
        { lighting } = frame,
        source = lighting[lamp],
        [e, n, u] = lamp === 'sun' ? source.direction : lighting.moonlight;
      const at = '/src/physics/';
      const { placeColumn } = (await import(at + 'place.ts')) as typeof import('../src/physics/place.ts');
      const { sightTable } = (await import(at + 'sight.ts')) as typeof import('../src/physics/sight.ts');
      const { atmosphereProfile } = (await import(
        at + 'atmosphere.ts'
      )) as typeof import('../src/physics/atmosphere.ts');
      const { earthRadiusKm, observerKm } = placeColumn(state.place.site, state.place.eyeHeight);
      const table = sightTable(atmosphereProfile(state.place.atmosphere), earthRadiusKm, observerKm, {
        elevations: directions.map((d) => Math.asin(Math.max(-1, Math.min(1, d[2]!)))),
      });
      // Where the source is seen, as the sky map has it (SkyMap.light).
      const flat = Math.hypot(e, n) || 1,
        elevation = Math.atan2(u, flat),
        bent = atmosphere.refraction?.apparentOf(elevation) ?? elevation,
        apparent = Number.isFinite(bent) ? bent : elevation + atmosphere.state.maxBending,
        seen = [(e / flat) * Math.cos(apparent), (n / flat) * Math.cos(apparent), Math.sin(apparent)] as const;
      const rays = directions.map((d) => {
        const [x, y, z] = d as [number, number, number],
          along = Math.hypot(x, y) || 1;
        return [(e * x + n * y) / along, (e * y - n * x) / along, u, x * seen[0] + y * seen[1] + z * seen[2]];
      });
      rays.push([e, n, u, 0]);

      const B = GPUBufferUsage,
        bytes = rays.length * 64;
      const filled = (data: Float32Array<ArrayBuffer>) => {
        const buffer = device.createBuffer({ size: data.byteLength, usage: B.STORAGE | B.COPY_DST });
        device.queue.writeBuffer(buffer, 0, data);
        return buffer;
      };
      const sight = filled(table),
        input = filled(Float32Array.from(rays.flat())),
        output = device.createBuffer({ size: bytes, usage: B.STORAGE | B.COPY_SRC }),
        staging = device.createBuffer({ size: bytes, usage: B.COPY_DST | B.MAP_READ });
      const layoutOf = (...types: GPUBufferBindingType[]) =>
        device.createBindGroupLayout({
          entries: types.map((type, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE, buffer: { type } })),
        });
      const bound = (layout: GPUBindGroupLayout, ...buffers: GPUBuffer[]) =>
        device.createBindGroup({
          layout,
          entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer } })),
        });
      const lines = layoutOf('read-only-storage'),
        io = layoutOf('read-only-storage', 'storage');
      const pipeline = await device.createComputePipelineAsync({
        layout: device.createPipelineLayout({ bindGroupLayouts: [skyMap.p.atmoLayout, lines, io] }),
        compute: { module: device.createShaderModule({ code }), entryPoint: 'probe' },
      });
      const encoder = device.createCommandEncoder(),
        pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, atmosphere.group);
      pass.setBindGroup(1, bound(lines, sight));
      pass.setBindGroup(2, bound(io, input, output));
      pass.dispatchWorkgroups(rays.length);
      pass.end();
      encoder.copyBufferToBuffer(output, 0, staging, 0, bytes);
      device.queue.submit([encoder.finish()]);
      await staging.mapAsync(GPUMapMode.READ);
      const bands = Array.from(new Float32Array(staging.getMappedRange()), (v, i) => v * source.irradiance[i % 16]!);
      for (const buffer of [staging, input, output, sight]) buffer.destroy();
      return bands;
    },
    { code, directions, lamp },
  );
  return {
    bands: directions.map((_, i) => all.slice(16 * i, 16 * (i + 1))),
    ground: all.slice(16 * directions.length),
  };
}
