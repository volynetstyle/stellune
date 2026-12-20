// Small-angle singular isothermal sphere + external shear, in Einstein-radius units.
// ψ = r + γ(x² − y²)/2. A tractable test of the observation operator, not a fit to Q2237.
import { bands, type Atom, type Direction, type Interval, type Spectrum } from './observation.ts';

export function sourcePlane({ x, y }: Direction, shear: number): Direction {
  const r = Math.hypot(x, y);
  if (!r) throw RangeError('Singular lens centre');
  return { x: x * (1 - shear - 1 / r), y: y * (1 + shear - 1 / r) };
}

// β on the shear axis. βy = 0 requires either y = 0 or r = 1/(1+γ).
export function images(beta: number, shear: number) {
  if (!(shear >= 0 && shear < 1 && Number.isFinite(beta))) throw RangeError('Invalid lens');
  const roots: Direction[] = [];
  for (const sign of [-1, 1]) {
    const x = (beta + sign) / (1 - shear);
    if (x * sign > 0) roots.push({ x, y: 0 });
  }
  if (shear > 0) {
    const x = -beta / (2 * shear);
    const y2 = 1 / (1 + shear) ** 2 - x ** 2;
    if (y2 > 0) for (const sign of [-1, 1]) roots.push({ x, y: sign * Math.sqrt(y2) });
  }
  const paths = roots.map(({ x, y }) => {
    const r = Math.hypot(x, y);
    const det = 1 - shear ** 2 - ((1 - shear) * x ** 2 + (1 + shear) * y ** 2) / r ** 3;
    if (Math.abs(det) < 1e-12) throw RangeError('Critical image needs a finite source');
    const arrival = ((x - beta) ** 2 + y ** 2) / 2 - r - (shear * (x ** 2 - y ** 2)) / 2;
    return { x, y, gain: 1 / Math.abs(det), arrival };
  });
  const first = Math.min(...paths.map((p) => p.arrival));
  return paths.map((p) => ({ ...p, arrival: p.arrival - first }));
}

// One light curve shared by every image. The lens distance scale converts Fermat differences to seconds.
export function lensed(
  paths: ReturnType<typeof images>,
  radius: number,
  seconds: number,
  time: Interval,
  flux: (t: Interval) => Spectrum,
): Atom[] {
  return paths.map(({ x, y, gain, arrival }) => {
    const delay = arrival * seconds;
    const s = flux({ start: time.start - delay, end: time.end - delay });
    return { x: x * radius, y: y * radius, flux: bands((b) => gain * s[b]!) };
  });
}
