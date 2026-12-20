// Float64 observation reference. No catalogue, screen colours, GPU dependencies or per-object dispatch.
// Cylindrical equal-area coordinates in a local sky frame: x = longitude (rad), y = sin(latitude), dΩ = dx dy.
import {
  BAND_CENTRE_NM,
  BAND_COUNT,
  BAND_WIDTH_NM,
  CIE_V_SCOTOPIC,
  CIE_X,
  CIE_Y,
  CIE_Z,
} from '../src/physics/spectralData.ts';

export type Spectrum = ArrayLike<number>;
export const bands = (value: (i: number) => number) => Array.from({ length: BAND_COUNT }, (_, i) => value(i));
export interface Direction {
  x: number;
  y: number;
}
/** Flux in W m⁻² nm⁻¹. */
export interface Atom extends Direction {
  flux: Spectrum;
}
/** Radiance in W m⁻² sr⁻¹ nm⁻¹. */
export interface Cell extends Direction {
  dx: number;
  dy: number;
  radiance: Spectrum;
}
export type Light = Atom | Cell;
export interface Layer {
  distance: number; // ordering only. Flux at the observer already includes geometric dilution.
  emission?: readonly Light[];
  depth?: (p: Direction) => Spectrum; // optical depth, +Infinity for an opaque surface
  shift?: (p: Direction) => Direction; // fixed-area, flux-preserving pushforward. Use lens.ts for magnification.
}

function check(s: Spectrum, max = Number.MAX_VALUE) {
  if (s.length !== BAND_COUNT) throw RangeError('Expected 16 bands');
  for (let b = 0; b < BAND_COUNT; b++)
    if (!(s[b]! >= 0 && s[b]! <= max)) throw RangeError('Invalid spectrum at band ' + b);
}

function validate(p: Light) {
  if (!Number.isFinite(p.x) || !(Math.abs(p.y) <= 1)) throw RangeError('Invalid direction');
  if ('radiance' in p && !(p.dx > 0 && p.dx <= 2 * Math.PI && p.dy > 0 && Math.abs(p.y) + p.dy / 2 <= 1 + 1e-14))
    throw RangeError('Invalid cell extent');
  check('flux' in p ? p.flux : p.radiance);
}

// A screen acts on more distant light before adding its own emission. The order of equal distances
// must not decide occlusion. Sample varying operators at cell centres, refine the input at boundaries.
export function transport(layers: readonly Layer[]): Light[] {
  const result: Light[] = [];
  const sorted = [...layers].sort((a, b) => b.distance - a.distance);
  for (const [i, layer] of sorted.entries()) {
    if (!(layer.distance >= 0)) throw RangeError('Invalid distance');
    if (i && sorted[i - 1]!.distance === layer.distance) throw RangeError('Combine coplanar layers');
    const { shift, depth } = layer;
    if (shift || depth)
      for (const [j, input] of result.entries()) {
        let p = input;
        if (shift) {
          const { x, y } = shift(input);
          p = { ...input, x, y };
          validate(p);
        }
        if (depth) {
          const tau = depth(p);
          check(tau, Infinity);
          const transmit = (s: Spectrum) => bands((b) => s[b]! * Math.exp(-tau[b]!));
          result[j] = 'flux' in p ? { ...p, flux: transmit(p.flux) } : { ...p, radiance: transmit(p.radiance) };
        } else result[j] = p;
      }
    for (const p of layer.emission ?? []) {
      validate(p);
      result.push(p);
    }
  }
  return result;
}

// One outgoing direction of ∫ K(out,in) dμ(in). The kernel (sr⁻¹) may include a BRDF and incident cosine.
export function scatter(input: readonly Light[], kernel: (p: Direction) => Spectrum): number[] {
  const sum = bands(() => 0);
  for (const p of input) {
    validate(p);
    const k = kernel(p);
    check(k);
    const f = 'flux' in p ? p.flux : p.radiance;
    const w = 'flux' in p ? 1 : p.dx * p.dy;
    for (let b = 0; b < BAND_COUNT; b++) sum[b]! += f[b]! * k[b]! * w;
  }
  return sum;
}

// Composite Simpson integration of a normalized Moffat (β = 3) over one pixel, independent of WGSL.
export function moffatPixel(x: number, y: number, fwhm: number, n = 32) {
  if (!(fwhm > 0 && Number.isFinite(fwhm) && Number.isSafeInteger(n) && n > 0 && n % 2 === 0))
    throw RangeError('Invalid Moffat quadrature');
  const a2 = fwhm ** 2 / (4 * (Math.cbrt(2) - 1));
  const w = (i: number) => (i === 0 || i === n ? 1 : i % 2 ? 4 : 2);
  let sum = 0;
  for (let i = 0; i <= n; i++)
    for (let j = 0; j <= n; j++) {
      const r2 = (x + i / n - 0.5) ** 2 + (y + j / n - 0.5) ** 2;
      const q = 1 + r2 / a2;
      sum += (w(i) * w(j)) / (q * q * q);
    }
  return (2 * sum) / (Math.PI * a2 * (3 * n) ** 2);
}

export interface Camera extends Direction {
  width: number;
  height: number;
  pitch: number; // equal-area coordinate step per pixel
  fwhm?: number; // Moffat in pixels, omitted for a box detector
}

