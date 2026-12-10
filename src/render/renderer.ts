// The WebGPU renderer, built around an observer who never moves. Work is done when its causes change:
//   per place (site, weather, eye height): atmosphere lookups, refraction table, the landscape and its panorama;
//   when the Sun or Moon moves:            the sky in direction space, its spectral harmonics, the aerial volume;
//   per frame:                             adaptation, the scene pass, the star cull and draw, the display.
import { localEarthRadius, type Site } from '../astro/earth.ts';
import type { Sky } from '../astro/sky.ts';
import { angle, type Vec3 } from '../astro/vec.ts';
import { atmosphereProfile, bandCoefficients, PROFILE_SAMPLES, type AtmosphereSettings } from '../physics/atmosphere.ts';
import { REFRACTION_SAMPLES, refractionElevation, refractionTable, type RefractionTable } from '../physics/refraction.ts';
import { airglowZenith, nightDiffuse } from '../physics/sources.ts';
import { CIE_V_SCOTOPIC, CIE_X, CIE_Y, CIE_Z, SOLAR_IRRADIANCE } from '../physics/spectralData.ts';
import type { StarCatalog } from './assets.ts';
import { bindGroup, bindGroupLayout, shaderModule, StructWriter, uniformBuffer } from './gpu.ts';
import type { Inputs, Source } from './inputs.ts';
import { centrePixelAngle, projectionK, rhoEdge as projectionEdge, viewBasis, type View } from './projection.ts';
import { GpuTimer } from './timer.ts';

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
import terrainSource from './shaders/terrain.wgsl?raw';

export interface Options {
  terrain: boolean;
  milkyWay: boolean;
  refraction: boolean;
  glare: boolean;
  mesopic: boolean;
  /** The eye's adaptation to the colour of its illuminant (CAT02), seen on a D65 display. */
  chromatic: boolean;
  /** true: visibility of the dark-adapted eye (Crumey 2014); false: a linear camera. */
  eye: boolean;
  /** Exposure compensation, stops. */
  compensation: number;
  /** Seeing FWHM, arcseconds. */
  seeing: number;
  /** Naked-eye limit against a dark sky (2e-4 cd/m²), V. */
  darkSkyLimit: number;
  milkyWayScale: number;
  /** Debug: the scene target holds only the analytic coverage of the Moon (R) and Sun (G) discs. */
  geometry?: boolean;
}
export interface Place {
  site: Site;
  /** Eye above the ground, metres. */
  eyeHeight: number;
  atmosphere: AtmosphereSettings;
  /** Seed of the procedural landscape. */
  seed: number;
}

const SKY_SIZE = [512, 256] as const;
/** Small source movements rebuild the sky map in this many row bands, one per frame, then swap it in. */
const SKY_BANDS = 8;
const SPECTRAL_SIZE = [64, 32] as const;
const AERIAL_SIZE = [128, 64, 32] as const;
const TERRAIN_SIZE = 2048;
const PANORAMA_SIZE = [2048, 1024] as const;
const NEAR_HALF_M = 12_000, FAR_HALF_M = 150_000;
/** Terrestrial refraction coefficient: the landscape is drawn on a sphere of radius R / (1 − k). */
const TERRESTRIAL_K = 0.13;
const INSTANCE_CAPACITY = 1 << 17;
const MAX_BODIES = 16;
const HDR_FORMAT: GPUTextureFormat = 'rgba16float';

const DEG = Math.PI / 180;
const FLAG_TERRAIN = 1, FLAG_MILKY_WAY = 2, FLAG_REFRACTION = 4, FLAG_PANORAMA = 8, FLAG_GEOMETRY = 16;


interface Targets {
  width: number; height: number; hdr: GPUTexture; mask: GPUTexture; points: GPUTexture;
  pointsDraw: GPUBindGroup; cull: GPUBindGroup; display: GPUBindGroup;
}
interface SkySnapshot { sun: Vec3; moon: Vec3; moonY: number; sources: ArrayBuffer }

export class Renderer {
  private readonly context: GPUCanvasContext;
  private readonly format: GPUTextureFormat;
  // Group 0: the atmosphere.
  private readonly atmoLayout: GPUBindGroupLayout;
  private readonly atmoUniform: GPUBuffer;
  private readonly profileTex: GPUTexture;
  private readonly transmittanceTex: GPUTexture;
  private readonly multipleTex: GPUTexture;
  private readonly dummyArray: GPUTexture;
  private readonly linearSampler: GPUSampler;
  private readonly mipSampler: GPUSampler;
  private atmoGroup!: GPUBindGroup;
  // Per-place.
  private readonly refractionTex: GPUTexture;
  private readonly heights: GPUTexture;
  private readonly normals: GPUTexture;
  private readonly panorama: GPUTexture;
  private readonly terrainParams: GPUBuffer;
  // Per source movement.
  private readonly sourcesUniform: GPUBuffer;
  private readonly skyMap: GPUTexture;
  private readonly skyBuild: GPUTexture;
  private readonly spectralSky: GPUTexture;
  private readonly aerialInscatter: GPUTexture;
  private readonly aerialDepth: GPUTexture;
  private readonly skySH: GPUBuffer;
  // Per frame.
  private readonly frameUniform: GPUBuffer;
  private readonly pointUniform: GPUBuffer;
  private readonly adaptUniform: GPUBuffer;
  private readonly displayUniform: GPUBuffer;
  private readonly adaptation: GPUBuffer;
  private readonly bodies: GPUBuffer;
  private readonly instances: GPUBuffer;
  private readonly drawArgs: GPUBuffer;

  private readonly writers = {
    atmo: new StructWriter(736), frame: new StructWriter(816), points: new StructWriter(176), adapt: new StructWriter(64),
    display: new StructWriter(112), sources: new StructWriter(160), terrain: new StructWriter(16), bodies: new StructWriter(96 * MAX_BODIES),
  };

