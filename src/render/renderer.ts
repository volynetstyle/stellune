// The WebGPU renderer, built around an observer who never moves. Work is done when its causes change:
//   once:                                  the landscape texture (src/render/landscape.ts);
//   per place (site, weather, eye height): atmosphere lookups, refraction table;
//   when the Sun or Moon moves:            visible sky tiles, the hemisphere meter, spectral harmonics;
//   when the view changes:                 newly visible tiles, visible catalogue cells, scene;
//   per frame:                             temporal adaptation when needed, scintillation, display dithering.
import { PLANETS } from '../astro/bodies.ts';
import type { Sky } from '../astro/sky.ts';
import { angle, copyInto, DEG, identity, type Vec3 } from '../astro/vec.ts';
import { MOON_GLARE_SAMPLES, type AlbedoMap } from '../physics/moon.ts';
import type { PlacePhysics } from '../physics/place.ts';
import { Atmosphere } from './atmosphere.ts';
import { DisplaySurface, moonDisplayRadius } from './display.ts';
import { bindGroup, StructWriter, uniformBuffer } from './gpu.ts';
import type { Landscape } from './landscape.ts';
import type { ObserverCalibration } from './observer.ts';
import { createPipelines, dispatch, HDR_FORMAT, type Pipelines } from './pipelines.ts';
import { pointRadianceBound } from './pointScale.ts';
import { centrePixelAngle, projectionK, rhoEdge as projectionEdge, viewBasis, type View } from './projection.ts';
import { SKY_SIZE, SkyCoverage, spriteMargin, TILE_COUNT, visibleTiles } from './skyTiles.ts';
import { POOL, StarTiles } from './starTiles.ts';
import { createLighting, updateLighting, type LightingState, type Place, type Source } from './state.ts';
import type { GpuTimer } from './timer.ts';
import type { StarSurvey } from '../astro/survey.ts';

export type { View } from './projection.ts';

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
export type { Place } from './state.ts';

