// The WebGPU renderer, built around an observer who never moves. Work is done when its causes change:
//   once:                                  the landscape texture (src/render/landscape.ts);
//   per place (site, weather, eye height): atmosphere lookups, refraction table;
//   when the Sun or Moon moves:            visible sky tiles, the hemisphere meter, spectral harmonics;
//   when the view changes:                 newly visible tiles, visible catalogue cells, scene;
//   per frame:                             temporal adaptation when needed, scintillation, display dithering.
import { PLANETS } from '../astro/bodies.ts';
import type { Site } from '../astro/earth.ts';
import type { Sky } from '../astro/sky.ts';
import { angle, DEG, dot, type Mat3, type Vec3 } from '../astro/vec.ts';
import {
  bandCoefficients,
  PROFILE_SAMPLES,
  type AtmosphereSettings,
} from '../physics/atmosphere.ts';
import { MOON_GLARE_SAMPLES } from '../physics/moon.ts';
import {
  REFRACTION_SAMPLES,
  refractionElevation,
  type RefractionTable,
} from '../physics/refraction.ts';
import { placeColumn, placePhysics, placeRefraction, type PlacePhysics } from '../physics/place.ts';
import { lowerAirglow, upperAirglow, nightDiffuse } from '../physics/sources.ts';
import { REFLECTANCE_BLUE, REFLECTANCE_RED } from '../physics/reflectance.ts';
import { CIE_V_SCOTOPIC, CIE_X, CIE_Y, CIE_Z } from '../physics/spectralData.ts';
import { zodiacalTexture } from './assets.ts';
import { DisplaySurface, moonDisplayRadius } from './display.ts';
import { bindGroup, bindGroupLayout, shaderModule, StructWriter, uniformBuffer } from './gpu.ts';
import type { Inputs, Source } from './inputs.ts';
import type { Landscape } from './landscape.ts';
import { centrePixelAngle, projectionK, rhoEdge as projectionEdge, viewBasis, type View } from './projection.ts';
import type { ObserverCalibration } from './observer.ts';
import { pointRadianceBound, pointsScale } from './pointScale.ts';
import { GpuTimer } from './timer.ts';
import { SKY_SIZE, SkyCoverage, spriteMargin, TILE_COUNT, visibleTiles } from './skyTiles.ts';
import { POOL, StarTiles } from './starTiles.ts';
import type { StarSurvey } from '../astro/survey.ts';

export type { View } from './projection.ts';
import adaptSource from './shaders/adapt.wgsl?raw';
import atmosphereSource from './shaders/atmosphere.wgsl?raw';
import commonSource from './shaders/common.wgsl?raw';
import displaySource from './shaders/display.wgsl?raw';
import lutSource from './shaders/lut.wgsl?raw';
import pointsSource from './shaders/points.wgsl?raw';
import sceneSource from './shaders/scene.wgsl?raw';
import shSource from './shaders/sh.wgsl?raw';
import skymapSource from './shaders/skymap.wgsl?raw';

export interface Options {
  /** The photographed landscape. */
  terrain: boolean;
  milkyWay: boolean;
  refraction: boolean;
  glare: boolean;
  mesopic: boolean;
  /** The eye's adaptation to the colour of its illuminant (CAT02), seen on a D65 display. */
  chromatic: boolean;
  /** true: visibility of the dark-adapted eye (Crumey 2014); false: a linear camera. */
  eye: boolean;
  /** Seeing FWHM, arcseconds. */
  seeing: number;
  /** Naked-eye limit against a dark sky (2e-4 cd/m²), V. */
  darkSkyLimit: number;
  milkyWayScale: number;
  /** Calibration of the display mapping: scotopic white and the cones' half-chroma luminance (src/render/observer.ts). */
  observer: ObserverCalibration;
  /** Debug: the scene target holds only the analytic coverage of the Moon (R) and Sun (G) discs. */
  geometry?: boolean;
}
export interface Place {
  site: Site;
  /** Eye above the ground, metres. */
  eyeHeight: number;
  atmosphere: AtmosphereSettings;
}

/** Spread small source movements over this many frames, then swap the result in. */
const SKY_BANDS = 8;
const SPECTRAL_SIZE = [64, 32] as const;
const MAX_BODIES = PLANETS.length;
const EMPTY_DRAW = new Uint32Array([6, 0, 0, 0]);
/** A source's spectrum with no light (the Moon by day, in the sky map). */
const NO_LIGHT: number[] = new Array(16).fill(0);
const HDR_FORMAT: GPUTextureFormat = 'rgba16float';

const FLAG_TERRAIN = 1,
  FLAG_MILKY_WAY = 2,
  FLAG_REFRACTION = 4,
  FLAG_GEOMETRY = 16;

interface Targets {
  width: number;
  height: number;
  hdr: GPUTexture;
  mask: GPUTexture;
  points: GPUTexture;
  pointsDraw: GPUBindGroup;
  sky: Map<SkyWriter, { cull: GPUBindGroup; adapt: GPUBindGroup; scene: GPUBindGroup }>;
  display: GPUBindGroup;
  scenePass: GPURenderPassDescriptor;
  pointsPass: GPURenderPassDescriptor;
  displayPass: GPURenderPassDescriptor;
}
interface SkySnapshot {
  sun: Vec3;
  moon: Vec3;
  moonY: number;
  sources: ArrayBuffer;
}

interface SkyWriter {
  texture: GPUTexture;
  sources: GPUBuffer;
  tiles: GPUBuffer;
  group: GPUBindGroup;
  coverage: SkyCoverage;
}

