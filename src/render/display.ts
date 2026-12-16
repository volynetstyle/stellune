// The presentation surface owns the backing resolution and output colour space. The camera and
// exposure never depend on screen dimensions, browser zoom, or the display's colour gamut.
import { MOON_GLARE_SAMPLES } from '../physics/moon.ts';
import { dispatch, type Pipelines } from './pipelines.ts';
import { bindGroup, StructWriter, uniformBuffer } from './gpu.ts';
import { DIRTY, writeView, type FrameState, type Options } from './state.ts';
import type { Landscape } from './landscape.ts';
import type { StarDiscs } from './starDiscs.ts';
import type { GpuTimer } from './timer.ts';
import type { Sky } from '../astro/sky.ts';
import { angle, DEG, type Mat3 } from '../astro/vec.ts';
import { centrePixelAngle } from './projection.ts';

// W3C CSS Values §6.2, reference pixel at 96 dpi and 28 inches viewing distance.
const REFERENCE_PIXEL = 2 * Math.atan(0.5 / (96 * 28));

/** Keep the naked-eye diameter as a floor in CSS pixels. Optical close-ups
 * and solar contacts use the physical radius. Only the presentation changes. */
export function moonDisplayRadius(sky: Pick<Sky, 'moon' | 'sun'>, fov: number, cssHeight: number) {
  const alpha = sky.moon.angularRadius;
  const pixel = centrePixelAngle(fov, Math.max(1, cssHeight));
  const extra = alpha * Math.max(0, pixel / REFERENCE_PIXEL - 1);
  if (!extra) return alpha;
  // Avoid false eclipses and premature moonrise on small screens.
  const elevation = Math.asin(Math.min(1, Math.max(-1, sky.moon.direction[2])));
  const gap = Math.min(angle(sky.sun.direction, sky.moon.direction) - DEG, elevation);
  const t = Math.max(0, Math.min(1, gap / Math.max(DEG, 2 * extra)));
  return alpha + extra * t * t * (3 - 2 * t);
}

// D65 XYZ → linear display RGB, row-major. Keep the original sRGB matrix for SDR screens.
// Display P3 uses the same transfer function as sRGB (CSS Color 4, sample conversions).
export const XYZ_TO_SRGB: Mat3 = [
  [3.2404542, -1.5371385, -0.4985314],
  [-0.9692660, 1.8760108, 0.0415560],
  [0.0556434, -0.2040259, 1.0572252],
];
export const XYZ_TO_P3: Mat3 = [
  [446124 / 178915, -333277 / 357830, -72051 / 178915],
  [-14852 / 17905, 63121 / 35810, 423 / 17905],
  [11844 / 330415, -50337 / 660830, 316169 / 330415],
];

