// Cached HDR scene and lunar mask. Remember the light actually drawn so subpixel motion accumulates.
import type { EmissionField, SkyScene } from '../astro/scene.ts';
import { angle, copyInto, identity, mulTransposeInto, type Vec3 } from '../astro/vec.ts';
import type { AlbedoMap } from '../physics/moon.ts';
import { CIE_Y } from '../physics/spectralData.ts';
import { readAsset } from '../network.ts';
import type { MipLevel } from './milkyWayMap.ts';
import { decode } from './decode.ts';
import { mipTexture, writeTextureInParts, bindGroup, StructWriter, uniformBuffer } from './gpu.ts';
import type { Landscape } from './landscape.ts';
import type { Atmosphere } from './atmosphere.ts';
import { dispatch, type Pipelines } from './pipelines.ts';
import { capInView, writeSource } from './sky.ts';
import { DIRTY, milkyWayVisible, writeView, type Options, type FrameState } from './state.ts';
import type { GpuTimer } from './timer.ts';

const FLAG_TERRAIN = 1,
  FLAG_MILKY_WAY = 2,
  FLAG_REFRACTION = 4,
  FLAG_GEOMETRY = 16;

/** The table of light from beyond the air: elevations × (zodiacal light, black bodies, fields), as in scene.wgsl. */
const TRANSFER_WIDTH = 4096, TEMPERATURES = 48;

