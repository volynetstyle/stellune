// The GPU programs: each shader module, the layouts of the bind groups they read, and their pipelines. Compiled once,
// when the renderer is created; nothing here holds data.
import { shaderModule } from './gpu.ts';
import { compiledLater } from './later.ts';
import adaptSource from './shaders/adapt.wgsl?raw';
import atmosphereSource from './shaders/atmosphere.wgsl?raw';
import commonSource from './shaders/common.wgsl?raw';
import displaySource from './shaders/display.wgsl?raw';
import fadeSource from './shaders/fade.wgsl?raw';
import lutSource from './shaders/lut.wgsl?raw';
import mappedSource from './shaders/mapped.wgsl?raw';
import meterSource from './shaders/meter.wgsl?raw';
import eyeSource from './shaders/eye.wgsl?raw';
import whiteSource from './shaders/white.wgsl?raw';
import pointsSource from './shaders/points.wgsl?raw';
import sceneSource from './shaders/scene.wgsl?raw';
import surfaceSource from './shaders/surface.wgsl?raw';
import skymapSource from './shaders/skymap.wgsl?raw';
import skytableSource from './shaders/skytable.wgsl?raw';

/** The format of the HDR targets: the scene, the lunar XYZ, the points. */
export const HDR_FORMAT: GPUTextureFormat = 'rgba16float';
/** The sky mask: the share of each pixel where the sky is seen. */
export const MASK_FORMAT: GPUTextureFormat = 'r16float';

export type AirPipelines = Awaited<ReturnType<typeof createAir>>['air'];
export type Pipelines = Awaited<ReturnType<typeof createAll>>;

/** A tuple of results as a tuple of shader modules. */
type AllModules<T> = { [K in keyof T]: GPUShaderModule };

/**
 * Begins to compile all that the first frame needs. `air` is there first: the tables of a place take the GPU longer
 * than all else before that frame, and need three of the programs. `metered`: the first view is magnified, and the meter
 * is needed for it too. `kept`: the light of a place may be on the device, and the programs that make it are not
 * needed then.
 */
export function createPipelines(
  device: GPUDevice,
  canvasFormat: GPUTextureFormat,
  metered: boolean,
  kept: Promise<boolean>,
) {
  const layouts = airLayouts(device),
    lut = shaderModule(device, 'lut', commonSource, atmosphereSource, lutSource),
    made = createAir(device, lut, layouts, kept),
    air = made.then(({ air }) => air),
    all = createAll(device, canvasFormat, metered, lut, layouts, made);
  // Whoever waits for one of them hears of its failure. The other may fail before anyone does.
  for (const programs of [air, all]) programs.catch(() => {});
  return { air, all };
}

const compute = (
  device: GPUDevice,
  label: string,
  module: GPUShaderModule,
  entryPoint: string,
  bindGroupLayouts: GPUBindGroupLayout[],
  constants?: Record<string, number>,
): GPUComputePipelineDescriptor => ({
  label,
  layout: device.createPipelineLayout({ bindGroupLayouts }),
  compute: { module, entryPoint, ...(constants && { constants }) },
});

/** All that the tables of a place depend on besides what they are given (atmosphere.ts). */
export const AIR_CODE = [commonSource, atmosphereSource, lutSource].join('\n');

/** What the tables of a place are made with (atmosphere.ts). */
async function createAir(
  device: GPUDevice,
  lut: Promise<GPUShaderModule>,
  layouts: ReturnType<typeof airLayouts>,
  kept: Promise<boolean>,
) {
  const { atmoLayout, orderLayout, densityLayout } = layouts,
    module = await lut;
  let rest = () => {};
  const others = new Promise<void>((resolve) => (rest = resolve));
  // The orders of scattering: at once if they are surely needed. Otherwise with the programs of later frames, or when
  // they are asked for. The first has a program of its own: two of half the length are compiled beside each other.
  const order = (label: string, first: boolean) => {
    const program = compiledLater(
      device,
      kept.then((any) => (any ? others : undefined)),
      compute(device, label, module, 'scatteringOrder', [atmoLayout, orderLayout], { FIRST: Number(first) }),
    );
    program.done.catch(() => {});
    return program;
  };
  const firstOrder = order('first order of scattering', true),
    nextOrder = order('next order of scattering', false);
  const scatteringDensity = await device.createComputePipelineAsync(
    compute(device, 'scattering density', module, 'scatteringDensity', [atmoLayout, densityLayout]),
  );
  return { air: { ...layouts, firstOrder, nextOrder, scatteringDensity }, rest };
}

