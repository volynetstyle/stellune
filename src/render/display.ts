// The presentation surface owns the backing resolution and output colour space. The camera and
// exposure never depend on screen dimensions, browser zoom, or the display's colour gamut.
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
  private pending?: { width: number; height: number };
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
      this.pending = pixels && Math.abs(pixels.inlineSize - width) <= 1 && Math.abs(pixels.blockSize - height) <= 1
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
  resize() {
    const ratio = window.devicePixelRatio || 1;
    const canvas = this.canvas;
    if (ratio !== this.pixelRatio) {
      this.pixelRatio = ratio;
      this.pending = { width: this.cssWidth * ratio, height: this.cssHeight * ratio };
    }
    if (!this.pending) return;
    const { width, height } = backingSize(this.pending.width, this.pending.height, this.device.limits.maxTextureDimension2D);
    this.pending = undefined;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
  }
}