export class Renderer {
  // Group 0: the atmosphere.
  private readonly atmoLayout: GPUBindGroupLayout;
  private readonly atmoUniform: GPUBuffer;
  private readonly profileTex: GPUTexture;
  private readonly transmittanceTex: GPUTexture;
  private readonly multipleTex: GPUTexture;
  private readonly dummyArray: GPUTexture;
  private readonly linearSampler: GPUSampler;
  private readonly mipSampler: GPUSampler;
  private readonly landscapeSampler: GPUSampler;
  private atmoGroup!: GPUBindGroup;
  // Per-place.
  private readonly refractionTex: GPUTexture;
  private readonly zodiacal: GPUTexture;
  // Per source movement.
  private readonly spectralSky: GPUTexture;
  private readonly skySH: GPUBuffer;
  private live: SkyWriter;
  private building: SkyWriter;
  private readonly visible = new Uint32Array(TILE_COUNT);
  private visibleCount = 0;
  private viewChanged = false;
  private readonly shGroup: GPUBindGroup;
  // Per frame.
  private readonly frameUniform: GPUBuffer;
  private readonly pointUniform: GPUBuffer;
  private readonly adaptUniform: GPUBuffer;
  private readonly displayUniform: GPUBuffer;
  private readonly adaptation: GPUBuffer;
  private readonly bodies: GPUBuffer;
  private lastInputs?: Inputs;
  /** The points target's radiance bound (pointScale.ts) of the last frame drawn: adaptation reads that frame. */
  private pointsRadiance = 0;
  private settledSky?: Sky;
  private observerKey = '';
  meterVersion = 0;
  private readonly instances: GPUBuffer;
  /** The survey's stars on the GPU, and the groups of them the cull pass is dispatched over. */
  readonly stars: StarTiles;
  private readonly starGroups: GPUBuffer;
  private readonly drawArgs: GPUBuffer;

  private readonly writers = {
    atmo: new StructWriter(864),
    frame: new StructWriter(816),
    points: new StructWriter(208),
    adapt: new StructWriter(80),
    display: new StructWriter(192 + 16 * MOON_GLARE_SAMPLES),
    sources: new StructWriter(160),
    bodies: new StructWriter(96 * MAX_BODIES),
  };

  private targets?: Targets;
  private place?: Place;
  private refraction?: RefractionTable;
  /** Per place: the refracted horizon, its geometric dip (sine, refraction off) and the largest bending. */
  private placeState = { horizonSin: 0, geometricHorizonSin: 0, maxBending: 0 };
  /** The current instant and progress toward the next one in the second atlas. */
  private skyState: { built?: SkySnapshot; next?: SkySnapshot; band: number; dirty: boolean; version: number } = {
    band: 0,
    dirty: true,
    version: 0,
  };
  /** What the cached scene shows; it is rendered again when any of it changes. */
  private readonly shown = {
    valid: false,
    lunar: false,
    cssHeight: 0,
    flags: 0,
    milkyWayScale: 0,
    skyVersion: 0,
    placeVersion: 0,
    sun: [0, 0, 1] as Vec3,
    moon: [0, 0, 1] as Vec3,
    galactic: [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ] as Mat3,
  };
  /** The view the uniforms were last written for (src/render/projection.ts). */
  private readonly view = {
    azimuth: NaN,
    elevation: NaN,
    fov: NaN,
    width: 0,
    height: 0,
    k: 1,
    margin: 0,
    rhoEdge: 0,
    pixelAngle: 0,
    forward: [0, 1, 0] as Vec3,
    right: [1, 0, 0] as Vec3,
    up: [0, 0, 1] as Vec3,
  };
  private readonly sunApparent: Vec3 = [0, 0, 1];
  private readonly moonApparent: Vec3 = [0, 0, 1];
  private frameIndex = 0;
  /** Set to time every pass (benchmarks); needs the 'timestamp-query' feature. */
  timer?: GpuTimer;
  enableTimer() {
    if (GpuTimer.supported(this.device)) this.timer ??= new GpuTimer(this.device);
    return !!this.timer;
  }
  invalidateSky() {
    this.skyState.dirty = true;
  }
  /** Discard the previous instant's adaptation and the scene stored at that exposure. */
  readapt() {
    this.resetAdaptation = true;
  }
  private placeVersion = 0;
  private resetAdaptation = true;
  /** Whether the spectral sky and its harmonics (the light on the landscape) match the sky map. */
  private terrainLit = false;