function airLayouts(device: GPUDevice) {
  const { COMPUTE: C, FRAGMENT: F } = GPUShaderStage;
  const atmoLayout = device.createBindGroupLayout({
    label: 'atmosphere',
    entries: [
      { binding: 0, visibility: C | F, buffer: { type: 'uniform' } },
      { binding: 1, visibility: C | F, texture: { sampleType: 'unfilterable-float' } },
      { binding: 2, visibility: C | F, texture: { sampleType: 'unfilterable-float' } },
      { binding: 3, visibility: C | F, texture: { sampleType: 'float', viewDimension: '3d' } },
      { binding: 4, visibility: C | F, sampler: {} },
      { binding: 5, visibility: C | F, texture: { sampleType: 'float', viewDimension: '2d-array' } },
      { binding: 6, visibility: C, texture: { sampleType: 'float', viewDimension: '2d-array' } },
    ],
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
      { binding: 1, visibility: C, buffer: { type: 'uniform' } },
      { binding: 2, visibility: C, buffer: { type: 'read-only-storage' } },
      { binding: 5, visibility: C, buffer: { type: 'uniform' } },
      { binding: 6, visibility: C, storageTexture: { format: 'rgba16float', viewDimension: '3d' } },
      { binding: 7, visibility: C, storageTexture: { format: 'rgba16float', viewDimension: '2d-array' } },
    ],
  });
  return { atmoLayout, orderLayout, densityLayout };
}