/** Fit both axes with one scale factor. Independently clipping the axes would stretch the sky. */
export function backingSize(width: number, height: number, limit: number) {
  const scale = Math.min(1, limit / Math.max(1, width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export class DisplaySurface {
  readonly context: GPUCanvasContext;
  readonly format = navigator.gpu.getPreferredCanvasFormat();
  private readonly gamut = matchMedia('(color-gamut: p3)');
  private wide = false;
  cssWidth = 0;
  cssHeight = 0;
  private pixelRatio = 0;
  private scale = 0;
  private native?: { width: number; height: number };
  private readonly observer: ResizeObserver;

  constructor(private readonly device: GPUDevice, readonly canvas: HTMLCanvasElement) {
    const context = canvas.getContext('webgpu');
    if (!context) throw new Error('Could not create a WebGPU canvas');
    this.context = context;
    this.configure();
    this.gamut.addEventListener('change', () => this.configure());
    this.observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      this.pixelRatio = window.devicePixelRatio || 1;
      const pixels = entry.devicePixelContentBoxSize?.[0];
      this.cssWidth = entry.contentRect.width;
      this.cssHeight = entry.contentRect.height;
      const width = this.cssWidth * this.pixelRatio;
      const height = this.cssHeight * this.pixelRatio;
      // Prefer the browser's pixel snapping. Under emulation or during a scale transition
      // the device box can still report the old pixel ratio.
      this.scale = 0;
      this.native = pixels && Math.abs(pixels.inlineSize - width) <= 1 && Math.abs(pixels.blockSize - height) <= 1
        ? { width: pixels.inlineSize, height: pixels.blockSize } : { width, height };
    });
    // Browser zoom may change the CSS box while keeping the same device pixels.
    this.observer.observe(canvas);
  }

  private configure() {
    // Only use P3 when the browser confirms the requested encoding. Keep the established
    // SDR tone curve even on HDR hardware: OS brightness and peak luminance are unknown.
    const config: GPUCanvasConfiguration = { device: this.device, format: this.format, alphaMode: 'opaque' };
    if (this.gamut.matches && this.context.getConfiguration) {
      try {
        this.context.configure({ ...config, colorSpace: 'display-p3' });
        if (this.context.getConfiguration()?.colorSpace === 'display-p3') {
          this.wide = true;
          return;
        }
      } catch {
        // Some browsers expose a wide-gamut screen without a P3 WebGPU swap chain.
      }
    }
    this.context.configure({ ...config, colorSpace: 'srgb' });
    this.wide = false;
  }

  get xyzToRgb() { return this.wide ? XYZ_TO_P3 : XYZ_TO_SRGB; }

  /** Resize only immediately before drawing. A resize after drawing clears the presented frame. */
  resize(scale = 1) {
    const ratio = window.devicePixelRatio || 1;
    const canvas = this.canvas;
    if (ratio !== this.pixelRatio) {
      this.pixelRatio = ratio;
      this.scale = 0;
      this.native = { width: this.cssWidth * ratio, height: this.cssHeight * ratio };
    }
    if (!this.native || this.scale === scale) return;
    const { width, height } = backingSize(this.native.width * scale, this.native.height * scale, this.device.limits.maxTextureDimension2D);
    this.scale = scale;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
  }
}

/** What the mean of a star's disc shows before the tone curve: low enough to leave its lanes and cells apart. */
const STAR_KEY = 0.7;
const ramp = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/**
 * The tone of a view with a star's disc near its middle: the key times the share of the frame it covers, which turns
 * the meter's mean over the frame into the disc's; its weight, growing with the disc; and how much of the eye's
 * adaptation to the sky's colour is left as the field leaves the sky behind.
 */
export function starTone(star: StarDiscs['central'], fov: number, width: number, height: number): [number, number, number] {
  if (!star) return [0, 0, 1];
  let covered = 0;
  for (let i = 0; i < 64; i++) {
    const y = ((i + 0.5) / 64) * height - star.y, half = Math.sqrt(Math.max(0, star.r ** 2 - y * y));
    covered += Math.max(0, Math.min(width, star.x + half) - Math.max(0, star.x - half));
  }
  const share = covered / 64 / width;
  return [STAR_KEY * share, share > 0 ? ramp(0.02, 0.06, star.r / height) : 0, ramp(0.002, 0.02, fov / DEG)];
}

/** Temporal adaptation reads the previous targets. Presentation reads the newly drawn frame. */
export class Display {
  private readonly adaptWriter = new StructWriter(80);
  private readonly displayWriter = new StructWriter(208 + 16 * MOON_GLARE_SAMPLES);
  private readonly adaptUniform: GPUBuffer;
  private readonly displayUniform: GPUBuffer;
  readonly adaptation: GPUBuffer;
  private settledSky?: Sky;
  /** The observer the CAT02 gains were last metered for: mesopic, then the cones' half-chroma luminances. */
  private readonly observerKey = new Float64Array(3).fill(NaN);
  meterVersion = 0;
  private frameIndex = 0;
  resetAdaptation = true;
  private readonly pass: GPURenderPassDescriptor = {
    label: 'display',
    colorAttachments: [{ view: undefined!, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }],
  };

  constructor(private readonly device: GPUDevice, private readonly p: Pipelines, readonly surface: DisplaySurface) {
    this.adaptUniform = uniformBuffer(device, 'adapt params', this.adaptWriter.bytes);
    this.displayUniform = uniformBuffer(device, 'display', this.displayWriter.bytes);
    this.adaptation = device.createBuffer({ label: 'adaptation', size: 128, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  }

  bind(hdr: GPUTextureView, points: GPUTextureView, mask: GPUTextureView) {
    return bindGroup(this.device, 'display', this.p.displayLayout, [this.displayUniform, hdr, this.adaptation, points, mask]);
  }

  bindMeter(sky: GPUTextureView, landscape: Landscape, uniform: GPUBuffer, hdr: GPUTextureView,
    points: GPUTextureView, harmonics: GPUBuffer) {
    return bindGroup(this.device, 'adapt', this.p.adaptLayout, [
      this.adaptUniform, sky, this.adaptation, landscape.horizon, uniform, hdr, points, harmonics,
    ]);
  }

  /** A stationary hemisphere needs no new reading. Eyepiece views sample the previous frame. */
  changes(sky: Sky, options: Options, fov: number) {
    // The CAT02 gains also follow the observer's calibration and mesopic switch.
    const key = this.observerKey, cones = options.observer.coneHalf, mesopic = options.mesopic ? 1 : 0;
    const observerChanged = key[0] !== mesopic || key[1] !== cones[0] || key[2] !== cones[1];
    key[0] = mesopic, key[1] = cones[0], key[2] = cones[1];
    return observerChanged || this.settledSky !== sky || fov < 15 * DEG ? DIRTY.ADAPT : 0;
  }

  adapt(encoder: GPUCommandEncoder, atmosphere: GPUBindGroup, group: GPUBindGroup, frame: FrameState,
    sky: Sky, options: Options, L: Landscape, dt: number, dirty: number, radiance: number, timer?: GpuTimer) {
    const { sunApparent, moonApparent, view } = frame;
    const lit = options.terrain ? 1 : 0, sunUp = sunApparent[2] > 0;
    const refresh = (dirty & DIRTY.SCENE) !== 0;
    const cones = options.observer.coneHalf;
    const t = Math.min(1, Math.max(0, (15 * DEG - view.fov) / (12 * DEG)));
    const a = this.adaptWriter.reset();
    a.vec3(sunApparent)
      .float(Math.min(dt, 1))
      .vec3(moonApparent)
      .float(sunUp ? 0 : 1)
      .vec4(L.top, L.north, L.bins, lit);
    a.float(this.resetAdaptation ? 1 : 0)
      .float(t * t * (3 - 2 * t))
      .float(refresh ? 1 : 0)
      .float(sky.moon.illuminatedFraction);
    a.vec2(cones[0], cones[1]).float(options.mesopic ? 1 : 0).float(radiance);
    this.device.queue.writeBuffer(this.adaptUniform, 0, a.end());
    this.settledSky = this.resetAdaptation && t === 0 ? sky : undefined;
    this.resetAdaptation = false;
    dispatch(encoder, this.p.adapt, 1, 1, atmosphere, group, timer?.pass(this.p.adapt.label));
    this.meterVersion++;
  }

  present(encoder: GPUCommandEncoder, group: GPUBindGroup, frame: FrameState, options: Options,
    lunar: boolean, points: { readonly radiance: number; readonly starDiscs: StarDiscs }, timer?: GpuTimer) {
    const { radiance, starDiscs } = points;
    const { lighting: inputs, sunApparent, moonApparent, moonRadius, view } = frame;
    const cones = options.observer.coneHalf;
    const dw = writeView(this.displayWriter.reset(), view).float(import.meta.env.DEV && options.emissionProbe === 'D'
      ? -(options.emissionGain ?? 1000) : options.glare ? 1 : 0);
    dw.vec3(sunApparent)
      .float(this.frameIndex++ % 4096)
      .vec3(moonApparent)
      .float(options.mesopic ? 1 : 0);
    dw.vec4(options.chromatic ? 1 : 0, inputs.moon.angularRadius, lunar ? 1 : 0, radiance).mat3(
      this.surface.xyzToRgb,
    );
    dw.vec3(inputs.moonBrightAxis).float(moonRadius);
    const white = options.observer.scotopicWhite;
    dw.vec4(white[0], white[1], cones[0], cones[1]);
    const [key, weight, colour] = starTone(starDiscs.central, view.fov, view.width, view.height);
    dw.vec4(key, weight, colour, 0);
    for (const sample of inputs.moonPhotometry!.glare) dw.vec3(sample).float(0);
    this.device.queue.writeBuffer(this.displayUniform, 0, dw.end());
    const display = this.pass;
    (display.colorAttachments as GPURenderPassColorAttachment[])[0]!.view = this.surface.context
      .getCurrentTexture()
      .createView();
    if (import.meta.env.DEV) display.timestampWrites = timer?.pass('display');
    const pass = encoder.beginRenderPass(display);
    pass.setPipeline(this.p.display);
    pass.setBindGroup(0, group);
    pass.draw(3);
    pass.end();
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

// Calibration of the observer's display mapping: parameters to calibrate, read by display.wgsl and adapt.wgsl.
// The semantic contract (spec/semantics.ts, eye.colour) fixes the invariants of the mapping, not these values.

export interface ObserverCalibration {
  /**
   * Chromaticity x, y given to what the cones no longer carry (rod vision). The default is the blue shift of
   * Jensen et al. (2001), a convention of painters and film (Thompson, Shirley & Ferwerda 2002), not a measurement.
   */
  readonly scotopicWhite: readonly [number, number];
  /**
   * Photopic luminance of a stimulus (cd/m²) at which the cones keep half its chroma, for warm (red–yellow) and
   * cool (green–blue) hues. Provisional, after Shin, Yaguchi & Shioiri (2004): their chips lose chroma below about
   * 0.1 lx (reds, yellows) and 1 lx (greens, blues), about 0.01 and 0.1 cd/m² at a reflectance of 0.3.
   */
  readonly coneHalf: readonly [number, number];
}

export const DEFAULT_OBSERVER: ObserverCalibration = { scotopicWhite: [0.285, 0.3], coneHalf: [0.01, 0.1] };

/** `scotopic=x,y` and `cone=warm,cool` (cd/m²) override the defaults, for calibration. */
export function observerFrom(query: URLSearchParams, fallback = DEFAULT_OBSERVER): ObserverCalibration {
  const pair = (key: string, valid: (a: number, b: number) => boolean, otherwise: readonly [number, number]) => {
    const parts = query.get(key)?.split(',').map(Number);
    return parts?.length === 2 && valid(parts[0]!, parts[1]!) ? [parts[0]!, parts[1]!] as const : otherwise;
  };
  return {
    scotopicWhite: pair('scotopic', (x, y) => x > 0 && y > 0 && x + y < 1, fallback.scotopicWhite),
    coneHalf: pair('cone', (w, c) => w > 0 && c > 0 && Number.isFinite(w) && Number.isFinite(c), fallback.coneHalf),
  };
}