  private constructor(
    private readonly device: GPUDevice,
    readonly surface: DisplaySurface,
    survey: StarSurvey,
    private readonly milkyWay: GPUTexture,
    private readonly moonAlbedo: GPUTexture,
    private landscape: Landscape,
    private readonly p: Awaited<ReturnType<typeof createPipelines>>,
  ) {
    const T = GPUTextureUsage,
      B = GPUBufferUsage;
    const tex = (
      label: string,
      size: GPUExtent3DStrict,
      format: GPUTextureFormat,
      extra = 0,
      dimension: GPUTextureDimension = '2d',
    ) => device.createTexture({ label, size, format, dimension, usage: T.TEXTURE_BINDING | extra });

    this.atmoLayout = p.atmoLayout;
    this.atmoUniform = uniformBuffer(device, 'atmosphere', this.writers.atmo.bytes);
    this.profileTex = tex('profile', [PROFILE_SAMPLES, 1], 'rgba32float', T.COPY_DST);
    this.transmittanceTex = tex('transmittance', [256, 64, 4], 'rgba16float', T.STORAGE_BINDING | T.COPY_SRC);
    this.multipleTex = tex('multiple scattering', [64, 32, 4], 'rgba16float', T.STORAGE_BINDING | T.COPY_SRC);
    this.dummyArray = tex('dummy', [1, 1, 4], 'rgba16float');
    this.linearSampler = device.createSampler({ label: 'linear', magFilter: 'linear', minFilter: 'linear' });
    this.mipSampler = device.createSampler({
      label: 'mip',
      magFilter: 'linear',
      minFilter: 'linear',
      mipmapFilter: 'linear',
      addressModeU: 'repeat',
      maxAnisotropy: 1,
    });
    this.landscapeSampler = device.createSampler({
      label: 'landscape',
      magFilter: 'linear',
      minFilter: 'linear',
      mipmapFilter: 'linear',
      addressModeU: 'repeat',
      maxAnisotropy: 8,
    });
    this.refractionTex = tex('refraction', [REFRACTION_SAMPLES, 1], 'rg32float', T.COPY_DST);
    this.zodiacal = zodiacalTexture(device);
    this.spectralSky = tex('spectral sky', [...SPECTRAL_SIZE, 4], 'rgba32float', T.STORAGE_BINDING);
    this.skySH = device.createBuffer({ label: 'sky SH', size: 144 * 4, usage: B.STORAGE });
    const spectral = this.spectralSky.createView({ dimension: '2d-array' });
    const writer = (): SkyWriter => {
      const texture = tex('sky map', [...SKY_SIZE], 'rgba32float', T.STORAGE_BINDING | T.COPY_SRC);
      const coverage = new SkyCoverage();
      const sources = uniformBuffer(device, 'sources', this.writers.sources.bytes);
      const tiles = device.createBuffer({ label: 'sky tiles', size: coverage.work.byteLength, usage: B.STORAGE | B.COPY_DST });
      const group = bindGroup(device, 'sky out', p.skyLayout, [sources, texture.createView(), spectral, tiles]);
      return { texture, sources, tiles, group, coverage };
    };
    this.live = writer();
    this.building = writer();
    this.shGroup = bindGroup(device, 'sh', p.shLayout, [spectral, this.skySH]);
    this.frameUniform = uniformBuffer(device, 'frame', this.writers.frame.bytes);
    this.pointUniform = uniformBuffer(device, 'point frame', this.writers.points.bytes);
    this.adaptUniform = uniformBuffer(device, 'adapt params', this.writers.adapt.bytes);
    this.displayUniform = uniformBuffer(device, 'display', this.writers.display.bytes);
    this.adaptation = device.createBuffer({ label: 'adaptation', size: 128, usage: B.STORAGE | B.COPY_SRC });
    this.bodies = device.createBuffer({ label: 'bodies', size: 96 * MAX_BODIES, usage: B.STORAGE | B.COPY_DST });
    this.instances = device.createBuffer({
      label: 'instances',
      size: 48 * (POOL + MAX_BODIES),
      usage: B.STORAGE,
    });
    this.drawArgs = device.createBuffer({ label: 'draw args', size: 16, usage: B.STORAGE | B.INDIRECT | B.COPY_DST });
    this.stars = new StarTiles(device, survey);
    this.starGroups = device.createBuffer({
      label: 'visible star groups', size: this.stars.groups.byteLength, usage: B.STORAGE | B.COPY_DST,
    });
  }

  static async create(
    device: GPUDevice,
    canvas: HTMLCanvasElement,
    assets: { survey: StarSurvey; milkyWay: GPUTexture; moonAlbedo: GPUTexture; landscape: Landscape },
  ) {
    const surface = new DisplaySurface(device, canvas);
    const pipelines = await createPipelines(device, surface.format);
    return new Renderer(device, surface, assets.survey, assets.milkyWay, assets.moonAlbedo, assets.landscape, pipelines);
  }
  get refractionTable() {
    return this.refraction;
  }

  private atmosphereGroup(transmittance: GPUTexture, multiple: GPUTexture) {
    const array = (t: GPUTexture) => t.createView({ dimension: '2d-array' });
    return bindGroup(this.device, 'atmosphere', this.atmoLayout, [
      this.atmoUniform,
      this.profileTex.createView(),
      array(transmittance),
      array(multiple),
      this.linearSampler,
    ]);
  }