const wrap = (x: number) => x - 2 * Math.PI * Math.floor(x / (2 * Math.PI) + 0.5);
const overlap = (i: number, x: number, radius: number) =>
  Math.max(0, Math.min(i + 1, x + radius) - Math.max(i, x - radius));

// Per-pixel spectral irradiance. Box pixels integrate piecewise constant cells by exact overlap.
// With a PSF, integrate a cell by two-point Gauss per axis on rectangles ≤ half a FWHM across.
// Never renormalize light lost off the detector.
export function observe(layers: readonly Layer[], camera: Camera) {
  const { width, height, pitch, fwhm } = camera;
  if (
    ![width, height].every((v) => Number.isSafeInteger(v) && v > 0) ||
    !Number.isFinite(camera.x) ||
    !(pitch > 0 && width * pitch <= 2 * Math.PI && Math.abs(camera.y) + (height * pitch) / 2 <= 1) ||
    (fwhm !== undefined && !(Number.isFinite(fwhm) && fwhm >= 1))
  )
    throw RangeError('Invalid camera');
  const frame = new Float64Array(width * height * BAND_COUNT);
  const add = (i: number, j: number, s: Spectrum, weight: number) => {
    const offset = (j * width + i) * BAND_COUNT;
    for (let b = 0; b < BAND_COUNT; b++) frame[offset + b]! += s[b]! * weight;
  };
  for (const p of transport(layers)) {
    const x = wrap(p.x - camera.x) / pitch + width / 2;
    const y = (p.y - camera.y) / pitch + height / 2;
    if (fwhm !== undefined) {
      const sample = (u: number, v: number, s: Spectrum, area: number) => {
        for (let j = 0; j < height; j++)
          for (let i = 0; i < width; i++) add(i, j, s, area * moffatPixel(i + 0.5 - u, j + 0.5 - v, fwhm, 8));
      };
      if ('flux' in p) sample(x, y, p.flux, 1);
      else {
        const nx = Math.ceil((2 * p.dx) / (pitch * fwhm)),
          ny = Math.ceil((2 * p.dy) / (pitch * fwhm));
        const nodes = [0.5 - 0.5 / Math.sqrt(3), 0.5 + 0.5 / Math.sqrt(3)];
        for (let j = 0; j < ny; j++)
          for (let i = 0; i < nx; i++)
            for (const a of nodes)
              for (const b of nodes)
                sample(
                  x + (((i + a) / nx - 0.5) * p.dx) / pitch,
                  y + (((j + b) / ny - 0.5) * p.dy) / pitch,
                  p.radiance,
                  (p.dx * p.dy) / (4 * nx * ny),
                );
      }
    } else if ('flux' in p) {
      if (x >= 0 && x < width && y >= 0 && y < height) add(Math.floor(x), Math.floor(y), p.flux, 1);
    } else {
      const rx = p.dx / (2 * pitch),
        ry = p.dy / (2 * pitch);
      // A cell crossing the longitude cut has two pieces, even in a full-width mosaic.
      const period = (2 * Math.PI) / pitch;
      for (const centre of [x - period, x, x + period])
        for (let j = Math.max(0, Math.floor(y - ry)); j < Math.min(height, y + ry); j++)
          for (let i = Math.max(0, Math.floor(centre - rx)); i < Math.min(width, centre + rx); i++)
            add(i, j, p.radiance, pitch ** 2 * overlap(i, centre, rx) * overlap(j, y, ry));
    }
  }
  return frame;
}

/** In seconds relative to the scene's epoch. */
export interface Interval {
  start: number;
  end: number;
}
export type Scene = (time: Interval, observer: readonly [number, number, number]) => readonly Layer[];
export interface Exposure extends Interval {
  observer: readonly [number, number, number];
  camera: Camera;
  area: number; // m²
  response: Spectrum; // probability of detection per incident photon
  steps: number; // motion quadrature, independent of browser frames
}

// Expected counts. Sources return the mean flux over each interval, geometry sampled at its midpoint.
export function expose(scene: Scene, q: Exposure) {
  const { start, end, steps, area, response, camera } = q;
  check(response, 1);
  if (
    !(end > start && area > 0 && Number.isSafeInteger(steps) && steps > 0) ||
    ![start, end, area, ...q.observer].every(Number.isFinite)
  )
    throw RangeError('Invalid exposure');
  const dt = (end - start) / steps;
  const weight = bands(
    (b) => (area * dt * response[b]! * BAND_WIDTH_NM * BAND_CENTRE_NM[b]! * 1e-9) / (6.62607015e-34 * 299792458),
  );
  let counts: Float64Array | undefined;
  for (let k = 0; k < steps; k++) {
    const time = { start: start + k * dt, end: start + (k + 1) * dt };
    const image = observe(scene(time, q.observer), camera);
    counts ??= new Float64Array(image.length / BAND_COUNT);
    for (let i = 0; i < counts.length; i++)
      for (let b = 0; b < BAND_COUNT; b++) counts[i]! += weight[b]! * image[i * BAND_COUNT + b]!;
  }
  return counts!;
}

// CIE weights already include dλ. Irradiance → lux, radiance → cd/m².
export function xyzv(s: Spectrum) {
  check(s);
  return [CIE_X, CIE_Y, CIE_Z, CIE_V_SCOTOPIC].map(
    (weights, i) => (i === 3 ? 1700 : 683) * weights.reduce((v, w, b) => v + w * s[b]!, 0),
  );
}