  private targets?: Targets;
  private place?: Place;
  private refraction?: RefractionTable;
  private placeState = { earthRadiusKm: 6371, siteAltitudeKm: 0, horizonSin: 0, terrainKey: '', panoramaReady: false };
  /** The sky map: `built` is the snapshot it shows; `band` counts the progress of the next one into skyBuild. */
  private skyState: { built?: SkySnapshot; next?: SkySnapshot; band: number; dirty: boolean; version: number } = { band: 0, dirty: true, version: 0 };
  /** What the cached scene shows; it is rendered again when any of it changes. */
  private sceneState?: { key: string; sun: Vec3; moon: Vec3; galactic: Vec3[] };
  private frameIndex = 0;
  /** Set to time every pass (benchmarks); needs the 'timestamp-query' feature. */
  timer?: GpuTimer;
  enableTimer() { if (GpuTimer.supported(this.device)) this.timer ??= new GpuTimer(this.device); return !!this.timer; }
  /** Debug: scale of the Sun's and Moon's light in the sky map (set, then call invalidateSky). */
  debugSources: [number, number] = [1, 1];
  invalidateSky() { this.skyState.dirty = true; }
  private placeVersion = 0;
  private resetAdaptation = true;

  private constructor(
    private readonly device: GPUDevice,
    canvas: HTMLCanvasElement,
    private readonly stars: StarCatalog,
    private readonly milkyWay: GPUTexture,
    private readonly moonAlbedo: GPUTexture,
    private readonly p: Awaited<ReturnType<typeof createPipelines>>,
  ) {
    this.context = canvas.getContext('webgpu')!;
    this.format = navigator.gpu.getPreferredCanvasFormat();
    this.context.configure({ device, format: this.format, alphaMode: 'opaque' });
    const T = GPUTextureUsage, B = GPUBufferUsage;
    const tex = (label: string, size: GPUExtent3DStrict, format: GPUTextureFormat, extra = 0, dimension: GPUTextureDimension = '2d') =>
      device.createTexture({ label, size, format, dimension, usage: T.TEXTURE_BINDING | extra });

    this.atmoLayout = p.atmoLayout;
    this.atmoUniform = uniformBuffer(device, 'atmosphere', 736);
    this.profileTex = tex('profile', [PROFILE_SAMPLES, 1], 'rgba32float', T.COPY_DST);
    this.transmittanceTex = tex('transmittance', [256, 64, 4], 'rgba16float', T.STORAGE_BINDING | T.COPY_SRC);
    this.multipleTex = tex('multiple scattering', [32, 32, 4], 'rgba16float', T.STORAGE_BINDING | T.COPY_SRC);
    this.dummyArray = tex('dummy', [1, 1, 4], 'rgba16float');
    this.linearSampler = device.createSampler({ label: 'linear', magFilter: 'linear', minFilter: 'linear' });
    this.mipSampler = device.createSampler({
      label: 'mip', magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'repeat', maxAnisotropy: 1,
    });
    this.refractionTex = tex('refraction', [REFRACTION_SAMPLES, 1], 'r32float', T.COPY_DST);
    this.heights = tex('heights', [TERRAIN_SIZE, TERRAIN_SIZE, 2], 'r32float', T.STORAGE_BINDING);
    this.normals = tex('normals', [TERRAIN_SIZE, TERRAIN_SIZE, 2], 'rgba16float', T.STORAGE_BINDING);
    this.panorama = tex('panorama', [...PANORAMA_SIZE], 'r32float', T.STORAGE_BINDING | T.COPY_SRC);
    this.terrainParams = uniformBuffer(device, 'terrain params', 16);
    this.sourcesUniform = uniformBuffer(device, 'sources', 176);
    this.skyMap = tex('sky map', [...SKY_SIZE], 'rgba32float', T.COPY_DST | T.COPY_SRC);
    this.skyBuild = tex('sky map (building)', [...SKY_SIZE], 'rgba32float', T.STORAGE_BINDING | T.COPY_SRC);
    this.spectralSky = tex('spectral sky', [...SPECTRAL_SIZE, 4], 'rgba32float', T.STORAGE_BINDING);
    this.aerialInscatter = tex('aerial inscatter', [...AERIAL_SIZE], 'rgba32float', T.STORAGE_BINDING, '3d');
    this.aerialDepth = tex('aerial depth', [AERIAL_SIZE[0], AERIAL_SIZE[1], AERIAL_SIZE[2] * 4], 'rgba16float', T.STORAGE_BINDING, '3d');
    this.skySH = device.createBuffer({ label: 'sky SH', size: 144 * 4, usage: B.STORAGE });
    this.frameUniform = uniformBuffer(device, 'frame', 816);
    this.pointUniform = uniformBuffer(device, 'point frame', 176);
    this.adaptUniform = uniformBuffer(device, 'adapt params', 64);
    this.displayUniform = uniformBuffer(device, 'display', 112);
    this.adaptation = device.createBuffer({ label: 'adaptation', size: 64, usage: B.STORAGE | B.COPY_SRC });
    this.bodies = device.createBuffer({ label: 'bodies', size: 96 * MAX_BODIES, usage: B.STORAGE | B.COPY_DST });
    this.instances = device.createBuffer({ label: 'instances', size: 48 * INSTANCE_CAPACITY, usage: B.STORAGE });
    this.drawArgs = device.createBuffer({ label: 'draw args', size: 16, usage: B.STORAGE | B.INDIRECT | B.COPY_DST });
  }

  static async create(device: GPUDevice, canvas: HTMLCanvasElement, assets: { stars: StarCatalog; milkyWay: GPUTexture; moonAlbedo: GPUTexture }) {
    const pipelines = await createPipelines(device, navigator.gpu.getPreferredCanvasFormat());
    return new Renderer(device, canvas, assets.stars, assets.milkyWay, assets.moonAlbedo, pipelines);
  }