  /**
   * A new place or weather: everything that depends on it is rebuilt now. `physics` may come from a worker
   * (placePhysics in src/render/decode.worker.ts); without it it is computed here, with the same result.
   */
  setPlace(place: Place, physics: PlacePhysics = placePhysics(place.site, place.eyeHeight, place.atmosphere)) {
    const { device } = this;
    const { site, atmosphere } = place;
    const { earthRadiusKm, observerKm } = placeColumn(site, place.eyeHeight);
    const coefficients = bandCoefficients(atmosphere);
    const refraction = placeRefraction(physics);
    this.refraction = refraction;

    const w = this.writers.atmo.reset();
    w.s16(coefficients.rayleigh).s16(coefficients.aerosol).s16(coefficients.ozone);
    w.s16(CIE_X).s16(CIE_Y).s16(CIE_Z).s16(CIE_V_SCOTOPIC).s16(atmosphere.groundAlbedo);
    w.s16(lowerAirglow).s16(upperAirglow).s16(nightDiffuse).s16(REFLECTANCE_RED).s16(REFLECTANCE_BLUE);
    w.float(earthRadiusKm)
      .float(earthRadiusKm + physics.topKm)
      .float(earthRadiusKm + observerKm);
    w.float(atmosphere.aerosolAlbedo).float(atmosphere.aerosolAsymmetry).float(PROFILE_SAMPLES).float(0).float(0);
    device.queue.writeBuffer(this.atmoUniform, 0, w.end());
    device.queue.writeTexture(
      { texture: this.profileTex },
      physics.table,
      { bytesPerRow: PROFILE_SAMPLES * 16 },
      [PROFILE_SAMPLES, 1],
    );

    // Refraction at each sample; rays into the ground hold the value of the lowest ray that reaches space.
    const values = new Float32Array(2 * REFRACTION_SAMPLES);
    const maxBending = refraction.at(refraction.horizonApparent);
    for (let i = 0; i < REFRACTION_SAMPLES; i++) {
      const e = refractionElevation(i / (REFRACTION_SAMPLES - 1));
      values[2 * i] = refraction.at(Math.max(e, refraction.horizonApparent));
      const apparent = refraction.apparentOf(e);
      values[2 * i + 1] = Number.isFinite(apparent) ? apparent - e : maxBending;
    }
    device.queue.writeTexture({ texture: this.refractionTex }, values, { bytesPerRow: values.byteLength }, [
      REFRACTION_SAMPLES,
      1,
    ]);

    // Lookups: transmittance first, then multiple scattering, which reads it.
    const encoder = device.createCommandEncoder({ label: 'atmosphere lookups' });
    const out = (t: GPUTexture) =>
      bindGroup(device, 'lut out', this.p.lutLayout, [t.createView({ dimension: '2d-array' })]);
    const { transmittanceTex: trans, multipleTex: multiple, dummyArray: none } = this;
    this.compute(encoder, this.p.transmittance, [this.atmosphereGroup(none, none), out(trans)], 32, 8);
    this.compute(encoder, this.p.multiple, [this.atmosphereGroup(trans, none), out(multiple)], 8, 4);
    this.atmoGroup = this.atmosphereGroup(this.transmittanceTex, this.multipleTex);

    const collect = this.timer?.finish(encoder);
    device.queue.submit([encoder.finish()]);
    collect?.();
    this.placeState = {
      maxBending,
      horizonSin: Math.sin(refraction.horizonApparent),
      geometricHorizonSin: -Math.sqrt(Math.max(0, 1 - (earthRadiusKm / (earthRadiusKm + observerKm)) ** 2)),
    };
    this.place = place;
    this.placeVersion++;
    this.skyState.dirty = true;
    this.resetAdaptation = true;
  }

  /** The apparent direction of a source at a true direction (refraction inverse); unchanged below the visible horizon. */
  apparent(direction: Vec3, enabled = true): Vec3 {
    return this.apparentInto(direction, enabled, [0, 0, 0]);
  }

  private apparentInto(direction: Vec3, enabled: boolean, out: Vec3): Vec3 {
    out[0] = direction[0];
    out[1] = direction[1];
    out[2] = direction[2];
    const table = this.refraction;
    const h = Math.hypot(direction[0], direction[1]);
    if (!table || !enabled || h === 0) return out;
    const ea = table.apparentOf(Math.atan2(direction[2], h));
    if (!Number.isFinite(ea)) return out;
    const c = Math.cos(ea) / h;
    out[0] = direction[0] * c;
    out[1] = direction[1] * c;
    out[2] = Math.sin(ea);
    return out;
  }

  private ensureTargets(width: number, height: number): Targets {
    if (this.targets && this.targets.width === width && this.targets.height === height) return this.targets;
    this.targets?.hdr.destroy();
    this.targets?.mask.destroy();
    this.targets?.points.destroy();
    const d = this.device;
    const usage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC;
    const hdr = d.createTexture({ label: 'hdr', size: [width, height], format: HDR_FORMAT, usage });
    const mask = d.createTexture({ label: 'sky mask and lunar XYZ', size: [width, height], format: HDR_FORMAT, usage });
    const points = d.createTexture({ label: 'points', size: [width, height], format: HDR_FORMAT, usage });
    const hdrView = hdr.createView(),
      maskView = mask.createView(),
      pointsView = points.createView();
    const clear = (view: GPUTextureView | undefined, alpha = 0): GPURenderPassColorAttachment => ({
      view: view!,
      loadOp: 'clear',
      storeOp: 'store',
      clearValue: [0, 0, 0, alpha],
    });
    this.targets = {
      width,
      height,
      hdr,
      mask,
      points,
      sky: this.skyBindings(hdrView, pointsView, maskView),
      pointsDraw: bindGroup(d, 'points draw', this.p.drawLayout, [
        [0, this.pointUniform],
        [8, maskView],
        [9, this.instances],
      ]),
      display: bindGroup(d, 'display', this.p.displayLayout, [
        this.displayUniform,
        hdrView,
        this.adaptation,
        pointsView,
        maskView,
      ]),
      scenePass: { label: 'scene', colorAttachments: [clear(hdrView), clear(maskView)] },
      pointsPass: { label: 'points', colorAttachments: [clear(pointsView)] },
      displayPass: { label: 'display', colorAttachments: [clear(undefined, 1)] },
    };
    return this.targets;
  }

  /** Prebind both maps. A completed update swaps references without copying the whole atlas. */
  private skyBindings(hdr: GPUTextureView, points: GPUTextureView, mask: GPUTextureView): Targets['sky'] {
    const { device, p, landscape } = this;
    const refraction = this.refractionTex.createView();
    const bindings: Targets['sky'] = new Map();
    for (const writer of [this.live, this.building]) {
      const sky = writer.texture.createView();
      bindings.set(writer, {
        adapt: bindGroup(device, 'adapt', p.adaptLayout, [
          this.adaptUniform, sky, this.adaptation, landscape.horizon, this.frameUniform, hdr, points, this.skySH,
        ]),
        scene: bindGroup(device, 'scene', p.sceneLayout, [
          this.frameUniform, sky, this.milkyWay.createView(), this.moonAlbedo.createView(), refraction, this.adaptation,
          this.mipSampler, this.zodiacal.createView(), landscape.texture.createView(), this.landscapeSampler, landscape.horizon,
        ]),
        cull: bindGroup(device, 'cull', p.cullLayout, [
          this.pointUniform, this.stars.buffer, this.bodies, this.instances, this.drawArgs, sky, refraction, this.adaptation,
          mask, [11, this.starGroups],
        ]),
      });
    }
    return bindings;
  }

