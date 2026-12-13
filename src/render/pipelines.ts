// The GPU programs: each shader module, the layouts of the bind groups they read, and their pipelines. Compiled once,
// when the renderer is created; nothing here holds data.
import { bindGroupLayout, shaderModule } from './gpu.ts';
import adaptSource from './shaders/adapt.wgsl?raw';
import atmosphereSource from './shaders/atmosphere.wgsl?raw';
import commonSource from './shaders/common.wgsl?raw';
import displaySource from './shaders/display.wgsl?raw';
import lutSource from './shaders/lut.wgsl?raw';
import pointsSource from './shaders/points.wgsl?raw';
import sceneSource from './shaders/scene.wgsl?raw';
import shSource from './shaders/sh.wgsl?raw';
import skymapSource from './shaders/skymap.wgsl?raw';

/** The format of the HDR targets: the scene, the sky mask and lunar XYZ, the points. */
export const HDR_FORMAT: GPUTextureFormat = 'rgba16float';

export type Pipelines = Awaited<ReturnType<typeof createPipelines>>;

/** A tuple of results as a tuple of shader modules. */
type AllModules<T> = { [K in keyof T]: GPUShaderModule };

export async function createPipelines(device: GPUDevice, canvasFormat: GPUTextureFormat) {
  const atmo = [commonSource, atmosphereSource];
  const settled = await Promise.allSettled([
    shaderModule(device, 'lut', ...atmo, lutSource),
    shaderModule(device, 'skymap', ...atmo, skymapSource),
    shaderModule(device, 'sh', commonSource, shSource),
    shaderModule(device, 'scene', ...atmo, sceneSource),
    shaderModule(device, 'points', ...atmo, pointsSource),
    shaderModule(device, 'adapt', ...atmo, adaptSource),
    shaderModule(device, 'display', commonSource, displaySource),
  ]);
  // Report every module's errors at once.
  const failed = settled.flatMap((r) => (r.status === 'rejected' ? [(r.reason as Error).message] : []));
  if (failed.length) throw new Error(failed.join('\n'));
  const [lutModule, skyModule, shModule, sceneModule, pointsModule, adaptModule, displayModule] = settled.map(
    (r) => (r as PromiseFulfilledResult<GPUShaderModule>).value,
  ) as AllModules<typeof settled>;
  const L = (label: string, entries: Parameters<typeof bindGroupLayout>[2]) => bindGroupLayout(device, label, entries);
  const atmoLayout = L('atmosphere', [
    ['uniform', 'cf'],
    ['texture-unfilterable', 'cf'],
    ['texture-array', 'cf'],
    ['texture-array', 'cf'],
    ['sampler', 'cf'],
  ]);
  const lutLayout = L('lut out', [['write-array:rgba16float', 'c']]);
  const skyLayout = L('sky out', [
    ['uniform', 'c'],
    ['write:rgba32float', 'c'],
    ['write-array:rgba32float', 'c'],
    ['storage', 'c'],
  ]);
  const shLayout = L('sh', [
    ['texture-array-unfilterable', 'c'],
    ['storage-rw', 'c'],
  ]);
  const adaptLayout = L('adapt', [
    ['uniform', 'c'],
    ['texture-unfilterable', 'c'],
    ['storage-rw', 'c'],
    ['storage', 'c'],
    ['uniform', 'c'],
    ['texture', 'c'],
    ['texture', 'c'],
    ['storage', 'c'],
  ]);
  const sceneLayout = L('scene', [
    ['uniform', 'f'],
    ['texture-unfilterable', 'f'],
    ['texture', 'f'],
    ['texture', 'f'],
    ['texture-unfilterable', 'f'],
    ['storage', 'f'],
    ['sampler', 'f'],
    ['texture', 'f'],
    ['texture', 'f'],
    ['sampler', 'f'],
    ['storage', 'f'],
  ]);
  const cullLayout = L('cull', [
    ['uniform', 'c'],
    ['storage', 'c'],
    ['storage', 'c'],
    ['storage-rw', 'c'],
    ['storage-rw', 'c'],
    ['texture-unfilterable', 'c'],
    ['texture-unfilterable', 'c'],
    ['storage', 'c'],
    ['texture', 'c'],
    ['storage', 'c', 11],
  ]);
  const drawLayout = L('points draw', [
    ['uniform', 'fv', 0],
    ['texture', 'f', 8],
    ['storage', 'fv', 9],
  ]);
  const displayLayout = L('display', [
    ['uniform', 'f'],
    ['texture', 'f'],
    ['storage', 'f'],
    ['texture', 'f'],
    ['texture', 'f'],
  ]);

  const layout = (...groups: GPUBindGroupLayout[]) => device.createPipelineLayout({ bindGroupLayouts: groups });
  const cp = (label: string, module: GPUShaderModule, entryPoint: string, l: GPUPipelineLayout | 'auto') =>
    device.createComputePipelineAsync({ label, layout: l, compute: { module, entryPoint } });

  const [transmittance, multiple, skyMap, spectralSky, sh, adapt, cull] = await Promise.all([
    cp('transmittance', lutModule, 'transmittance', layout(atmoLayout, lutLayout)),
    cp('multiple scattering', lutModule, 'multipleScatteringLut', layout(atmoLayout, lutLayout)),
    cp('sky map', skyModule, 'skyMap', layout(atmoLayout, skyLayout)),
    cp('spectral sky', skyModule, 'spectralSky', layout(atmoLayout, skyLayout)),
    cp('sky harmonics', shModule, 'project', layout(shLayout)),
    cp('adapt', adaptModule, 'adapt', layout(atmoLayout, adaptLayout)),
    cp('cull stars', pointsModule, 'cullStars', layout(atmoLayout, cullLayout)),
  ]);
  const additive: GPUBlendState = {
    color: { srcFactor: 'one', dstFactor: 'one' },
    alpha: { srcFactor: 'one', dstFactor: 'one' },
  };
  const [scene, points, display] = await Promise.all([
    device.createRenderPipelineAsync({
      label: 'scene',
      layout: layout(atmoLayout, sceneLayout),
      vertex: { module: sceneModule, entryPoint: 'fullscreen' },
      fragment: {
        module: sceneModule,
        entryPoint: 'sceneFragment',
        targets: [{ format: HDR_FORMAT }, { format: HDR_FORMAT }],
      },
    }),
    device.createRenderPipelineAsync({
      label: 'points',
      layout: layout(atmoLayout, drawLayout),
      vertex: { module: pointsModule, entryPoint: 'pointVertex' },
      fragment: {
        module: pointsModule,
        entryPoint: 'pointFragment',
        targets: [{ format: HDR_FORMAT, blend: additive }],
      },
    }),
    device.createRenderPipelineAsync({
      label: 'display',
      layout: layout(displayLayout),
      vertex: { module: displayModule, entryPoint: 'fullscreen' },
      fragment: { module: displayModule, entryPoint: 'present', targets: [{ format: canvasFormat }] },
    }),
  ]);
  return {
    atmoLayout,
    lutLayout,
    skyLayout,
    shLayout,
    adaptLayout,
    sceneLayout,
    cullLayout,
    drawLayout,
    displayLayout,
    transmittance,
    multiple,
    skyMap,
    spectralSky,
    sh,
    adapt,
    cull,
    scene,
    points,
    display,
  };
}

/** Each compute pipeline's pass descriptor: made once, reused every frame. */
const passes = new WeakMap<GPUComputePipeline, GPUComputePassDescriptor>();
/** One compute pass, labelled by its pipeline (and timed, in development, when `timestamps` is given). */
export function dispatch(
  encoder: GPUCommandEncoder, pipeline: GPUComputePipeline, x: number, y: number, g0: GPUBindGroup, g1?: GPUBindGroup,
  timestamps?: GPUComputePassTimestampWrites,
) {
  let descriptor = passes.get(pipeline);
  if (!descriptor) passes.set(pipeline, (descriptor = { label: pipeline.label }));
  if (import.meta.env.DEV) descriptor.timestampWrites = timestamps;
  const pass = encoder.beginComputePass(descriptor);
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, g0);
  if (g1) pass.setBindGroup(1, g1);
  pass.dispatchWorkgroups(x, y);
  pass.end();
}