  get refractionTable() { return this.refraction; }

  private atmosphereGroup(transmittance: GPUTexture, multiple: GPUTexture) {
    const array = (t: GPUTexture) => t.createView({ dimension: '2d-array' });
    return bindGroup(this.device, 'atmosphere', this.atmoLayout, [
      this.atmoUniform, this.profileTex.createView(), array(transmittance), array(multiple), this.linearSampler,
    ]);
  }

  /** A new place or weather: everything that depends on it is rebuilt now. */
  setPlace(place: Place) {
    const { device } = this;
    const { site, atmosphere } = place;
    const earthRadiusKm = localEarthRadius(site.latitude);
    const siteAltitudeKm = site.height / 1000;
    const observerKm = siteAltitudeKm + place.eyeHeight / 1000;
    const profile = atmosphereProfile(atmosphere);
    const coefficients = bandCoefficients(atmosphere);
    const refraction = refractionTable(atmosphere, earthRadiusKm, observerKm);
    this.refraction = refraction;

    const w = this.writers.atmo.reset();
    w.s16(coefficients.rayleigh).s16(coefficients.aerosol).s16(coefficients.ozone).s16(SOLAR_IRRADIANCE);
    w.s16(CIE_X).s16(CIE_Y).s16(CIE_Z).s16(CIE_V_SCOTOPIC).s16(atmosphere.groundAlbedo).s16(airglowZenith).s16(nightDiffuse);
    w.float(earthRadiusKm).float(earthRadiusKm + profile.topKm).float(earthRadiusKm + observerKm);
    w.float(atmosphere.aerosolAlbedo).float(atmosphere.aerosolAsymmetry).float(PROFILE_SAMPLES).float(0).float(0);
    device.queue.writeBuffer(this.atmoUniform, 0, w.end());
    device.queue.writeTexture({ texture: this.profileTex }, profile.table as Float32Array<ArrayBuffer>, { bytesPerRow: PROFILE_SAMPLES * 16 }, [PROFILE_SAMPLES, 1]);

    // Refraction at each sample; rays into the ground hold the value of the lowest ray that reaches space.
    const values = new Float32Array(REFRACTION_SAMPLES);
    for (let i = 0; i < REFRACTION_SAMPLES; i++) {
      const r = refraction.at(Math.max(refractionElevation(i / (REFRACTION_SAMPLES - 1)), refraction.horizonApparent));
      values[i] = Number.isFinite(r) ? r : 0;
    }
    device.queue.writeTexture({ texture: this.refractionTex }, values, { bytesPerRow: REFRACTION_SAMPLES * 4 }, [REFRACTION_SAMPLES, 1]);

    // Lookups: transmittance first, then multiple scattering, which reads it.
    const encoder = device.createCommandEncoder({ label: 'atmosphere lookups' });
    const lut = (target: GPUTexture, group0: GPUBindGroup, pipeline: GPUComputePipeline, x: number, y: number) => {
      const pass = encoder.beginComputePass({ label: pipeline.label, timestampWrites: this.timer?.pass(pipeline.label) });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group0);
      pass.setBindGroup(1, bindGroup(device, 'lut out', this.p.lutLayout, [target.createView({ dimension: '2d-array' })]));
      pass.dispatchWorkgroups(x, y);
      pass.end();
    };
    lut(this.transmittanceTex, this.atmosphereGroup(this.dummyArray, this.dummyArray), this.p.transmittance, 32, 8);
    lut(this.multipleTex, this.atmosphereGroup(this.transmittanceTex, this.dummyArray), this.p.multiple, 4, 4);
    this.atmoGroup = this.atmosphereGroup(this.transmittanceTex, this.multipleTex);