  /** Another landscape: the old one is freed after the frames that use it, and the scene is drawn again. */
  setLandscape(landscape: Landscape) {
    if (landscape === this.landscape) return;
    const old = this.landscape;
    this.landscape = landscape;
    const t = this.targets;
    if (t) t.sky = this.skyBindings(t.hdr.createView(), t.points.createView(), t.mask.createView());
    this.placeVersion++;
    void this.device.queue.onSubmittedWorkDone().then(() => old.destroy());
  }

  get landscapeId() {
    return this.landscape.id;
  }

  /** The view's basis and projection constants, recomputed when the view or the target changes. */
  private updateView(view: View, width: number, height: number, seeing: number, planets: Inputs['planets']) {
    const v = this.view;
    this.viewChanged = false;
    const pixelAngle = v.fov === view.fov && v.height === height ? v.pixelAngle : centrePixelAngle(view.fov, height);
    let radius = 0;
    for (const planet of planets) radius = Math.max(radius, planet.angularRadius);
    const margin = spriteMargin(width, height, pixelAngle, seeing, radius);
    if (
      v.margin === margin &&
      v.azimuth === view.azimuth &&
      v.elevation === view.elevation &&
      v.fov === view.fov &&
      v.width === width &&
      v.height === height
    )
      return v;
    const { forward, right, up } = viewBasis(view);
    v.azimuth = view.azimuth;
    v.elevation = view.elevation;
    v.fov = view.fov;
    v.width = width;
    v.height = height;
    v.forward = forward;
    v.right = right;
    v.up = up;
    v.k = projectionK(view.fov);
    v.rhoEdge = projectionEdge(view.fov);
    v.pixelAngle = pixelAngle;
    v.margin = margin;
    this.visibleCount = visibleTiles(v, this.visible);
    this.viewChanged = true;
    return v;
  }

  private writeView(w: StructWriter) {
    const v = this.view;
    return w
      .vec3(v.right)
      .float(v.rhoEdge)
      .vec3(v.up)
      .float(v.k)
      .vec3(v.forward)
      .float(v.width / v.height)
      .vec2(v.width, v.height)
      .float(v.pixelAngle);
  }

  private static writeSource(w: StructWriter, s: Source) {
    return w.vec3(s.direction).float(s.angularRadius).s16(s.irradiance);
  }

  /** One compute pass, labelled (and timed) by its pipeline. */
  private compute(encoder: GPUCommandEncoder, pipeline: GPUComputePipeline, groups: GPUBindGroup[], x: number, y = 1) {
    const pass = encoder.beginComputePass({ label: pipeline.label, timestampWrites: this.timer?.pass(pipeline.label) });
    pass.setPipeline(pipeline);
    groups.forEach((group, i) => pass.setBindGroup(i, group));
    pass.dispatchWorkgroups(x, y);
    pass.end();
  }

  private snapshot(inputs: Inputs, sunUp: boolean): SkySnapshot {
    const w = this.writers.sources.reset();
    Renderer.writeSource(w, inputs.sun);
    Renderer.writeSource(w, sunUp ? { ...inputs.moon, irradiance: NO_LIGHT } : inputs.moon);
    return {
      sun: inputs.sun.direction,
      moon: inputs.moon.direction,
      moonY: inputs.moon.irradiance[6]!,
      sources: w.end().slice(0),
    };
  }

  private fillSky(encoder: GPUCommandEncoder, writer: SkyWriter, snap: SkySnapshot,
    tiles = this.visible, count = this.visibleCount, limit = TILE_COUNT) {
    const n = writer.coverage.collect(tiles, count, limit);
    if (!n) return;
    this.device.queue.writeBuffer(writer.sources, 0, snap.sources);
    this.device.queue.writeBuffer(writer.tiles, 0, writer.coverage.work, 0, n);
    this.compute(encoder, this.p.skyMap, [this.atmoGroup, writer.group], n);
  }

  private finishSky(encoder: GPUCommandEncoder, snap: SkySnapshot, writer: SkyWriter, terrain: boolean) {
    if (writer === this.building) {
      this.building = this.live;
      this.live = writer;
    }
    if (terrain) {
      const [w, h] = SPECTRAL_SIZE;
      this.compute(encoder, this.p.spectralSky, [this.atmoGroup, writer.group], w / 8, h / 8);
      this.compute(encoder, this.p.sh, [this.shGroup], 16);
    }
    this.terrainLit = terrain;
    this.skyState = { built: snap, next: undefined, band: 0, dirty: false, version: this.skyState.version + 1 };
  }