async function createAll(
  device: GPUDevice,
  canvasFormat: GPUTextureFormat,
  metered: boolean,
  lut: Promise<GPUShaderModule>,
  { atmoLayout }: ReturnType<typeof airLayouts>,
  made: ReturnType<typeof createAir>,
) {
  const atmo = [commonSource, atmosphereSource];
  const settled = await Promise.allSettled([
    lut,
    shaderModule(device, 'skytable', ...atmo, skytableSource),
    shaderModule(device, 'skymap', commonSource, skymapSource),
    shaderModule(device, 'scene', ...atmo, sceneSource),
    shaderModule(device, 'points', ...atmo, pointsSource, surfaceSource),
    shaderModule(device, 'adapt', ...atmo, eyeSource, adaptSource),
    shaderModule(device, 'meter', commonSource, meterSource),
    shaderModule(device, 'white', commonSource, eyeSource, whiteSource),
    shaderModule(device, 'display', commonSource, displaySource),
  ]);
  // Report every module's errors at once.
  const failed = settled.flatMap((r) => (r.status === 'rejected' ? [(r.reason as Error).message] : []));
  if (failed.length) throw new Error(failed.join('\n'));
  const [, tableModule, skyModule, sceneModule, pointsModule, adaptModule, meterModule, whiteModule, displayModule] =
    settled.map((r) => (r as PromiseFulfilledResult<GPUShaderModule>).value) as AllModules<typeof settled>;
  const { COMPUTE: C, FRAGMENT: F, VERTEX: V } = GPUShaderStage;
  // What makes the skies of a place (skytable.wgsl): the lines of sight, what to make, the skies, sunlight for the eye.
  const sliceLayout = device.createBindGroupLayout({
    label: 'skies',
    entries: [
      { binding: 0, visibility: C, buffer: { type: 'read-only-storage' } },
      { binding: 1, visibility: C, buffer: { type: 'read-only-storage' } },
      { binding: 2, visibility: C, buffer: { type: 'storage' } },
      { binding: 3, visibility: C, buffer: { type: 'uniform' } },
    ],
  });
  // What makes the map of them (skymap.wgsl): the sources, the skies, the night, the skies mixed, the map, its tiles.
  const skyLayout = device.createBindGroupLayout({
    label: 'sky out',
    entries: [
      { binding: 0, visibility: C, buffer: { type: 'uniform' } },
      { binding: 1, visibility: C, buffer: { type: 'read-only-storage' } },
      { binding: 2, visibility: C, buffer: { type: 'read-only-storage' } },
      { binding: 3, visibility: C, buffer: { type: 'storage' } },
      { binding: 4, visibility: C, storageTexture: { format: 'rgba32float' } },
      { binding: 5, visibility: C, buffer: { type: 'read-only-storage' } },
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
      { binding: 18, visibility: F, texture: { sampleType: 'float' } },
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
  const displayLayout = device.createBindGroupLayout({
    label: 'display',
    entries: [
      { binding: 0, visibility: F, buffer: { type: 'uniform' } },
      { binding: 1, visibility: F, texture: { sampleType: 'float' } },
      { binding: 2, visibility: F, buffer: { type: 'read-only-storage' } },
      { binding: 3, visibility: F, texture: { sampleType: 'float' } },
      { binding: 4, visibility: F, texture: { sampleType: 'float' } },
      { binding: 5, visibility: F, texture: { sampleType: 'float' } },
      { binding: 6, visibility: F, sampler: {} },
    ],
  });

  const layout = (...groups: GPUBindGroupLayout[]) => device.createPipelineLayout({ bindGroupLayouts: groups });
  const cp = (label: string, module: GPUShaderModule, entryPoint: string, groups: GPUBindGroupLayout[]) =>
    device.createComputePipelineAsync(compute(device, label, module, entryPoint, groups));

  const computing = Promise.all([
    cp('sky transfer', sceneModule, 'skyTransfer', [atmoLayout, transferLayout]),
    cp('sky slices', tableModule, 'fillSlice', [atmoLayout, sliceLayout]),
    cp('sky mix', skyModule, 'mixSkies', [skyLayout]),
    cp('sky map', skyModule, 'skyMap', [skyLayout]),
    cp('adapt', adaptModule, 'adapt', [atmoLayout, adaptLayout]),
    cp('cull stars', pointsModule, 'cullStars', [atmoLayout, cullLayout]),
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
  const sceneOf = (label: string, entryPoint: string, DETAIL: number, DISCS: number, targets: GPUColorTargetState[]) =>
    device.createRenderPipelineAsync({
      label,
      layout: layout(atmoLayout, sceneLayout),
      vertex: { module: sceneModule, entryPoint: 'fullscreen' },
      fragment: { module: sceneModule, entryPoint, constants: { DETAIL, DISCS }, targets },
    });
  const colourAndMask = [{ format: HDR_FORMAT }, { format: MASK_FORMAT }];
  const drawing = Promise.all([
    sceneOf('scene', 'sceneFragment', 0, 0, colourAndMask),
    sceneOf('scene with fields', 'sceneFragment', 1, 0, colourAndMask),
    // The first in a pass that also has the lunar target, which it leaves alone.
    sceneOf('scene beside detail', 'sceneFragment', 0, 0, [...colourAndMask, { format: HDR_FORMAT, writeMask: 0 }]),
    sceneOf('scene detail', 'detailFragment', 1, 1, [...colourAndMask, { format: HDR_FORMAT }]),
    device.createRenderPipelineAsync(sprites('points', 'pointVertex', 'pointFragment')),
    device.createRenderPipelineAsync(sprites('surfaces', 'surfaceVertex', 'surfaceFragment', { SURFACE_DETAIL: 0 })),
    device.createRenderPipelineAsync({
      label: 'display',
      layout: layout(displayLayout),
      vertex: { module: displayModule, entryPoint: 'fullscreen' },
      fragment: { module: displayModule, entryPoint: 'present', targets: [{ format: canvasFormat }] },
    }),
  ]);
  // After all that the first frame needs, whose programs would share the processor with them: the meter and its whites,
  // which only a magnified view has, and the program of a frame whose geometry stands, which is never the first.
  const needed = Promise.all([made, computing, drawing]);
  const later = (...given: [string, GPUShaderModule, string, GPUBindGroupLayout[]]) =>
    compiledLater(device, metered ? Promise.resolve() : needed, compute(device, ...given));
  const rest = {
    meterLight: later('meter light', meterModule, 'meterLight', [meterLayout]),
    meterMerge: later('meter merge', meterModule, 'meterMerge', [meterLayout]),
    meterCoarse: later('meter coarse', meterModule, 'meterCoarse', [meterLayout]),
    opticsRows: later('meter optics rows', meterModule, 'opticsRows', [meterLayout]),
    opticsColumns: later('meter optics columns', meterModule, 'opticsColumns', [meterLayout]),
    retina: later('meter retina', meterModule, 'retina', [meterLayout]),
    pool: later('meter pool', meterModule, 'pool', [meterLayout]),
    meterField: later('meter field', meterModule, 'meterField', [meterLayout]),
    whitePlaces: later('white places', whiteModule, 'whitePlaces', [whiteLayout]),
    modulate: later('modulate stars', pointsModule, 'modulateStars', [atmoLayout, cullLayout]),
  };
  const meter = Promise.all(Object.values(rest).map(({ done }) => done));
  const complete = Promise.all([
    meter,
    needed.then(([{ air, rest }]) => {
      rest();
      return Promise.all([air.firstOrder.done, air.nextOrder.done]);
    }),
  ]).then(() => {});
  complete.catch(() => {});
  const [
    { air },
    [skyTransfer, fillSlice, mixSkies, skyMap, adapt, cull],
    [scene, sceneFields, sceneBeside, sceneDetail, points, surfaces, display],
  ] = await needed;
  if (metered) await meter;
  /** Bodies with waves or spots: compiled when the first one is drawn. In the app those are the discs of stars. */
  const createDetailedSurfaces = () =>
    device.createRenderPipeline(
      sprites('surfaces in detail', 'surfaceVertex', 'surfaceFragment', { SURFACE_DETAIL: 1 }),
    );
  /** Planets with a map of their surface (planetMaps.ts), without rings and with them: compiled with the first map. */
  const createMapped = async () => {
    const module = await shaderModule(device, 'mapped planets', ...atmo, pointsSource, surfaceSource, mappedSource);
    const mapLayout = device.createBindGroupLayout({
      label: 'mapped planet',
      entries: [
        { binding: 0, visibility: F | V, buffer: { type: 'uniform' } },
        { binding: 1, visibility: F, texture: { sampleType: 'float', viewDimension: 'cube' } },
        { binding: 2, visibility: F, sampler: {} },
        { binding: 3, visibility: F, texture: { sampleType: 'unfilterable-float' } },
      ],
    });
    const mapped = (label: string, RINGS: number) =>
      device.createRenderPipelineAsync({
        label,
        layout: layout(atmoLayout, drawLayout, mapLayout),
        vertex: { module, entryPoint: 'mappedVertex', constants: { RINGS } },
        fragment: {
          module,
          entryPoint: 'mappedFragment',
          constants: { RINGS, SURFACE_DETAIL: 0 },
          targets: [{ format: HDR_FORMAT, blend: additive }],
        },
      });
    const [globe, ringed] = await Promise.all([mapped('mapped planets', 0), mapped('mapped planet with rings', 1)]);
    return { layout: mapLayout, globe, ringed };
  };
  /** What lies behind the labels (backdrop.ts): compiled when a label first asks for it. */
  const createBackdrop = () =>
    device.createRenderPipelineAsync({
      label: 'backdrop',
      layout: layout(displayLayout),
      vertex: { module: displayModule, entryPoint: 'fullscreen' },
      fragment: { module: displayModule, entryPoint: 'backdrop', targets: [{ format: 'rgba8unorm' }] },
    });
  /** The last picture over the new one (fade.ts): compiled once a first picture is on screen. */
  const createFade = async () => {
    const module = await shaderModule(device, 'fade', commonSource, fadeSource),
      blend: GPUBlendState = {
        color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
        alpha: { srcFactor: 'zero', dstFactor: 'one' },
      };
    return device.createRenderPipelineAsync({
      label: 'fade',
      layout: 'auto',
      vertex: { module, entryPoint: 'fullscreen' },
      fragment: { module, entryPoint: 'giveWay', targets: [{ format: canvasFormat, blend }] },
    });
  };
  return {
    ...air,
    sliceLayout,
    skyLayout,
    adaptLayout,
    meterLayout,
    whiteLayout,
    sceneLayout,
    transferLayout,
    cullLayout,
    drawLayout,
    displayLayout,
    skyTransfer,
    fillSlice,
    mixSkies,
    skyMap,
    adapt,
    cull,
    ...rest,
    /** Once these are there too. */
    complete,
    scene,
    sceneFields,
    sceneBeside,
    sceneDetail,
    points,
    surfaces,
    display,
    createDetailedSurfaces,
    createMapped,
    createBackdrop,
    createFade,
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
