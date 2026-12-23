// The GPU programs: each shader module, the layouts of the bind groups they read, and their pipelines. Compiled once,
// when the renderer is created; nothing here holds data.
import { shaderModule } from './gpu.ts';
import adaptSource from './shaders/adapt.wgsl?raw';
import atmosphereSource from './shaders/atmosphere.wgsl?raw';
import commonSource from './shaders/common.wgsl?raw';
import displaySource from './shaders/display.wgsl?raw';
import lightSource from './shaders/light.wgsl?raw';
import lutSource from './shaders/lut.wgsl?raw';
import meterSource from './shaders/meter.wgsl?raw';
import eyeSource from './shaders/eye.wgsl?raw';
import placeSource from './shaders/place.wgsl?raw';
import whiteSource from './shaders/white.wgsl?raw';
import pointsSource from './shaders/points.wgsl?raw';
import sceneSource from './shaders/scene.wgsl?raw';
import shSource from './shaders/sh.wgsl?raw';
import surfaceSource from './shaders/surface.wgsl?raw';
import skymapSource from './shaders/skymap.wgsl?raw';

/** The format of the HDR targets: the scene, the lunar XYZ, the points. */
export const HDR_FORMAT: GPUTextureFormat = 'rgba16float';
/** The sky mask: the share of each pixel where the sky is seen. */
export const MASK_FORMAT: GPUTextureFormat = 'r16float';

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
    shaderModule(device, 'points', ...atmo, pointsSource, surfaceSource),
    shaderModule(device, 'adapt', ...atmo, eyeSource, adaptSource),
    shaderModule(device, 'meter', commonSource, meterSource),
    shaderModule(device, 'white', commonSource, eyeSource, whiteSource),
    shaderModule(device, 'place', commonSource, eyeSource, lightSource, placeSource),
    shaderModule(device, 'display', commonSource, eyeSource, lightSource, displaySource),
  ]);
  // Report every module's errors at once.
  const failed = settled.flatMap((r) => (r.status === 'rejected' ? [(r.reason as Error).message] : []));
  if (failed.length) throw new Error(failed.join('\n'));
  const [
    lutModule,
    skyModule,
    shModule,
    sceneModule,
    pointsModule,
    adaptModule,
    meterModule,
    whiteModule,
    placeModule,
    displayModule,
  ] = settled.map((r) => (r as PromiseFulfilledResult<GPUShaderModule>).value) as AllModules<typeof settled>;
  const { COMPUTE: C, FRAGMENT: F, VERTEX: V } = GPUShaderStage;
  const atmoLayout = device.createBindGroupLayout({
    label: 'atmosphere',
    entries: [
      { binding: 0, visibility: C | F, buffer: { type: 'uniform' } },
      { binding: 1, visibility: C | F, texture: { sampleType: 'unfilterable-float' } },
      { binding: 2, visibility: C | F, texture: { sampleType: 'float', viewDimension: '2d-array' } },
      { binding: 3, visibility: C | F, texture: { sampleType: 'float', viewDimension: '3d' } },
      { binding: 4, visibility: C | F, sampler: {} },
      { binding: 5, visibility: C | F, texture: { sampleType: 'float', viewDimension: '2d-array' } },
    ],
  });
  const lutLayout = device.createBindGroupLayout({
    label: 'lut out',
    entries: [{ binding: 0, visibility: C, storageTexture: { format: 'rgba16float', viewDimension: '2d-array' } }],
  });
  // One order of the light field (lut.wgsl scatteringOrder): the order, the previous field, the new one, the sum.
  const orderLayout = device.createBindGroupLayout({
    label: 'scattering order',
    entries: [
      { binding: 1, visibility: C, buffer: { type: 'uniform' } },
      { binding: 2, visibility: C, buffer: { type: 'read-only-storage' } },
      { binding: 3, visibility: C, buffer: { type: 'storage' } },
      { binding: 4, visibility: C, buffer: { type: 'storage' } },
    ],
  });
  // The density table of a field (lut.wgsl scatteringDensity).
  const densityLayout = device.createBindGroupLayout({
    label: 'scattering density',
    entries: [
      { binding: 2, visibility: C, buffer: { type: 'read-only-storage' } },
      { binding: 5, visibility: C, buffer: { type: 'uniform' } },
      { binding: 6, visibility: C, storageTexture: { format: 'rgba16float', viewDimension: '3d' } },
      { binding: 7, visibility: C, storageTexture: { format: 'rgba16float', viewDimension: '2d-array' } },
    ],
  });
  const skyLayout = device.createBindGroupLayout({
    label: 'sky out',
    entries: [
      { binding: 0, visibility: C, buffer: { type: 'uniform' } },
      { binding: 1, visibility: C, storageTexture: { format: 'rgba32float' } },
      { binding: 2, visibility: C, storageTexture: { format: 'rgba32float', viewDimension: '2d-array' } },
      { binding: 3, visibility: C, buffer: { type: 'read-only-storage' } },
    ],
  });
  const shLayout = device.createBindGroupLayout({
    label: 'sh',
    entries: [
      { binding: 0, visibility: C, texture: { sampleType: 'unfilterable-float', viewDimension: '2d-array' } },
      { binding: 1, visibility: C, buffer: { type: 'storage' } },
    ],
  });
  const adaptLayout = device.createBindGroupLayout({
    label: 'adapt',
    entries: [
      { binding: 0, visibility: C, buffer: { type: 'uniform' } },
      { binding: 1, visibility: C, texture: { sampleType: 'unfilterable-float' } },
      { binding: 2, visibility: C, buffer: { type: 'storage' } },
      { binding: 3, visibility: C, buffer: { type: 'read-only-storage' } },
      { binding: 4, visibility: C, buffer: { type: 'uniform' } },
      { binding: 5, visibility: C, buffer: { type: 'read-only-storage' } },
      { binding: 6, visibility: C, buffer: { type: 'read-only-storage' } },
      { binding: 7, visibility: C, buffer: { type: 'read-only-storage' } },
    ],
  });
  const meterLayout = device.createBindGroupLayout({
    label: 'meter',
    entries: [
      { binding: 0, visibility: C, buffer: { type: 'uniform' } },
      { binding: 1, visibility: C, texture: { sampleType: 'float' } },
      { binding: 2, visibility: C, texture: { sampleType: 'float' } },
      { binding: 3, visibility: C, buffer: { type: 'read-only-storage' } },
      { binding: 4, visibility: C, buffer: { type: 'storage' } },
      { binding: 5, visibility: C, buffer: { type: 'storage' } },
      { binding: 6, visibility: C, buffer: { type: 'storage' } },
      { binding: 7, visibility: C, buffer: { type: 'storage' } },
      { binding: 8, visibility: C, texture: { sampleType: 'float' } },
      { binding: 9, visibility: C, sampler: {} },
      { binding: 10, visibility: C, buffer: { type: 'storage' } },
    ],
  });
  const whiteLayout = device.createBindGroupLayout({
    label: 'white',
    entries: [
      { binding: 0, visibility: C, buffer: { type: 'uniform' } },
      { binding: 1, visibility: C, buffer: { type: 'read-only-storage' } },
      { binding: 2, visibility: C, buffer: { type: 'read-only-storage' } },
      { binding: 3, visibility: C, storageTexture: { format: 'rgba16float' } },
    ],
  });
  const sceneLayout = device.createBindGroupLayout({
    label: 'scene',
    entries: [
      { binding: 0, visibility: F, buffer: { type: 'uniform' } },
      { binding: 1, visibility: F, texture: { sampleType: 'unfilterable-float' } },
      { binding: 2, visibility: F, texture: { sampleType: 'float' } },
      { binding: 3, visibility: F, texture: { sampleType: 'float' } },
      { binding: 4, visibility: F, texture: { sampleType: 'unfilterable-float' } },
      { binding: 5, visibility: F, buffer: { type: 'read-only-storage' } },
      { binding: 6, visibility: F, sampler: {} },
      { binding: 7, visibility: F, texture: { sampleType: 'float' } },
      { binding: 8, visibility: F, texture: { sampleType: 'float' } },
      { binding: 9, visibility: F, sampler: {} },
      { binding: 10, visibility: F, buffer: { type: 'read-only-storage' } },
      { binding: 11, visibility: F, buffer: { type: 'read-only-storage' } },
      { binding: 12, visibility: F, buffer: { type: 'read-only-storage' } },
      { binding: 13, visibility: F, buffer: { type: 'read-only-storage' } },
      { binding: 14, visibility: F, texture: { sampleType: 'float' } },
      { binding: 16, visibility: F, texture: { sampleType: 'unfilterable-float' } },
      { binding: 17, visibility: F, buffer: { type: 'read-only-storage' } },
    ],
  });
  // The table of light from beyond the air (scene.wgsl skyTransfer).
  const transferLayout = device.createBindGroupLayout({
    label: 'sky transfer',
    entries: [
      { binding: 0, visibility: C, buffer: { type: 'uniform' } },
      { binding: 11, visibility: C, buffer: { type: 'read-only-storage' } },
      { binding: 15, visibility: C, storageTexture: { format: 'rgba16float' } },
    ],
  });
  const cullLayout = device.createBindGroupLayout({
    label: 'cull',
    entries: [
      { binding: 0, visibility: C, buffer: { type: 'uniform' } },
      { binding: 1, visibility: C, buffer: { type: 'read-only-storage' } },
      { binding: 2, visibility: C, buffer: { type: 'read-only-storage' } },
      { binding: 3, visibility: C, buffer: { type: 'storage' } },
      { binding: 4, visibility: C, buffer: { type: 'storage' } },
      { binding: 5, visibility: C, texture: { sampleType: 'unfilterable-float' } },
      { binding: 6, visibility: C, texture: { sampleType: 'unfilterable-float' } },
      { binding: 7, visibility: C, buffer: { type: 'read-only-storage' } },
      { binding: 11, visibility: C, buffer: { type: 'read-only-storage' } },
      { binding: 12, visibility: C, buffer: { type: 'storage' } },
    ],
  });
  const drawLayout = device.createBindGroupLayout({
    label: 'points draw',
    entries: [
      { binding: 0, visibility: F | V, buffer: { type: 'uniform' } },
      { binding: 2, visibility: F | V, buffer: { type: 'read-only-storage' } },
      { binding: 8, visibility: F, texture: { sampleType: 'float' } },
      { binding: 9, visibility: V, buffer: { type: 'read-only-storage' } },
      { binding: 10, visibility: F, buffer: { type: 'read-only-storage' } },
    ],
  });
  // All the light of a pixel (light.wgsl), for the places that the eye adapts to and for the display.
  const lightLayout = device.createBindGroupLayout({
    label: 'light',
    entries: [
      { binding: 0, visibility: C | F, buffer: { type: 'uniform' } },
      { binding: 1, visibility: C | F, texture: { sampleType: 'unfilterable-float' } },
      { binding: 2, visibility: C | F, buffer: { type: 'read-only-storage' } },
      { binding: 3, visibility: C | F, texture: { sampleType: 'unfilterable-float' } },
      { binding: 4, visibility: C | F, texture: { sampleType: 'unfilterable-float' } },
    ],
  });
  const placeLayout = device.createBindGroupLayout({
    label: 'place',
    entries: [0, 1, 2, 3, 4].map((binding) => ({ binding, visibility: C, buffer: { type: 'storage' as const } })),
  });
  const displayLayout = device.createBindGroupLayout({
    label: 'display',
    entries: [
      { binding: 0, visibility: F, texture: { sampleType: 'float' } },
      { binding: 1, visibility: F, sampler: {} },
      { binding: 2, visibility: F, buffer: { type: 'read-only-storage' } },
    ],
  });

  const layout = (...groups: GPUBindGroupLayout[]) => device.createPipelineLayout({ bindGroupLayouts: groups });
  const cp = (label: string, module: GPUShaderModule, entryPoint: string, l: GPUPipelineLayout | 'auto') =>
    device.createComputePipelineAsync({ label, layout: l, compute: { module, entryPoint } });

  const [
    transmittance,
    scatteringOrder,
    scatteringDensity,
    skyTransfer,
    skyMap,
    spectralSky,
    sh,
    adapt,
    meterLight,
    meterMerge,
    meterCoarse,
    opticsRows,
    opticsColumns,
    retina,
    pool,
    meterField,
    whitePlaces,
    placeLight,
    placeTotal,
    placeRows,
    placeAsks,
    cull,
    modulate,
  ] = await Promise.all([
    cp('transmittance', lutModule, 'transmittance', layout(atmoLayout, lutLayout)),
    cp('scattering order', lutModule, 'scatteringOrder', layout(atmoLayout, orderLayout)),
    cp('scattering density', lutModule, 'scatteringDensity', layout(atmoLayout, densityLayout)),
    cp('sky transfer', sceneModule, 'skyTransfer', layout(atmoLayout, transferLayout)),
    cp('sky map', skyModule, 'skyMap', layout(atmoLayout, skyLayout)),
    cp('spectral sky', skyModule, 'spectralSky', layout(atmoLayout, skyLayout)),
    cp('sky harmonics', shModule, 'project', layout(shLayout)),
    cp('adapt', adaptModule, 'adapt', layout(atmoLayout, adaptLayout)),
    cp('meter light', meterModule, 'meterLight', layout(meterLayout)),
    cp('meter merge', meterModule, 'meterMerge', layout(meterLayout)),
    cp('meter coarse', meterModule, 'meterCoarse', layout(meterLayout)),
    cp('meter optics rows', meterModule, 'opticsRows', layout(meterLayout)),
    cp('meter optics columns', meterModule, 'opticsColumns', layout(meterLayout)),
    cp('meter retina', meterModule, 'retina', layout(meterLayout)),
    cp('meter pool', meterModule, 'pool', layout(meterLayout)),
    cp('meter field', meterModule, 'meterField', layout(meterLayout)),
    cp('white places', whiteModule, 'whitePlaces', layout(whiteLayout)),
    cp('place light', placeModule, 'placeLight', layout(lightLayout, placeLayout)),
    cp('place total', placeModule, 'placeTotal', layout(lightLayout, placeLayout)),
    cp('place rows', placeModule, 'placeRows', layout(lightLayout, placeLayout)),
    cp('place asks', placeModule, 'placeAsks', layout(lightLayout, placeLayout)),
    cp('cull stars', pointsModule, 'cullStars', layout(atmoLayout, cullLayout)),
    cp('modulate stars', pointsModule, 'modulateStars', layout(atmoLayout, cullLayout)),
  ]);
  const additive: GPUBlendState = {
    color: { srcFactor: 'one', dstFactor: 'one' },
    alpha: { srcFactor: 'one', dstFactor: 'one' },
  };
  // Both add linear light to the points target, in one pass.
  const sprites = (
    label: string,
    vertex: string,
    fragment: string,
    constants?: Record<string, number>,
  ): GPURenderPipelineDescriptor => ({
    label,
    layout: layout(atmoLayout, drawLayout),
    vertex: { module: pointsModule, entryPoint: vertex },
    fragment: {
      module: pointsModule,
      entryPoint: fragment,
      constants,
      targets: [{ format: HDR_FORMAT, blend: additive }],
    },
  });
  const sceneOf = (label: string, entryPoint: string, DETAIL: number, targets: GPUColorTargetState[]) =>
    device.createRenderPipelineAsync({
      label,
      layout: layout(atmoLayout, sceneLayout),
      vertex: { module: sceneModule, entryPoint: 'fullscreen' },
      fragment: { module: sceneModule, entryPoint, constants: { DETAIL }, targets },
    });
  const colourAndMask = [{ format: HDR_FORMAT }, { format: MASK_FORMAT }];
  const [scene, sceneBeside, sceneDetail, points, surfaces, display] = await Promise.all([
    sceneOf('scene', 'sceneFragment', 0, colourAndMask),
    // The same in a pass that also has the lunar target, which it leaves alone.
    sceneOf('scene beside detail', 'sceneFragment', 0, [...colourAndMask, { format: HDR_FORMAT, writeMask: 0 }]),
    sceneOf('scene detail', 'detailFragment', 1, [...colourAndMask, { format: HDR_FORMAT }]),
    device.createRenderPipelineAsync(sprites('points', 'pointVertex', 'pointFragment')),
    device.createRenderPipelineAsync(sprites('surfaces', 'surfaceVertex', 'surfaceFragment', { SURFACE_DETAIL: 0 })),
    device.createRenderPipelineAsync({
      label: 'display',
      layout: layout(lightLayout, displayLayout),
      vertex: { module: displayModule, entryPoint: 'fullscreen' },
      fragment: { module: displayModule, entryPoint: 'present', targets: [{ format: canvasFormat }] },
    }),
  ]);
  /** Bodies with waves or spots: compiled when the first one is drawn. In the app those are the discs of stars; no planet has any yet (spec/planets.md). */
  const createDetailedSurfaces = () =>
    device.createRenderPipeline(
      sprites('surfaces in detail', 'surfaceVertex', 'surfaceFragment', { SURFACE_DETAIL: 1 }),
    );
  /** What lies behind the labels (backdrop.ts): compiled when a label first asks for it. */
  const createBackdrop = () =>
    device.createRenderPipelineAsync({
      label: 'backdrop',
      layout: layout(lightLayout, displayLayout),
      vertex: { module: displayModule, entryPoint: 'fullscreen' },
      fragment: { module: displayModule, entryPoint: 'backdrop', targets: [{ format: 'rgba8unorm' }] },
    });
  return {
    atmoLayout,
    lutLayout,
    orderLayout,
    densityLayout,
    skyLayout,
    shLayout,
    adaptLayout,
    meterLayout,
    whiteLayout,
    sceneLayout,
    transferLayout,
    cullLayout,
    drawLayout,
    lightLayout,
    placeLayout,
    displayLayout,
    transmittance,
    scatteringOrder,
    scatteringDensity,
    skyTransfer,
    skyMap,
    spectralSky,
    sh,
    adapt,
    meterLight,
    meterMerge,
    meterCoarse,
    opticsRows,
    opticsColumns,
    retina,
    pool,
    meterField,
    whitePlaces,
    placeLight,
    placeTotal,
    placeRows,
    placeAsks,
    cull,
    modulate,
    scene,
    sceneBeside,
    sceneDetail,
    points,
    surfaces,
    display,
    createDetailedSurfaces,
    createBackdrop,
  };
}

/** Each compute pipeline's pass descriptor: made once, reused every frame. */
const passes = new WeakMap<GPUComputePipeline, GPUComputePassDescriptor>();
/** One compute pass, labelled by its pipeline (and timed, in development, when `timestamps` is given). */
export function dispatch(
  encoder: GPUCommandEncoder,
  pipeline: GPUComputePipeline,
  x: number,
  y: number,
  g0: GPUBindGroup,
  g1?: GPUBindGroup,
  timestamps?: GPUComputePassTimestampWrites,
  z = 1,
) {
  let descriptor = passes.get(pipeline);
  if (!descriptor) passes.set(pipeline, (descriptor = { label: pipeline.label }));
  if (import.meta.env.DEV) descriptor.timestampWrites = timestamps;
  const pass = encoder.beginComputePass(descriptor);
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, g0);
  if (g1) pass.setBindGroup(1, g1);
  pass.dispatchWorkgroups(x, y, z);
  pass.end();
}