  /** A camera move can uncover tiles in both snapshots. Fill today's holes
   * before drawing, and finish all newly visible tiles before a swap. */
  private updateSky(encoder: GPUCommandEncoder, inputs: Inputs, sunUp: boolean, terrain: boolean) {
    const ss = this.skyState, built = ss.built;
    const movement = !built ? Infinity : Math.max(
      angle(built.sun, inputs.sun.direction) / 1.5e-4,
      angle(built.moon, inputs.moon.direction) / 1e-3,
      Math.abs(inputs.moon.irradiance[6]! / built.moonY - 1) / 0.01,
    );
    if (!built || ss.dirty || (terrain && !this.terrainLit) || movement > 60 || (this.resetAdaptation && (ss.next || movement > 1))) {
      const snap = this.snapshot(inputs, sunUp);
      this.live.coverage.reset();
      this.fillSky(encoder, this.live, snap);
      this.finishSky(encoder, snap, this.live, terrain);
      return;
    }
    if (!ss.next && movement > 1) {
      ss.next = this.snapshot(inputs, sunUp);
      this.building.coverage.reset();
    }
    if (ss.next) {
      const last = ++ss.band === SKY_BANDS;
      const budget = last ? TILE_COUNT : Math.ceil(this.visibleCount / SKY_BANDS);
      this.fillSky(encoder, this.building, ss.next, this.visible, this.visibleCount, budget);
      if (last) {
        this.finishSky(encoder, ss.next, this.building, terrain);
        return;
      }
    }
    if (this.viewChanged) this.fillSky(encoder, this.live, built);
  }