/** Spread small source movements over this many frames, then swap the result in. */
const SKY_BANDS = 8;
const SPECTRAL_SIZE = [64, 32] as const;
const MAX_BODIES = PLANETS.length;
const EMPTY_DRAW = new Uint32Array([6, 0, 0, 0]);
/** A source's spectrum with no light (the Moon by day, in the sky map). */
const NO_LIGHT: number[] = new Array(16).fill(0);
const FRAME: GPUCommandEncoderDescriptor = { label: 'frame' };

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
  /** Copies: the lighting is updated in place. */
  readonly sun: Vec3;
  readonly moon: Vec3;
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
  // Group 0 of the atmospheric passes, per place.
  private readonly atmosphere: Atmosphere;
  private readonly mipSampler: GPUSampler;
  private readonly landscapeSampler: GPUSampler;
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
  /** The frame's one command buffer, in the array submit takes: made once, reused. */
  private readonly submit: GPUCommandBuffer[] = [];
  /** The screen the stars are selected for, filled each frame. */
  private readonly starClip = { right: [1, 0, 0] as Vec3, up: [0, 1, 0] as Vec3, x: 0, y: 0 };
  /** The light of the instant drawn, and the version of it the bodies buffer holds. */
  private readonly lighting = createLighting();
  private bodiesVersion = -1;
  private moonMap!: AlbedoMap;
  /** The points target's radiance bound (pointScale.ts) of the last frame drawn: adaptation reads that frame. */
  private pointsRadiance = 0;
  private settledSky?: Sky;
  /** The observer the CAT02 gains were last metered for: mesopic, then the cones' half-chroma luminances. */
  private readonly observerKey = new Float64Array(3).fill(NaN);
  meterVersion = 0;
  private readonly instances: GPUBuffer;
  /** The survey's stars on the GPU, and the groups of them the cull pass is dispatched over. */
  readonly stars: StarTiles;
  private readonly starGroups: GPUBuffer;
  private readonly drawArgs: GPUBuffer;

  private readonly writers = {
    frame: new StructWriter(816),
    points: new StructWriter(208),
    adapt: new StructWriter(80),
    display: new StructWriter(192 + 16 * MOON_GLARE_SAMPLES),
    sources: new StructWriter(160),
    bodies: new StructWriter(96 * MAX_BODIES),
  };

  private targets?: Targets;
  private place?: Place;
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
    /** The lighting version the scene was drawn with, and copies of what it was drawn for. */
    lightingVersion: -1,
    sun: [0, 0, 1] as Vec3,
    moon: [0, 0, 1] as Vec3,
    galactic: identity(),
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
    /** What the margin was computed for: seeing and the largest planet's angular radius. */
    seeing: NaN,
    radius: NaN,
    rhoEdge: 0,
    pixelAngle: 0,
    forward: [0, 1, 0] as Vec3,
    right: [1, 0, 0] as Vec3,
    up: [0, 0, 1] as Vec3,
  };
  private readonly sunApparent: Vec3 = [0, 0, 1];
  private readonly moonApparent: Vec3 = [0, 0, 1];
  private frameIndex = 0;
  /** Dev builds only: times every pass (src/render/inspect.ts enableTimer). Declared, so production has no field. */
  declare timer?: GpuTimer;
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
    private readonly p: Pipelines,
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

    this.atmosphere = new Atmosphere(device, p);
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
    assets: { survey: StarSurvey; milkyWay: GPUTexture; moonAlbedo: GPUTexture; moonMap: AlbedoMap; landscape: Landscape },
  ) {
    const surface = new DisplaySurface(device, canvas);
    const pipelines = await createPipelines(device, surface.format);
    const renderer = new Renderer(device, surface, assets.survey, assets.milkyWay, assets.moonAlbedo, assets.landscape, pipelines);
    renderer.moonMap = assets.moonMap;
    return renderer;
  }
  get refractionTable() {
    return this.atmosphere.refraction;
  }

  /**
   * A new place or weather: everything that depends on it is rebuilt now. `physics` may come from a worker
   * (placePhysics in src/render/decode.worker.ts); without it it is computed here, with the same result.
   */
  setPlace(place: Place, physics?: PlacePhysics) {
    this.atmosphere.set(place, physics, import.meta.env.DEV ? this.timer : undefined);
    this.place = place;
    this.placeVersion++;
    this.skyState.dirty = true;
    this.resetAdaptation = true;
  }

  /** The apparent direction of a source at a true direction (refraction inverse); unchanged below the visible horizon. */
  apparent(direction: Vec3, enabled = true): Vec3 {
    return this.atmosphere.apparentInto(direction, enabled, [0, 0, 0]);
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
    const refraction = this.atmosphere.refractionTexture.createView();
    const bindings: Targets['sky'] = new Map();
    for (const writer of [this.live, this.building]) {
      const sky = writer.texture.createView();
      bindings.set(writer, {
        adapt: bindGroup(device, 'adapt', p.adaptLayout, [
          this.adaptUniform, sky, this.adaptation, landscape.horizon, this.frameUniform, hdr, points, this.skySH,
        ]),
        scene: bindGroup(device, 'scene', p.sceneLayout, [
          this.frameUniform, sky, this.milkyWay.createView(), this.moonAlbedo.createView(), refraction, this.adaptation,
          this.mipSampler, this.atmosphere.zodiacal.createView(), landscape.texture.createView(), this.landscapeSampler, landscape.horizon,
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
  private updateView(view: View, width: number, height: number, seeing: number, planets: LightingState['planets']) {
    const v = this.view;
    this.viewChanged = false;
    const pixelAngle = v.fov === view.fov && v.height === height ? v.pixelAngle : centrePixelAngle(view.fov, height);
    let radius = 0;
    for (let i = 0; i < planets.length; i++) radius = Math.max(radius, planets[i]!.angularRadius);
    const margin = pixelAngle === v.pixelAngle && width === v.width && height === v.height && seeing === v.seeing && radius === v.radius
      ? v.margin
      : spriteMargin(width, height, pixelAngle, seeing, radius);
    v.seeing = seeing;
    v.radius = radius;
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

  /** The view's half-extent across `size` pixels and the sprite margin, as the sine of its angle from the centre. */
  private static extent(v: Renderer['view'], size: number, maxBend: number) {
    return Math.sin(Math.min(Math.PI / 2, v.k * Math.atan(v.pixelAngle * (size / 2 + v.margin) / v.k) + maxBend + 1e-4));
  }

  /** One compute pass, labelled (and timed) by its pipeline. */
  private compute(encoder: GPUCommandEncoder, pipeline: GPUComputePipeline, x: number, y: number, g0: GPUBindGroup, g1?: GPUBindGroup) {
    dispatch(encoder, pipeline, x, y, g0, g1, import.meta.env.DEV ? this.timer?.pass(pipeline.label) : undefined);
  }


  private snapshot(l: LightingState, sunUp: boolean): SkySnapshot {
    const w = this.writers.sources.reset();
    Renderer.writeSource(w, l.sun);
    w.vec3(l.moon.direction).float(l.moon.angularRadius).s16(sunUp ? NO_LIGHT : l.moon.irradiance);
    return {
      sun: [...l.sun.direction],
      moon: [...l.moon.direction],
      moonY: l.moon.irradiance[6]!,
      sources: w.end().slice(0),
    };
  }

  private fillSky(encoder: GPUCommandEncoder, writer: SkyWriter, snap: SkySnapshot,
    tiles = this.visible, count = this.visibleCount, limit = TILE_COUNT) {
    const n = writer.coverage.collect(tiles, count, limit);
    if (!n) return;
    this.device.queue.writeBuffer(writer.sources, 0, snap.sources);
    this.device.queue.writeBuffer(writer.tiles, 0, writer.coverage.work, 0, n);
    this.compute(encoder, this.p.skyMap, n, 1, this.atmosphere.group, writer.group);
  }

  private finishSky(encoder: GPUCommandEncoder, snap: SkySnapshot, writer: SkyWriter, terrain: boolean) {
    if (writer === this.building) {
      this.building = this.live;
      this.live = writer;
    }
    if (terrain) {
      const [w, h] = SPECTRAL_SIZE;
      this.compute(encoder, this.p.spectralSky, w / 8, h / 8, this.atmosphere.group, writer.group);
      this.compute(encoder, this.p.sh, 16, 1, this.shGroup);
    }
    this.terrainLit = terrain;
    this.skyState = { built: snap, next: undefined, band: 0, dirty: false, version: this.skyState.version + 1 };
  }

  /** A camera move can uncover tiles in both snapshots. Fill today's holes
   * before drawing, and finish all newly visible tiles before a swap. */
  private updateSky(encoder: GPUCommandEncoder, inputs: LightingState, sunUp: boolean, terrain: boolean) {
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

  render(sky: Sky, view: View, options: Options, dt: number, time: number) {
    const { device, landscape: L } = this;
    const ps = this.atmosphere.state;
    const place = this.place;
    if (!place) throw new Error('setPlace first');
    const inputs = this.lighting;
    if (inputs.sky !== sky) updateLighting(inputs, sky, this.moonMap);
    this.surface.resize();
    const { canvas, cssHeight } = this.surface;
    const targets = this.ensureTargets(canvas.width, canvas.height);
    const v = this.updateView(view, targets.width, targets.height, options.seeing, inputs.planets);

    const refraction = options.refraction;
    const sunApparent = this.atmosphere.apparentInto(inputs.sun.direction, refraction, this.sunApparent);
    const moonApparent = this.atmosphere.apparentInto(inputs.moon.direction, refraction, this.moonApparent);
    // By day the moonlit sky and ground are below a thousandth of the sunlit ones: both leave the Moon's light out.
    const sunUp = sunApparent[2] > 0;
    const horizonSin = refraction ? ps.horizonSin : ps.geometricHorizonSin;
    const lit = options.terrain ? 1 : 0;
    const flags =
      (options.terrain ? FLAG_TERRAIN : 0) |
      (options.milkyWay ? FLAG_MILKY_WAY : 0) |
      (refraction ? FLAG_REFRACTION : 0) |
      (import.meta.env.DEV && options.geometry ? FLAG_GEOMETRY : 0);
    const moonRadius = moonDisplayRadius(sky, view.fov, cssHeight);

    const encoder = device.createCommandEncoder(FRAME);
    this.updateSky(encoder, inputs, sunUp, options.terrain);
    const bindings = targets.sky.get(this.live)!;

    const s = this.shown, galactic = inputs.enuToGalactic, tolerance = 0.25 * v.pixelAngle;
    const lightingMoved = s.lightingVersion !== inputs.version;
    const lightingChanged = this.resetAdaptation || s.skyVersion !== this.skyState.version ||
      s.placeVersion !== this.placeVersion || ((s.flags ^ flags) & (FLAG_REFRACTION | FLAG_TERRAIN)) !== 0;
    const refresh = lightingChanged || !s.valid || this.viewChanged || s.cssHeight !== cssHeight ||
      s.flags !== flags || s.milkyWayScale !== options.milkyWayScale ||
      (lightingMoved && (
        angle(s.sun, inputs.sun.direction) > tolerance ||
        angle(s.moon, inputs.moon.direction) > tolerance ||
        angle(s.galactic[0], galactic[0]) > tolerance ||
        angle(s.galactic[1], galactic[1]) > tolerance ||
        angle(s.galactic[2], galactic[2]) > tolerance
      ));

    // Adaptation also reads the direct sources from this uniform between scene updates.
    if (refresh || this.bodiesVersion !== inputs.version) {
      const f = this.writeView(this.writers.frame.reset()).float(time);
      Renderer.writeSource(f, inputs.sun);
      Renderer.writeSource(f, inputs.moon);
      f.s16(inputs.sunLimbMean).s16(inputs.moonPhotometry!.kSun).s16(inputs.moonPhotometry!.kEarth).s16(inputs.earthshine);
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
    const key = this.observerKey, cones = options.observer.coneHalf, mesopic = options.mesopic ? 1 : 0;
    const observerChanged = key[0] !== mesopic || key[1] !== cones[0] || key[2] !== cones[1];
    key[0] = mesopic, key[1] = cones[0], key[2] = cones[1];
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
      a.vec2(cones[0], cones[1]).float(options.mesopic ? 1 : 0).float(this.pointsRadiance);
      device.queue.writeBuffer(this.adaptUniform, 0, a.end());
      this.settledSky = this.resetAdaptation && t === 0 ? sky : undefined;
      this.resetAdaptation = false;
      this.compute(encoder, this.p.adapt, 1, 1, this.atmosphere.group, bindings.adapt);
      this.meterVersion++;
    }

    // ---- the scene
    if (refresh) {
      if (import.meta.env.DEV) targets.scenePass.timestampWrites = this.timer?.pass('scene');
      const pass = encoder.beginRenderPass(targets.scenePass);
      pass.setPipeline(this.p.scene);
      pass.setBindGroup(0, this.atmosphere.group);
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
      s.lightingVersion = inputs.version;
      copyInto(s.sun, inputs.sun.direction);
      copyInto(s.moon, inputs.moon.direction);
      for (let r = 0; r < 3; r++) copyInto(s.galactic[r]!, galactic[r]!);
    }

    // ---- stars and planets: cull on the GPU, draw indirect
    const planets = inputs.planets;
    if (this.bodiesVersion !== inputs.version) {
      const bw = this.writers.bodies.reset();
      for (const b of planets)
        bw.vec3(b.direction).float(b.angularRadius).s16(b.irradiance).vec3(b.toSun).float(b.phase);
      device.queue.writeBuffer(this.bodies, 0, bw.end());
      this.bodiesVersion = inputs.version;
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
    const margin = v.margin;
    const corner = v.pixelAngle * Math.hypot(targets.width / 2 + margin, targets.height / 2 + margin);
    const cone = v.k * Math.atan(corner / v.k) + maxBend + 1e-4;
    pw.float(horizonSin)
      .float(refraction ? 1 : 0)
      .vec2(horizonSin - maxBend - 1e-4, Math.cos(Math.min(Math.PI, cone)));
    this.pointsRadiance = pointRadianceBound(v.pixelAngle, options.seeing, sky.planets, v.forward, cone);
    pw.vec3(sky.observer.fromSun).float(sky.observer.deflection).float(this.pointsRadiance);
    device.queue.writeBuffer(this.pointUniform, 0, pw.end());
    device.queue.writeBuffer(this.drawArgs, 0, EMPTY_DRAW);
    const floor = horizonSin - maxBend - 1e-4;
    // sin(theta)/rho decreases radially for k in [1,2]. The largest lateral
    // component on each axis occurs on that axis, capped at the hemisphere.
    const clip = this.starClip;
    clip.right = v.right;
    clip.up = v.up;
    clip.x = Renderer.extent(v, targets.width, maxBend);
    clip.y = Renderer.extent(v, targets.height, maxBend);
    const changed = this.stars.select(sky.gcrsToEnu, v.forward, cone, floor, clip);
    if (changed && this.stars.count) {
      device.queue.writeBuffer(this.starGroups, 0, this.stars.groups, 0, this.stars.count);
    }
    this.compute(encoder, this.p.cull, 1 + this.stars.count, 1, this.atmosphere.group, bindings.cull);
    {
      if (import.meta.env.DEV) targets.pointsPass.timestampWrites = this.timer?.pass('points');
      const pass = encoder.beginRenderPass(targets.pointsPass);
      pass.setPipeline(this.p.points);
      pass.setBindGroup(0, this.atmosphere.group);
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
    const white = options.observer.scotopicWhite;
    dw.vec4(white[0], white[1], cones[0], cones[1]);
    for (const sample of inputs.moonPhotometry!.glare) dw.vec3(sample).float(0);
    device.queue.writeBuffer(this.displayUniform, 0, dw.end());
    {
      const display = targets.displayPass;
      (display.colorAttachments as GPURenderPassColorAttachment[])[0]!.view = this.surface.context
        .getCurrentTexture()
        .createView();
      if (import.meta.env.DEV) display.timestampWrites = this.timer?.pass('display');
      const pass = encoder.beginRenderPass(display);
      pass.setPipeline(this.p.display);
      pass.setBindGroup(0, targets.display);
      pass.draw(3);
      pass.end();
    }
    const collect = import.meta.env.DEV ? this.timer?.finish(encoder) : undefined;
    const submit = this.submit;
    submit[0] = encoder.finish();
    device.queue.submit(submit);
    if (import.meta.env.DEV) collect?.();
  }

  /** Whether the landscape hides a direction (apparent, ENU). */
  terrainHides(dir: Vec3): boolean {
    return this.landscape.hides(dir);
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

}