    // The landscape: generated on the GPU from the seed, once per site.
    const terrainKey = `${site.latitude},${site.longitude},${place.seed}`;
    if (terrainKey !== this.placeState.terrainKey) {
      const t = this.writers.terrain.reset();
      t.vec2(NEAR_HALF_M, FAR_HALF_M).float(place.seed).float(TERRAIN_SIZE);
      device.queue.writeBuffer(this.terrainParams, 0, t.end());
      const n = TERRAIN_SIZE / 8;
      let pass = encoder.beginComputePass({ label: 'terrain heights', timestampWrites: this.timer?.pass('terrain heights') });
      pass.setPipeline(this.p.heights);
      pass.setBindGroup(0, bindGroup(device, 'terrain heights', this.p.heights.getBindGroupLayout(0), [
        [0, this.terrainParams], [1, this.heights.createView({ dimension: '2d-array' })],
      ]));
      pass.dispatchWorkgroups(n, n, 2);
      pass.end();
      pass = encoder.beginComputePass({ label: 'terrain normals', timestampWrites: this.timer?.pass('terrain normals') });
      pass.setPipeline(this.p.normals);
      pass.setBindGroup(0, bindGroup(device, 'terrain normals', this.p.normals.getBindGroupLayout(0), [
        [0, this.terrainParams], [2, this.heights.createView({ dimension: '2d-array' })], [3, this.normals.createView({ dimension: '2d-array' })],
      ]));
      pass.dispatchWorkgroups(n, n, 2);
      pass.end();
      this.placeState.terrainKey = terrainKey;
    }
    const collect = this.timer?.finish(encoder);
    device.queue.submit([encoder.finish()]);
    collect?.();
    this.placeState = {
      ...this.placeState, earthRadiusKm, siteAltitudeKm,
      horizonSin: Math.sin(refraction.horizonApparent), panoramaReady: false,
    };
    this.place = place;
    this.placeVersion++;
    this.panoramaCpu = undefined;
    this.skyState.dirty = true;
    this.resetAdaptation = true;
  }

  /** The apparent direction of a source at a true direction (refraction inverse); unchanged below the visible horizon. */
  apparent(direction: Vec3, enabled = true): Vec3 {
    const table = this.refraction;
    if (!table || !enabled) return direction;
    const h = Math.hypot(direction[0], direction[1]);
    const e = Math.atan2(direction[2], h);
    const ea = table.apparentOf(e);
    if (!Number.isFinite(ea) || h === 0) return direction;
    return [(direction[0] / h) * Math.cos(ea), (direction[1] / h) * Math.cos(ea), Math.sin(ea)];
  }

  private ensureTargets(width: number, height: number): Targets {
    if (this.targets && this.targets.width === width && this.targets.height === height) return this.targets;
    this.targets?.hdr.destroy();
    this.targets?.mask.destroy();
    this.targets?.points.destroy();
    const usage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC;
    const hdr = this.device.createTexture({ label: 'hdr', size: [width, height], format: HDR_FORMAT, usage });
    const mask = this.device.createTexture({ label: 'sky mask', size: [width, height], format: 'r8unorm', usage });
    const points = this.device.createTexture({ label: 'points', size: [width, height], format: HDR_FORMAT, usage });
    const d = this.device;
    this.targets = {
      width, height, hdr, mask, points,
      cull: bindGroup(d, 'cull', this.p.cullLayout, [
        this.pointUniform, this.stars.buffer, this.bodies, this.instances, this.drawArgs,
        this.skyMap.createView(), this.refractionTex.createView(), this.adaptation, mask.createView(),
      ]),
      pointsDraw: bindGroup(d, 'points draw', this.p.drawLayout, [[0, this.pointUniform], [8, mask.createView()], [9, this.instances]]),
      display: bindGroup(d, 'display', this.p.displayLayout, [this.displayUniform, hdr.createView(), this.adaptation, points.createView()]),
    };
    return this.targets;
  }

  private sceneGroup(panorama: GPUTexture) {
    return bindGroup(this.device, 'scene', this.p.sceneLayout, [
      this.frameUniform, this.skyMap.createView(), this.skySH, this.heights.createView({ dimension: '2d-array' }),
      this.normals.createView({ dimension: '2d-array' }), this.milkyWay.createView(), this.moonAlbedo.createView(),
      this.refractionTex.createView(), this.adaptation, this.mipSampler, this.aerialInscatter.createView(),
      this.aerialDepth.createView(), panorama.createView(),
    ]);
  }
  private sceneGroups?: { normal: GPUBindGroup; forPanorama: GPUBindGroup; dummyPanorama: GPUTexture };

  render(sky: Sky, inputs: Inputs, view: View, options: Options, dt: number, time: number) {
    const { device } = this;
    const place = this.place;
    if (!place) throw new Error('setPlace first');
    const canvas = this.context.canvas as HTMLCanvasElement;
    const targets = this.ensureTargets(canvas.width, canvas.height);
    this.sceneGroups ??= (() => {
      const dummyPanorama = device.createTexture({ label: 'dummy panorama', size: [1, 1], format: 'r32float', usage: GPUTextureUsage.TEXTURE_BINDING });
      return { normal: this.sceneGroup(this.panorama), forPanorama: this.sceneGroup(dummyPanorama), dummyPanorama };
    })();

    // ---- view
    const { forward, right, up } = viewBasis(view);
    const k = projectionK(view.fov);
    const rhoEdge = projectionEdge(view.fov);
    const aspect = targets.width / targets.height;
    const pixelAngle = centrePixelAngle(view.fov, targets.height);
    const writeView = (w: StructWriter) =>
      w.vec3(right).float(rhoEdge).vec3(up).float(k).vec3(forward).float(aspect).vec2(targets.width, targets.height).float(pixelAngle);
    const source = (w: StructWriter, s: Source) => w.vec3(s.direction).float(s.angularRadius).s16(s.irradiance);
    const effectiveRadiusM = (this.placeState.earthRadiusKm * 1000) / (1 - TERRESTRIAL_K);
    const cascades = [NEAR_HALF_M, FAR_HALF_M, options.terrain ? TERRAIN_SIZE : 0, effectiveRadiusM];
    const horizonSin = options.refraction ? this.placeState.horizonSin : -Math.sqrt(Math.max(0, 1 - (this.placeState.earthRadiusKm / (this.placeState.earthRadiusKm + this.placeState.siteAltitudeKm + place.eyeHeight / 1000)) ** 2));
    // The panorama is computed in this frame's command buffer, ahead of the scene pass, when it is missing.
    const computePanorama = options.terrain && !this.placeState.panoramaReady;
    const flags = (options.terrain ? FLAG_TERRAIN | FLAG_PANORAMA : 0) | (options.milkyWay ? FLAG_MILKY_WAY : 0)
      | (options.refraction ? FLAG_REFRACTION : 0) | (options.geometry ? FLAG_GEOMETRY : 0);

    const f = this.writers.frame.reset();
    writeView(f).float(time);
    source(f, inputs.sun);
    source(f, inputs.moon);
    f.s16(inputs.sunLimbMean).s16(inputs.moonPhotometry.kSun).s16(inputs.moonPhotometry.kEarth).s16(inputs.earthshine);
    f.s16(inputs.zodiacal).s16(inputs.dispersion);
    f.mat3(inputs.enuToGalactic).mat3(inputs.enuToEcliptic).mat3(inputs.enuToMoon);
    f.float(inputs.sunEclipticLongitude).float(place.eyeHeight).float(this.placeState.siteAltitudeKm).uint(flags);
    f.vec4(cascades).vec4([horizonSin, 0, options.milkyWayScale, 0]).vec4([...inputs.moonToSun, 0]);
    device.queue.writeBuffer(this.frameUniform, 0, f.end());

    const encoder = device.createCommandEncoder({ label: 'frame' });
    const compute = (label: string, pipeline: GPUComputePipeline, groups: GPUBindGroup[], x: number, y = 1, z = 1) => {
      const pass = encoder.beginComputePass({ label, timestampWrites: this.timer?.pass(label) });
      pass.setPipeline(pipeline);
      groups.forEach((g, i) => pass.setBindGroup(i, g));
      pass.dispatchWorkgroups(x, y, z);
      pass.end();
    };

    // ---- per place: the terrain panorama (needs the frame's cascades and eye height)
    if (computePanorama) {
      compute('terrain panorama', this.p.panorama, [
        this.atmoGroup, this.sceneGroups.forPanorama,
        bindGroup(device, 'panorama out', this.p.panoramaLayout, [this.panorama.createView()]),
      ], PANORAMA_SIZE[0] / 64);
      this.placeState.panoramaReady = true;
    }

    const sunApparent = this.apparent(inputs.sun.direction, options.refraction);
    const moonApparent = this.apparent(inputs.moon.direction, options.refraction);

    // ---- the sky in direction space, when a source moves: small moves rebuild it band by band into skyBuild over
    // SKY_BANDS frames and swap it in; a jump (or a new place or weather) rebuilds it at once.
    const ss = this.skyState;
    const moonY = inputs.moon.irradiance[6]!;
    const drift = (r?: SkySnapshot) => (!r ? Infinity : Math.max(
      angle(r.sun, inputs.sun.direction) / 1.5e-4, angle(r.moon, inputs.moon.direction) / 1e-3, Math.abs(moonY / r.moonY - 1) / 0.01));
    const snapshot = (): SkySnapshot => {
      const w = this.writers.sources.reset();
      const [ks, km] = this.debugSources;
      // By day the moonlit sky is below a thousandth of the sunlit one: the sky map leaves it out.
      const moonScale = sunApparent[2] > 0 ? 0 : km;
      source(w, { ...inputs.sun, irradiance: inputs.sun.irradiance.map((v) => v * ks) });
      source(w, { ...inputs.moon, irradiance: inputs.moon.irradiance.map((v) => v * moonScale) });
      return { sun: inputs.sun.direction, moon: inputs.moon.direction, moonY, sources: w.end().slice(0) };
    };
    const skyGroup = () => bindGroup(device, 'sky out', this.p.skyLayout, [
      this.sourcesUniform, this.skyBuild.createView(), this.spectralSky.createView({ dimension: '2d-array' }),
      this.aerialInscatter.createView(), this.aerialDepth.createView(),
    ]);
    const buildRows = (first: number, end: number) => {
      device.queue.writeBuffer(this.sourcesUniform, 160, new Uint32Array([first, end, 0, 0]));
      compute('sky map', this.p.skyMap, [this.atmoGroup, skyGroup()], SKY_SIZE[0] / 8, Math.ceil((end - first) / 8));
    };
    const swapIn = (snap: SkySnapshot) => {
      encoder.copyTextureToTexture({ texture: this.skyBuild }, { texture: this.skyMap }, [...SKY_SIZE]);
      const group = skyGroup();
      compute('spectral sky', this.p.spectralSky, [this.atmoGroup, group], SPECTRAL_SIZE[0] / 8, SPECTRAL_SIZE[1] / 8);
      compute('aerial perspective', this.p.aerial, [this.atmoGroup, group], AERIAL_SIZE[0] / 8, AERIAL_SIZE[1] / 8);
      compute('sky harmonics', this.p.sh, [bindGroup(device, 'sh', this.p.shLayout, [this.spectralSky.createView({ dimension: '2d-array' }), this.skySH])], 16);
      this.skyState = { built: snap, next: undefined, band: 0, dirty: false, version: ss.version + 1 };
    };
    const bandRows = SKY_SIZE[1] / SKY_BANDS;
    if (ss.dirty || drift(ss.built) > 60) {
      const snap = snapshot();
      device.queue.writeBuffer(this.sourcesUniform, 0, snap.sources);
      buildRows(0, SKY_SIZE[1]);
      swapIn(snap);
    } else if (ss.next) {
      buildRows(ss.band * bandRows, (ss.band + 1) * bandRows);
      if (++ss.band === SKY_BANDS) swapIn(ss.next);
    } else if (drift(ss.built) > 1) {
      ss.next = snapshot();
      device.queue.writeBuffer(this.sourcesUniform, 0, ss.next.sources);
      buildRows(0, bandRows);
      ss.band = 1;
    }

    // ---- what the cached scene shows: render it again only when that changed (by a quarter pixel for motion)
    const galactic = inputs.enuToGalactic.map((row) => [...row] as Vec3);
    const key = [targets.width, targets.height, view.azimuth, view.elevation, view.fov, flags, options.milkyWayScale,
      this.skyState.version, this.placeVersion].join(',');
    const tolerance = 0.25 * pixelAngle;
    const previous = this.sceneState;
    const refresh = computePanorama || !previous || previous.key !== key
      || angle(previous.sun, inputs.sun.direction) > tolerance || angle(previous.moon, inputs.moon.direction) > tolerance
      || galactic.some((row, i) => angle(previous.galactic[i]!, row) > tolerance);

    // ---- adaptation
    const a = this.writers.adapt.reset();
    a.vec3(sunApparent).float(Math.min(dt, 1)).vec3(moonApparent).float(options.compensation).vec4(cascades);
    // Narrow fields are eyepiece views: the eye adapts to what fills it (full weight at 3°, none from 15°).
    const t = Math.min(1, Math.max(0, (15 * DEG - view.fov) / (12 * DEG)));
    a.float(place.eyeHeight).float(this.resetAdaptation ? 1 : 0).float(t * t * (3 - 2 * t)).float(refresh ? 1 : 0);
    device.queue.writeBuffer(this.adaptUniform, 0, a.end());
    this.resetAdaptation = false;
    compute('adapt', this.p.adapt, [this.atmoGroup, bindGroup(device, 'adapt', this.p.adaptLayout, [
      this.adaptUniform, this.skyMap.createView(), this.adaptation, this.heights.createView({ dimension: '2d-array' }), this.sourcesUniform,
      targets.hdr.createView(), targets.points.createView(),
    ])], 1);

    // ---- the scene
    if (refresh) {
      const pass = encoder.beginRenderPass({
        label: 'scene',
        timestampWrites: this.timer?.pass('scene'),
        colorAttachments: [
          { view: targets.hdr.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] },
          { view: targets.mask.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] },
        ],
      });
      pass.setPipeline(this.p.scene);
      pass.setBindGroup(0, this.atmoGroup);
      pass.setBindGroup(1, this.sceneGroups.normal);
      pass.draw(3);
      pass.end();
      this.sceneState = { key, sun: inputs.sun.direction, moon: inputs.moon.direction, galactic };
    }

    // ---- stars and planets: cull on the GPU, draw indirect
    const planets = inputs.planets.slice(0, MAX_BODIES);
    const bw = this.writers.bodies.reset();
    for (let i = 0; i < MAX_BODIES; i++) {
      const b = planets[i];
      if (b) bw.vec3(b.direction).float(b.angularRadius).s16(b.irradiance).vec3(b.toSun).float(b.phase);
      else bw.vec3([0, 0, -1]).float(0).s16(new Array(16).fill(0)).vec3([0, 0, 1]).float(0);
    }
    device.queue.writeBuffer(this.bodies, 0, bw.end());
    const pw = this.writers.points.reset();
    writeView(pw).float(time);
    pw.mat3(sky.gcrsToEnu).vec3(sky.observerAu).float(sky.yearsSinceJ2000).vec3(sky.beta).uint(this.stars.count);
    pw.uint(planets.length).uint(options.eye ? 0 : 1).float(options.seeing).float(options.darkSkyLimit);
    pw.float(0).float(horizonSin).float(options.refraction ? 1 : 0).float(0);
    device.queue.writeBuffer(this.pointUniform, 0, pw.end());
    device.queue.writeBuffer(this.drawArgs, 0, new Uint32Array([6, 0, 0, 0]));
    compute('cull stars', this.p.cull, [this.atmoGroup, targets.cull], Math.ceil((this.stars.count + planets.length) / 64));
    {
      const pass = encoder.beginRenderPass({
        label: 'points',
        timestampWrites: this.timer?.pass('points'),
        colorAttachments: [{ view: targets.points.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }],
      });
      pass.setPipeline(this.p.points);
      pass.setBindGroup(0, this.atmoGroup);
      pass.setBindGroup(1, targets.pointsDraw);
      pass.drawIndirect(this.drawArgs, 0);
      pass.end();
    }

    // ---- display
    const dw = this.writers.display.reset();
    writeView(dw).float(options.glare ? 1 : 0);
    dw.vec3(sunApparent).float(this.frameIndex++ % 4096).vec3(moonApparent).float(options.mesopic ? 1 : 0);
    dw.vec4([options.chromatic ? 1 : 0, 0, 0, 0]);
    device.queue.writeBuffer(this.displayUniform, 0, dw.end());
    {
      const pass = encoder.beginRenderPass({
        label: 'display',
        timestampWrites: this.timer?.pass('display'),
        colorAttachments: [{ view: this.context.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }],
      });
      pass.setPipeline(this.p.display);
      pass.setBindGroup(0, targets.display);
      pass.draw(3);
      pass.end();
    }
    const collect = this.timer?.finish(encoder);
    device.queue.submit([encoder.finish()]);
    collect?.();
  }

  /** Whether the landscape hides a direction (apparent, ENU), from a CPU copy of the panorama; false until it arrives. */
  terrainHides(dir: Vec3): boolean {
    if (!this.panoramaCpu) {
      if (this.placeState.panoramaReady && !this.panoramaFetch) {
        const key = this.placeState.terrainKey;
        this.panoramaFetch = this.readPanorama().then((data) => {
          if (key === this.placeState.terrainKey) this.panoramaCpu = data;
          this.panoramaFetch = undefined;
        });
      }
      return false;
    }
    const [w, h] = PANORAMA_SIZE;
    let az = Math.atan2(dir[0], dir[1]);
    if (az < 0) az += 2 * Math.PI;
    const e = Math.asin(Math.max(-1, Math.min(1, dir[2])));
    const s = Math.sign(e) * Math.sqrt(Math.abs(e) / (Math.PI / 2));
    const x = Math.min(w - 1, Math.floor((az / (2 * Math.PI)) * w)), y = Math.min(h - 1, Math.max(0, Math.floor(0.5 * (1 - s) * h)));
    return this.panoramaCpu[y * w + x]! >= 0;
  }
  private panoramaCpu?: Float32Array;
  private panoramaFetch?: Promise<void>;
  private async readPanorama(): Promise<Float32Array> {
    const [w, h] = PANORAMA_SIZE;
    const staging = this.device.createBuffer({ size: w * h * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const encoder = this.device.createCommandEncoder();
    encoder.copyTextureToBuffer({ texture: this.panorama }, { buffer: staging, bytesPerRow: w * 4 }, [w, h]);
    this.device.queue.submit([encoder.finish()]);
    await staging.mapAsync(GPUMapMode.READ);
    const data = new Float32Array(staging.getMappedRange().slice(0));
    staging.destroy();
    return data;
  }

  /** Debug: a rectangle of the scene target as RGBA floats, rows top to bottom (the last frame's scene). */
  async readScene(x: number, y: number, w: number, h: number): Promise<{ width: number; height: number; data: Float32Array }> {
    const t = this.targets;
    if (!t) throw new Error('no frame yet');
    x = Math.max(0, Math.min(t.width - 1, Math.floor(x)));
    y = Math.max(0, Math.min(t.height - 1, Math.floor(y)));
    w = Math.max(1, Math.min(t.width - x, Math.floor(w)));
    h = Math.max(1, Math.min(t.height - y, Math.floor(h)));
    const bytesPerRow = Math.ceil((w * 8) / 256) * 256;
    const staging = this.device.createBuffer({ size: bytesPerRow * h, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const encoder = this.device.createCommandEncoder();
    encoder.copyTextureToBuffer({ texture: t.hdr, origin: [x, y] }, { buffer: staging, bytesPerRow }, [w, h]);
    this.device.queue.submit([encoder.finish()]);
    await staging.mapAsync(GPUMapMode.READ);
    const halves = new Uint16Array(staging.getMappedRange().slice(0));
    staging.destroy();
    const data = new Float32Array(w * h * 4);
    for (let row = 0; row < h; row++) {
      for (let i = 0; i < w * 4; i++) data[row * w * 4 + i] = halfToFloat(halves[(row * bytesPerRow) / 2 + i]!);
    }
    return { width: w, height: h, data };
  }

  /** Debug: one column of a direction-space texture (XYZV per row): 'sky' map or terrain 'panorama'. */
  async readColumn(which: 'sky' | 'panorama', u: number): Promise<Float32Array> {
    const texture = which === 'sky' ? this.skyMap : this.panorama;
    const texel = which === 'sky' ? 16 : 4;
    const x = Math.min(texture.width - 16, Math.floor(u * texture.width));
    const staging = this.device.createBuffer({ size: 256 * texture.height, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const encoder = this.device.createCommandEncoder();
    encoder.copyTextureToBuffer({ texture, origin: [x, 0] }, { buffer: staging, bytesPerRow: 256 }, [256 / texel, texture.height]);
    this.device.queue.submit([encoder.finish()]);
    await staging.mapAsync(GPUMapMode.READ);
    const all = new Float32Array(staging.getMappedRange().slice(0));
    staging.destroy();
    const per = texel / 4;
    const out = new Float32Array(texture.height * per);
    for (let y = 0; y < texture.height; y++) for (let c = 0; c < per; c++) out[y * per + c] = all[y * 64 + c]!;
    return out;
  }

  /** Debug: a layer of a lookup ('transmittance' or 'multiple', rgba16float) as floats, row-major. */
  async readLookup(which: 'transmittance' | 'multiple', layer: number): Promise<{ width: number; height: number; data: number[] }> {
    const texture = which === 'transmittance' ? this.transmittanceTex : this.multipleTex;
    const bytesPerRow = Math.ceil((texture.width * 8) / 256) * 256;
    const staging = this.device.createBuffer({ size: bytesPerRow * texture.height, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const encoder = this.device.createCommandEncoder();
    encoder.copyTextureToBuffer({ texture, origin: [0, 0, layer] }, { buffer: staging, bytesPerRow }, [texture.width, texture.height]);
    this.device.queue.submit([encoder.finish()]);
    await staging.mapAsync(GPUMapMode.READ);
    const half = new Uint16Array(staging.getMappedRange().slice(0));
    staging.destroy();
    const f = (h: number) => {
      const e = (h >> 10) & 31, m = h & 1023, sign = h & 0x8000 ? -1 : 1;
      return e === 0 ? sign * m * 2 ** -24 : e === 31 ? (m ? NaN : sign * Infinity) : sign * (1 + m / 1024) * 2 ** (e - 15);
    };
    const data: number[] = [];
    for (let y = 0; y < texture.height; y++) for (let x = 0; x < texture.width * 4; x++) data.push(f(half[(y * bytesPerRow) / 2 + x]!));
    return { width: texture.width, height: texture.height, data };
  }

  /** Reads the adaptation state (for the HUD): exposure, adapted photopic and scotopic luminance, MES2 m. */
  async readAdaptation(): Promise<Float32Array> {
    const staging = this.device.createBuffer({ size: 64, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const encoder = this.device.createCommandEncoder();
    encoder.copyBufferToBuffer(this.adaptation, 0, staging, 0, 64);
    this.device.queue.submit([encoder.finish()]);
    await staging.mapAsync(GPUMapMode.READ);
    const out = new Float32Array(staging.getMappedRange().slice(0));
    staging.destroy();
    return out;
  }
}

async function createPipelines(device: GPUDevice, canvasFormat: GPUTextureFormat) {
  const atmo = [commonSource, atmosphereSource];
  const settled = await Promise.allSettled([
    shaderModule(device, 'lut', ...atmo, lutSource),
    shaderModule(device, 'skymap', ...atmo, skymapSource),
    shaderModule(device, 'sh', commonSource, shSource),
    shaderModule(device, 'terrain', terrainSource),
    shaderModule(device, 'scene', ...atmo, sceneSource),
    shaderModule(device, 'points', ...atmo, pointsSource),
    shaderModule(device, 'adapt', ...atmo, adaptSource),
    shaderModule(device, 'display', commonSource, displaySource),
  ]);
  // Report every module's errors at once.
  const failed = settled.flatMap((r) => (r.status === 'rejected' ? [(r.reason as Error).message] : []));
  if (failed.length) throw new Error(failed.join('\n'));
  const [lutModule, skyModule, shModule, terrainModule, sceneModule, pointsModule, adaptModule, displayModule] =
    settled.map((r) => (r as PromiseFulfilledResult<GPUShaderModule>).value) as [GPUShaderModule, GPUShaderModule, GPUShaderModule,
      GPUShaderModule, GPUShaderModule, GPUShaderModule, GPUShaderModule, GPUShaderModule];
  const L = (label: string, entries: Parameters<typeof bindGroupLayout>[2]) => bindGroupLayout(device, label, entries);
  const atmoLayout = L('atmosphere', [
    ['uniform', 'cf'], ['texture-unfilterable', 'cf'], ['texture-array', 'cf'], ['texture-array', 'cf'], ['sampler', 'cf'],
  ]);
  const lutLayout = L('lut out', [['write-array:rgba16float', 'c']]);
  const skyLayout = L('sky out', [
    ['uniform', 'c'], ['write:rgba32float', 'c'], ['write-array:rgba32float', 'c'], ['write-3d:rgba32float', 'c'], ['write-3d:rgba16float', 'c'],
  ]);
  const shLayout = L('sh', [['texture-array-unfilterable', 'c'], ['storage-rw', 'c']]);
  const adaptLayout = L('adapt', [
    ['uniform', 'c'], ['texture-unfilterable', 'c'], ['storage-rw', 'c'], ['texture-array-unfilterable', 'c'], ['uniform', 'c'], ['texture', 'c'],
    ['texture', 'c'],
  ]);
  const sceneLayout = L('scene', [
    ['uniform', 'cf'], ['texture-unfilterable', 'cf'], ['storage', 'cf'], ['texture-array-unfilterable', 'cf'], ['texture-array', 'cf'],
    ['texture', 'cf'], ['texture', 'cf'], ['texture-unfilterable', 'cf'], ['storage', 'cf'], ['sampler', 'cf'],
    ['texture-3d-unfilterable', 'cf'], ['texture-3d', 'cf'], ['texture-unfilterable', 'cf'],
  ]);
  const panoramaLayout = L('panorama out', [['write:r32float', 'c']]);
  const cullLayout = L('cull', [
    ['uniform', 'c'], ['storage', 'c'], ['storage', 'c'], ['storage-rw', 'c'], ['storage-rw', 'c'],
    ['texture-unfilterable', 'c'], ['texture-unfilterable', 'c'], ['storage', 'c'], ['texture', 'c'],
  ]);
  const drawLayout = L('points draw', [['uniform', 'fv', 0], ['texture', 'f', 8], ['storage', 'fv', 9]]);
  const displayLayout = L('display', [['uniform', 'f'], ['texture', 'f'], ['storage', 'f'], ['texture', 'f']]);

  const layout = (...groups: GPUBindGroupLayout[]) => device.createPipelineLayout({ bindGroupLayouts: groups });
  const cp = (label: string, module: GPUShaderModule, entryPoint: string, l: GPUPipelineLayout | 'auto') =>
    device.createComputePipelineAsync({ label, layout: l, compute: { module, entryPoint } });

  const [transmittance, multiple, skyMap, spectralSky, aerial, sh, heights, normals, panorama, adapt, cull] = await Promise.all([
    cp('transmittance', lutModule, 'transmittance', layout(atmoLayout, lutLayout)),
    cp('multiple scattering', lutModule, 'multipleScatteringLut', layout(atmoLayout, lutLayout)),
    cp('sky map', skyModule, 'skyMap', layout(atmoLayout, skyLayout)),
    cp('spectral sky', skyModule, 'spectralSky', layout(atmoLayout, skyLayout)),
    cp('aerial', skyModule, 'aerial', layout(atmoLayout, skyLayout)),
    cp('sh', shModule, 'project', layout(shLayout)),
    cp('terrain heights', terrainModule, 'generateHeights', 'auto'),
    cp('terrain normals', terrainModule, 'generateNormals', 'auto'),
    cp('terrain panorama', sceneModule, 'terrainPanorama', layout(atmoLayout, sceneLayout, panoramaLayout)),
    cp('adapt', adaptModule, 'adapt', layout(atmoLayout, adaptLayout)),
    cp('cull', pointsModule, 'cullStars', layout(atmoLayout, cullLayout)),
  ]);
  const additive: GPUBlendState = { color: { srcFactor: 'one', dstFactor: 'one' }, alpha: { srcFactor: 'one', dstFactor: 'one' } };
  const [scene, points, display] = await Promise.all([
    device.createRenderPipelineAsync({
      label: 'scene', layout: layout(atmoLayout, sceneLayout),
      vertex: { module: sceneModule, entryPoint: 'fullscreen' },
      fragment: { module: sceneModule, entryPoint: 'sceneFragment', targets: [{ format: HDR_FORMAT }, { format: 'r8unorm' }] },
    }),
    device.createRenderPipelineAsync({
      label: 'points', layout: layout(atmoLayout, drawLayout),
      vertex: { module: pointsModule, entryPoint: 'pointVertex' },
      fragment: { module: pointsModule, entryPoint: 'pointFragment', targets: [{ format: HDR_FORMAT, blend: additive }] },
    }),
    device.createRenderPipelineAsync({
      label: 'display', layout: layout(displayLayout),
      vertex: { module: displayModule, entryPoint: 'fullscreen' },
      fragment: { module: displayModule, entryPoint: 'present', targets: [{ format: canvasFormat }] },
    }),
  ]);
  return {
    atmoLayout, lutLayout, skyLayout, shLayout, adaptLayout, sceneLayout, panoramaLayout, cullLayout, drawLayout, displayLayout,
    transmittance, multiple, skyMap, spectralSky, aerial, sh, heights, normals, panorama, adapt, cull, scene, points, display,
  };
}

function halfToFloat(h: number) {
  const sign = h & 0x8000 ? -1 : 1, exponent = (h >> 10) & 0x1f, mantissa = h & 0x3ff;
  if (exponent === 0) return sign * mantissa * 2 ** -24;
  if (exponent === 31) return mantissa ? NaN : sign * Infinity;
  return sign * (1 + mantissa / 1024) * 2 ** (exponent - 15);
}