  render(sky: Sky, inputs: Inputs, view: View, options: Options, dt: number, time: number) {
    const { device, placeState: ps, landscape: L } = this;
    const place = this.place;
    if (!place) throw new Error('setPlace first');
    this.surface.resize();
    const { canvas, cssHeight } = this.surface;
    const targets = this.ensureTargets(canvas.width, canvas.height);
    const v = this.updateView(view, targets.width, targets.height, options.seeing, inputs.planets);

    const refraction = options.refraction;
    const sunApparent = this.apparentInto(inputs.sun.direction, refraction, this.sunApparent);
    const moonApparent = this.apparentInto(inputs.moon.direction, refraction, this.moonApparent);
    // By day the moonlit sky and ground are below a thousandth of the sunlit ones: both leave the Moon's light out.
    const sunUp = sunApparent[2] > 0;
    const horizonSin = refraction ? ps.horizonSin : ps.geometricHorizonSin;
    const lit = options.terrain ? 1 : 0;
    const flags =
      (options.terrain ? FLAG_TERRAIN : 0) |
      (options.milkyWay ? FLAG_MILKY_WAY : 0) |
      (refraction ? FLAG_REFRACTION : 0) |
      (options.geometry ? FLAG_GEOMETRY : 0);
    const moonRadius = moonDisplayRadius(sky, view.fov, cssHeight);

    const encoder = device.createCommandEncoder({ label: 'frame' });
    this.updateSky(encoder, inputs, sunUp, options.terrain);
    const bindings = targets.sky.get(this.live)!;

    const s = this.shown, galactic = inputs.enuToGalactic, tolerance = 0.25 * v.pixelAngle;
    const lightingChanged = this.resetAdaptation || s.skyVersion !== this.skyState.version ||
      s.placeVersion !== this.placeVersion || ((s.flags ^ flags) & (FLAG_REFRACTION | FLAG_TERRAIN)) !== 0;
    const refresh = lightingChanged || !s.valid || this.viewChanged || s.cssHeight !== cssHeight ||
      s.flags !== flags || s.milkyWayScale !== options.milkyWayScale ||
      (s.galactic !== galactic && (
        angle(s.sun, inputs.sun.direction) > tolerance ||
        angle(s.moon, inputs.moon.direction) > tolerance ||
        angle(s.galactic[0], galactic[0]) > tolerance ||
        angle(s.galactic[1], galactic[1]) > tolerance ||
        angle(s.galactic[2], galactic[2]) > tolerance
      ));

    // Adaptation also reads the direct sources from this uniform between scene updates.
    if (refresh || this.lastInputs !== inputs) {
      const f = this.writeView(this.writers.frame.reset()).float(time);
      Renderer.writeSource(f, inputs.sun);
      Renderer.writeSource(f, inputs.moon);
      f.s16(inputs.sunLimbMean).s16(inputs.moonPhotometry.kSun).s16(inputs.moonPhotometry.kEarth).s16(inputs.earthshine);
      f.s16(inputs.zodiacal).s16(inputs.dispersion);
      f.mat3(inputs.enuToGalactic).mat3(inputs.enuToEcliptic).mat3(inputs.enuToMoon);
      f.float(inputs.sunEclipticLongitude).uint(flags);
      f.vec4(L.top, L.north, L.bins, lit)
        .vec4(horizonSin, moonApparent[2], options.milkyWayScale, 0)
        .vec3(inputs.moonToSun)
        .float(moonRadius);
      device.queue.writeBuffer(this.frameUniform, 0, f.end());
    }

    // A freshly metered hemisphere is stationary until its lighting changes.
    // Eyepiece views and ongoing temporal adaptation must still sample every frame.
    const t = Math.min(1, Math.max(0, (15 * DEG - view.fov) / (12 * DEG)));
    // The CAT02 gains also follow the observer's calibration and mesopic switch.
    const observerKey = `${options.mesopic}|${options.observer.coneHalf.join()}`;
    const observerChanged = observerKey !== this.observerKey;
    this.observerKey = observerKey;
    if (lightingChanged || observerChanged || this.settledSky !== sky || t > 0) {
      const a = this.writers.adapt.reset();
      a.vec3(sunApparent)
        .float(Math.min(dt, 1))
        .vec3(moonApparent)
        .float(sunUp ? 0 : 1)
        .vec4(L.top, L.north, L.bins, lit);
      a.float(this.resetAdaptation ? 1 : 0)
        .float(t * t * (3 - 2 * t))
        .float(refresh ? 1 : 0)
        .float(sky.moon.illuminatedFraction);
      a.vec2(...options.observer.coneHalf).float(options.mesopic ? 1 : 0).float(this.pointsRadiance);
      device.queue.writeBuffer(this.adaptUniform, 0, a.end());
      this.settledSky = this.resetAdaptation && t === 0 ? sky : undefined;
      this.resetAdaptation = false;
      this.compute(encoder, this.p.adapt, [this.atmoGroup, bindings.adapt], 1);
      this.meterVersion++;
    }

    // ---- the scene
    if (refresh) {
      targets.scenePass.timestampWrites = this.timer?.pass('scene');
      const pass = encoder.beginRenderPass(targets.scenePass);
      pass.setPipeline(this.p.scene);
      pass.setBindGroup(0, this.atmoGroup);
      pass.setBindGroup(1, bindings.scene);
      pass.draw(3);
      pass.end();
      s.valid = true;
      // Only the disc is in the mask. Offscreen glare remains in the display pass.
      const corner = v.pixelAngle * Math.hypot(targets.width, targets.height) / 2;
      const bend = refraction ? ps.maxBending : 0;
      s.lunar = angle(v.forward, inputs.moon.direction) <=
        v.k * Math.atan(corner / v.k) + 1.1 * (bend + moonRadius + v.pixelAngle) + 0.001;
      s.cssHeight = cssHeight;
      s.flags = flags;
      s.milkyWayScale = options.milkyWayScale;
      s.skyVersion = this.skyState.version;
      s.placeVersion = this.placeVersion;
      s.sun = inputs.sun.direction;
      s.moon = inputs.moon.direction;
      s.galactic = galactic;
    }

    // ---- stars and planets: cull on the GPU, draw indirect
    const planets = inputs.planets;
    if (inputs !== this.lastInputs) {
      const bw = this.writers.bodies.reset();
      for (const b of planets)
        bw.vec3(b.direction).float(b.angularRadius).s16(b.irradiance).vec3(b.toSun).float(b.phase);
      device.queue.writeBuffer(this.bodies, 0, bw.end());
      this.lastInputs = inputs;
    }
    const pw = this.writeView(this.writers.points.reset()).float(time);
    pw.mat3(sky.gcrsToEnu).vec3(sky.observerAu).float(sky.yearsSinceJ2000).vec3(sky.beta).uint(POOL);
    pw.uint(planets.length)
      .uint(options.eye ? 0 : 1)
      .float(options.seeing)
      .float(options.darkSkyLimit);
    // Conservative cone to the farthest corner, including the sprite margin and
    // maximum atmospheric bending. Reject stars before refraction and projection.
    const maxBend = refraction ? ps.maxBending : 0;
    const margin = Math.min(v.margin, 64);
    const corner = v.pixelAngle * Math.hypot(targets.width / 2 + margin, targets.height / 2 + margin);
    const cone = v.k * Math.atan(corner / v.k) + maxBend + 1e-4;
    pw.float(horizonSin)
      .float(refraction ? 1 : 0)
      .vec2(horizonSin - maxBend - 1e-4, Math.cos(Math.min(Math.PI, cone)));
    this.pointsRadiance = pointRadianceBound(v.pixelAngle, options.seeing, sky.planets,
      (p) => dot(p.direction, v.forward) >= Math.cos(Math.min(Math.PI, cone + p.angularRadius)));
    pw.vec3(sky.observer.fromSun).float(sky.observer.deflection).float(this.pointsRadiance);
    device.queue.writeBuffer(this.pointUniform, 0, pw.end());
    device.queue.writeBuffer(this.drawArgs, 0, EMPTY_DRAW);
    const floor = horizonSin - maxBend - 1e-4;
    // sin(theta)/rho decreases radially for k in [1,2]. The largest lateral
    // component on each axis occurs on that axis, capped at the hemisphere.
    const extent = (size: number) => Math.sin(Math.min(Math.PI / 2,
      v.k * Math.atan(v.pixelAngle * (size / 2 + margin) / v.k) + maxBend + 1e-4));
    const changed = this.stars.select(sky.gcrsToEnu, v.forward, cone, floor,
      { right: v.right, up: v.up, x: extent(targets.width), y: extent(targets.height) });
    if (changed && this.stars.count) {
      device.queue.writeBuffer(this.starGroups, 0, this.stars.groups, 0, this.stars.count);
    }
    this.compute(encoder, this.p.cull, [this.atmoGroup, bindings.cull], 1 + this.stars.count);
    {
      targets.pointsPass.timestampWrites = this.timer?.pass('points');
      const pass = encoder.beginRenderPass(targets.pointsPass);
      pass.setPipeline(this.p.points);
      pass.setBindGroup(0, this.atmoGroup);
      pass.setBindGroup(1, targets.pointsDraw);
      pass.drawIndirect(this.drawArgs, 0);
      pass.end();
    }

    // ---- display
    const dw = this.writeView(this.writers.display.reset()).float(options.glare ? 1 : 0);
    dw.vec3(sunApparent)
      .float(this.frameIndex++ % 4096)
      .vec3(moonApparent)
      .float(options.mesopic ? 1 : 0);
    dw.vec4(options.chromatic ? 1 : 0, inputs.moon.angularRadius, s.lunar ? 1 : 0, this.pointsRadiance).mat3(
      this.surface.xyzToRgb,
    );
    dw.vec3(inputs.moonBrightAxis).float(moonRadius);
    dw.vec4(...options.observer.scotopicWhite, ...options.observer.coneHalf);
    for (const sample of inputs.moonPhotometry.glare) dw.vec3(sample).float(0);
    device.queue.writeBuffer(this.displayUniform, 0, dw.end());
    {
      const display = targets.displayPass;
      (display.colorAttachments as GPURenderPassColorAttachment[])[0]!.view = this.surface.context
        .getCurrentTexture()
        .createView();
      display.timestampWrites = this.timer?.pass('display');
      const pass = encoder.beginRenderPass(display);
      pass.setPipeline(this.p.display);
      pass.setBindGroup(0, targets.display);
      pass.draw(3);
      pass.end();
    }
    const collect = this.timer?.finish(encoder);
    device.queue.submit([encoder.finish()]);
    collect?.();
  }