// Field and Screen in scene.wgsl each have two 16-byte rows of geometry and one S16 spectrum.
// A field also has the luminance of its spectrum outside the air, the unit of its row in the transfer table.
// Grids and radial profiles share a flat array of scalar samples. Counts in Frame allow empty lists.
function uploadFields(device: GPUDevice, { fields, screens }: SkyScene) {
  const stride = 96;
  const grids = new StructWriter(stride * fields.length), masks = new StructWriter(stride * screens.length);
  const samples = new Float32Array(fields.reduce((n, f) => n + f.samples.length, 0) +
    screens.reduce((n, s) => n + s.profile.length, 0));
  let offset = 0;
  for (const f of fields) {
    if (!Number.isInteger(f.side) || f.side < 1 || f.samples.length !== f.side ** 2 || !(f.step > 0))
      throw new RangeError('Invalid emission grid');
    grids.vec2(Math.cos(f.longitude), Math.sin(f.longitude)).float(f.z).float(f.step)
      .uint(f.side).uint(offset).float(683 * f.spectrum.reduce((sum, v, b) => sum + v * CIE_Y[b]!, 0)).s16(f.spectrum);
    samples.set(f.samples, offset);
    offset += f.samples.length;
  }
  for (const s of screens) {
    if (s.profile.length < 2 || !(s.radius > 0)) throw new RangeError('Invalid extinction profile');
    masks.vec3(s.centre).float(s.radius).uint(s.profile.length).uint(offset).s16(s.spectrum);
    samples.set(s.profile, offset);
    offset += s.profile.length;
  }
  function upload(label: string, data: ArrayBuffer, minimum: number) {
    const buffer = device.createBuffer({ label, size: Math.max(minimum, data.byteLength),
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    if (data.byteLength) device.queue.writeBuffer(buffer, 0, data);
    return buffer;
  }
  return {
    fieldCount: fields.length, screenCount: screens.length,
    fields: upload('fields', grids.end(), stride), screens: upload('screens', masks.end(), stride),
    samples: upload('samples', samples.buffer, 4),
  };
}

/** A cone around everything a source covers: its axis in Galactic coordinates and its angular radius. */
interface Cone { readonly axis: Vec3; readonly radius: number }
function fieldCone({ longitude, z, step, side }: EmissionField): Cone {
  const c = Math.sqrt(1 - z * z);
  // Half the diagonal of the grid with the border of its reconstruction; longitude and sin(latitude) stretch by 1 / c.
  return { axis: [c * Math.cos(longitude), c * Math.sin(longitude), z], radius: ((side + 1) * step * Math.SQRT1_2) / c };
}

export class Scene {
  readonly diffuse: ReturnType<typeof uploadFields>;
  private readonly mipSampler: GPUSampler;
  private readonly landscapeSampler: GPUSampler;
  private readonly writer = new StructWriter(832);
  private readonly transfer: GPUTexture;
  private readonly transferGroup: GPUBindGroup;
  private readonly fieldCones: readonly Cone[];
  private readonly screenCones: readonly Cone[];
  private readonly axis: Vec3 = [0, 0, 1];
  /** What the next drawing of the scene must hold: the Moon's disc; any disc, field or screen (scene.wgsl DETAIL). */
  private moonInView = false;
  detail = false;
  /** Checks: every source taken to be in view, or none. */
  declare probe?: 'all' | 'none';
  /** The place the table was made for. */
  private transferPlace = 0;
  private milkyWay: GPUTexture;
  private moonAlbedo: GPUTexture;
  readonly uniform: GPUBuffer;
  /** What the cached scene shows; it is rendered again when any of it changes. */
  private readonly shown = {
    valid: false,
    lunar: false,
    cssHeight: 0,
    flags: 0,
    milkyWayScale: 0,
    skyVersion: 0,
    /** The lighting version the scene was drawn with, and copies of what it was drawn for. */
    lightingVersion: -1,
    sun: [0, 0, 1] as Vec3,
    moon: [0, 0, 1] as Vec3,
    galactic: identity(),
  };

  constructor(private readonly device: GPUDevice, private readonly p: Pipelines, sources: SkyScene) {
    this.uniform = uniformBuffer(device, 'frame', this.writer.bytes);
    this.diffuse = uploadFields(device, sources);
    this.fieldCones = sources.fields.map(fieldCone);
    this.screenCones = sources.screens.map(({ centre, radius }) => ({ axis: centre, radius }));
    const rows = 1 + TEMPERATURES + this.diffuse.fieldCount;
    this.transfer = device.createTexture({
      label: 'sky transfer', size: [TRANSFER_WIDTH, 2 ** Math.ceil(Math.log2(rows))], format: 'rgba16float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
    });
    this.transferGroup = bindGroup(device, 'sky transfer', p.transferLayout,
      [[0, this.uniform], [11, this.diffuse.fields], [15, this.transfer.createView()]]);
    this.milkyWay = device.createTexture({ label: 'empty Milky Way', size: [1, 1], format: 'rg16float', usage: GPUTextureUsage.TEXTURE_BINDING });
    this.moonAlbedo = device.createTexture({
      label: 'uniform lunar albedo', size: [1, 1], format: 'rgba8unorm-srgb',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    device.queue.writeTexture({ texture: this.moonAlbedo }, new Uint8Array([255, 255, 255, 255]), {}, [1, 1]);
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
  }

  replaceMilkyWay(texture: GPUTexture) {
    const old = this.milkyWay;
    this.milkyWay = texture;
    return old;
  }

  replaceMoonAlbedo(texture: GPUTexture) {
    const old = this.moonAlbedo;
    this.moonAlbedo = texture;
    return old;
  }

  bind(sky: GPUTextureView, atmosphere: Atmosphere, adaptation: GPUBuffer, landscape: Landscape) {
    return bindGroup(this.device, 'scene', this.p.sceneLayout, [
      this.uniform, sky, this.milkyWay.createView(), this.moonAlbedo.createView(), atmosphere.refractionTexture.createView(),
      adaptation, this.mipSampler, atmosphere.zodiacal.createView(), landscape.texture.createView(), this.landscapeSampler, landscape.horizon,
      this.diffuse.fields, this.diffuse.screens, this.diffuse.samples, this.transfer.createView(),
      [16, atmosphere.refractionMapTexture.createView()],
    ]);
  }

  changes(frame: FrameState, options: Options, cssHeight: number, viewChanged: boolean, skyVersion: number) {
    const { view: v, lighting: inputs } = frame;
    let dirty = 0;
    const flags = frame.flags =
      (options.terrain ? FLAG_TERRAIN : 0) |
      (milkyWayVisible(frame, options) ? FLAG_MILKY_WAY : 0) |
      (options.refraction ? FLAG_REFRACTION : 0) |
      (import.meta.env.DEV && options.geometry ? FLAG_GEOMETRY : 0);
    if (import.meta.env.DEV) frame.flags |= options.emissionProbe === 'B' ? 32 : options.emissionProbe === 'D' ? 64 : 0;
    const s = this.shown, galactic = inputs.enuToGalactic, tolerance = 0.25 * v.pixelAngle;
    const lightingMoved = s.lightingVersion !== inputs.version;
    // The light on the scene: a new sky map, refraction or terrain switched.
    if (s.skyVersion !== skyVersion ||
      ((s.flags ^ flags) & (FLAG_REFRACTION | FLAG_TERRAIN)) !== 0) dirty |= DIRTY.LIGHTING;
    // The cached scene: a new view, target or setting, or sources moved by a quarter pixel.
    if (!s.valid || viewChanged || s.cssHeight !== cssHeight ||
      s.flags !== frame.flags || s.milkyWayScale !== options.milkyWayScale ||
      (lightingMoved && (
        angle(s.sun, inputs.sun.direction) > tolerance ||
        angle(s.moon, inputs.moon.direction) > tolerance ||
        angle(s.galactic[0], galactic[0]) > tolerance ||
        angle(s.galactic[1], galactic[1]) > tolerance ||
        angle(s.galactic[2], galactic[2]) > tolerance
      ))) dirty |= DIRTY.SCENE;
    return dirty;
  }

  // Adaptation reads the direct sources between scene updates, too.
  write(frame: FrameState, options: Options, atmosphere: Atmosphere, L: Landscape, time: number) {
    const { lighting: inputs, view, flags, horizonSin, moonApparent, moonRadius } = frame;
    const lit = options.terrain ? 1 : 0;
    // Whether a cone above the horizon may reach a pixel. The margin holds refraction, a pixel's width and aberration.
    const margin = 1.1 * ((options.refraction ? atmosphere.state.maxBending : 0) + view.pixelAngle) + 0.001;
    const lowest = Math.max(atmosphere.state.groundSin, horizonSin - 0.02);
    const inView = (direction: Vec3, radius: number) => {
      if (import.meta.env.DEV && this.probe) return this.probe === 'all';
      const reach = margin + 1.1 * radius;
      return direction[2] + reach >= lowest && capInView(view, direction, reach);
    };
    const galactic = ({ axis, radius }: Cone) => inView(mulTransposeInto(this.axis, inputs.enuToGalactic, axis), radius);
    const fieldCount = this.fieldCones.some(galactic) ? this.diffuse.fieldCount : 0;
    const screenCount = flags & FLAG_MILKY_WAY && this.screenCones.some(galactic) ? this.diffuse.screenCount : 0;
    this.moonInView = inView(inputs.moon.direction, moonRadius);
    this.detail = this.moonInView || inView(inputs.sun.direction, inputs.sun.angularRadius) || fieldCount + screenCount > 0 || (import.meta.env.DEV && (flags & FLAG_GEOMETRY) !== 0);
    const f = writeView(this.writer.reset(), view).float(time);
    writeSource(f, inputs.sun);
    writeSource(f, inputs.moon);
    f.s16(inputs.sunLimbMean).s16(inputs.moonPhotometry!.kSun).s16(inputs.moonPhotometry!.kEarth).s16(inputs.earthshine);
    f.s16(inputs.zodiacal).s16(inputs.dispersion);
    f.mat3(inputs.enuToGalactic).mat3(inputs.enuToEcliptic).mat3(inputs.enuToMoon);
    f.float(inputs.sunEclipticLongitude).uint(flags).uint(fieldCount).uint(screenCount);
    f.vec4(L.top, L.north, L.bins, lit)
      .vec4(horizonSin, moonApparent[2], options.milkyWayScale, lowest)
      .vec3(inputs.moonToSun)
      .float(moonRadius)
      .vec3(inputs.galacticBeta);
    this.device.queue.writeBuffer(this.uniform, 0, f.end());
  }

  get lunar() { return this.shown.lunar; }

  draw(encoder: GPUCommandEncoder, descriptor: GPURenderPassDescriptor, group: GPUBindGroup, atmosphere: Atmosphere,
    frame: FrameState, options: Options, skyVersion: number, cssHeight: number, timer?: GpuTimer) {
    const { lighting: inputs, flags } = frame;
    const s = this.shown, galactic = inputs.enuToGalactic;
    if (this.transferPlace !== atmosphere.version) {
      this.transferPlace = atmosphere.version;
      dispatch(encoder, this.p.skyTransfer, TRANSFER_WIDTH / 8, this.transfer.height / 8, atmosphere.group, this.transferGroup,
        timer?.pass(this.p.skyTransfer.label));
    }
    if (import.meta.env.DEV) descriptor.timestampWrites = timer?.pass('scene');
    const pass = encoder.beginRenderPass(descriptor);
    pass.setPipeline(this.detail ? this.p.sceneDetail : this.p.scene);
    pass.setBindGroup(0, atmosphere.group);
    pass.setBindGroup(1, group);
    pass.draw(3);
    pass.end();
    s.valid = true;
    // Only the disc is in the mask. Offscreen glare remains in the display pass.
    s.lunar = this.moonInView;
    s.cssHeight = cssHeight;
    s.flags = flags;
    s.milkyWayScale = options.milkyWayScale;
    s.skyVersion = skyVersion;
    s.lightingVersion = inputs.version;
    copyInto(s.sun, inputs.sun.direction);
    copyInto(s.moon, inputs.moon.direction);
    for (let r = 0; r < 3; r++) copyInto(s.galactic[r]!, galactic[r]!);
  }
}

/**
 * The Milky Way map (tools/build-milkyway.mts) decoded to linear quantities: r = surface brightness in S10(V),
 * g = S10 × colour temperature / 10⁴ K (milkyWayMap.ts). Decoded and filtered in a worker.
 */
export async function loadMilkyWay(device: GPUDevice, signal: AbortSignal): Promise<GPUTexture> {
  const image = await readAsset('data/milkyway.avif', (response) => response.blob(), 22, signal);
  const levels = await decode<MipLevel[]>({ kind: 'milky way', image }, signal);
  signal.throwIfAborted();
  const texture = device.createTexture({
    label: 'milky way', size: [levels[0]!.width, levels[0]!.height], format: 'rg16float', mipLevelCount: levels.length,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  try {
    for (const [mipLevel, { width, height, data }] of levels.entries())
      await writeTextureInParts(device, texture, mipLevel, data, width * 4, width, height, signal);
    signal.throwIfAborted();
    return texture;
  } catch (error) {
    texture.destroy();
    throw error;
  }
}

/**
 * The LRO albedo map: an sRGB texture with mips for the disc, and a linear luminance map for the photometry, both
 * made in a worker.
 */
export async function loadMoonAlbedo(device: GPUDevice, signal: AbortSignal): Promise<{ texture: GPUTexture; map: AlbedoMap }> {
  const image = await readAsset('textures/moon.jpg', (response) => response.blob(), 4, signal);
  const { map, levels } = await decode<{ map: AlbedoMap; levels: ImageBitmap[] }>({ kind: 'moon', image, width: 512, height: 256 }, signal);
  return { texture: await mipTexture(device, 'moon albedo', levels, 'rgba8unorm-srgb', signal), map };
}