  /** Whether the landscape hides a direction (apparent, ENU). */
  terrainHides(dir: Vec3): boolean {
    return this.landscape.hides(dir);
  }

  /**
   * Debug: a rectangle of a target as RGBA floats, rows top to bottom, from the last frame: the scene (XYZV ×
   * adaptation[13]), the stars and planets (`points`, XYZV × adaptation[0], its unit's scale divided out:
   * pointScale.ts) or the `mask` (sky visibility and the
   * absolute XYZ of the sunlit Moon, cd/m²).
   */
  async readScene(
    x: number,
    y: number,
    w: number,
    h: number,
    target: 'scene' | 'points' | 'mask' = 'scene',
  ): Promise<{ width: number; height: number; data: Float32Array }> {
    const t = this.targets;
    if (!t) throw new Error('no frame yet');
    x = Math.max(0, Math.min(t.width - 1, Math.floor(x)));
    y = Math.max(0, Math.min(t.height - 1, Math.floor(y)));
    w = Math.max(1, Math.min(t.width - x, Math.floor(w)));
    h = Math.max(1, Math.min(t.height - y, Math.floor(h)));
    const bytesPerRow = Math.ceil((w * 8) / 256) * 256;
    // The points target's unit, as display.wgsl divides it out: the exposure and bound of the frame it holds, both
    // taken with the copy, before another frame can be drawn.
    const radiance = this.pointsRadiance;
    const exposure = target === 'points' ? this.readAdaptation() : undefined;
    const halves = new Uint16Array(
      await this.readBack(bytesPerRow * h, (e, buffer) =>
        e.copyTextureToBuffer({ texture: target === 'points' ? t.points : target === 'mask' ? t.mask : t.hdr, origin: [x, y] }, { buffer, bytesPerRow }, [w, h]),
      ),
    );
    const unit = exposure ? 1 / pointsScale((await exposure)[0]!, radiance) : 1;
    const data = new Float32Array(w * h * 4);
    for (let row = 0; row < h; row++) {
      for (let i = 0; i < w * 4; i++) data[row * w * 4 + i] = halfToFloat(halves[(row * bytesPerRow) / 2 + i]!) * unit;
    }
    return { width: w, height: h, data };
  }

  /** Debug: one column of the sky map (XYZV per row). */
  async readColumn(u: number): Promise<Float32Array> {
    const texture = this.live.texture;
    const x = Math.max(0, Math.min(texture.width - 1, Math.floor(u * texture.width)));
    const all = new Float32Array(
      await this.readBack(256 * texture.height, (e, buffer) => {
        // Photometry can request directions outside the current view.
        const column = Uint32Array.from({ length: 32 }, (_, row) => row * 64 + (x >> 3));
        if (this.skyState.built) this.fillSky(e, this.live, this.skyState.built, column, column.length);
        e.copyTextureToBuffer({ texture, origin: [x, 0] }, { buffer, bytesPerRow: 256 }, [1, texture.height]);
      }),
    );
    // One rgba32float texel per 256-byte row.
    const out = new Float32Array(texture.height * 4);
    for (let y = 0; y < texture.height; y++) out.set(all.subarray(y * 64, y * 64 + 4), y * 4);
    return out;
  }

  private meterBuffer?: GPUBuffer;

  /** Reads the adaptation state (adapt.wgsl, all 32 floats): exposure, adapted photopic and scotopic luminance, MES2 m, … */
  async readAdaptation(): Promise<Float32Array> {
    // Keep one spare for the next sample. Simultaneous diagnostic reads own
    // separate buffers until their copies finish.
    const buffer = this.meterBuffer ?? this.device.createBuffer({
      size: 128, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });
    this.meterBuffer = undefined;
    const encoder = this.device.createCommandEncoder();
    encoder.copyBufferToBuffer(this.adaptation, 0, buffer, 0, 128);
    this.device.queue.submit([encoder.finish()]);
    try {
      await buffer.mapAsync(GPUMapMode.READ);
      return new Float32Array(buffer.getMappedRange()).slice();
    } finally {
      buffer.unmap();
      if (this.meterBuffer) buffer.destroy();
      else this.meterBuffer = buffer;
    }
  }

  /** Copies into a mappable buffer of `size` bytes and returns them. */
  private async readBack(size: number, copy: (encoder: GPUCommandEncoder, buffer: GPUBuffer) => void) {
    const staging = this.device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const encoder = this.device.createCommandEncoder();
    copy(encoder, staging);
    this.device.queue.submit([encoder.finish()]);
    await staging.mapAsync(GPUMapMode.READ);
    const bytes = staging.getMappedRange().slice(0);
    staging.destroy();
    return bytes;
  }
}

/** A tuple of results as a tuple of shader modules. */
type AllModules<T> = { [K in keyof T]: GPUShaderModule };

async function createPipelines(device: GPUDevice, canvasFormat: GPUTextureFormat) {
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

function halfToFloat(h: number) {
  const sign = h & 0x8000 ? -1 : 1,
    exponent = (h >> 10) & 0x1f,
    mantissa = h & 0x3ff;
  if (exponent === 0) return sign * mantissa * 2 ** -24;
  if (exponent === 31) return mantissa ? NaN : sign * Infinity;
  return sign * (1 + mantissa / 1024) * 2 ** (exponent - 15);
}
