// Admissible input to the visible-band reference. A missing channel is unknown, not zero.
// The original angular resolution stays baked in. A camera PSF is an additional convolution.
import { BAND_CENTRE_NM, BAND_WIDTH_NM } from '../src/physics/spectralData.ts';
import { type Cell, type Interval, type Spectrum } from './observation.ts';

export interface Measurement {
  source: string;
  epoch: string;
  frame: string;
  unit: string;
  bandCentresNm: readonly number[];
  bandWidthNm: number;
  sourceFwhmRad: number;
  cells: readonly (Cell & { covered: boolean; sigma: Spectrum })[];
}

// Strict by design. Transform coordinates, calibrate and supply uncertainties before this boundary.
export function calibrated(m: Measurement): readonly Cell[] {
  if (!m.source.trim() || !m.epoch.trim() || !Number.isFinite(m.sourceFwhmRad) || m.sourceFwhmRad < 0)
    throw Error('Missing provenance or resolution');
  if (m.frame !== 'local equal-area' || m.unit !== 'W m^-2 sr^-1 nm^-1') throw Error('Uncalibrated field');
  if (
    m.bandWidthNm !== BAND_WIDTH_NM ||
    m.bandCentresNm.length !== BAND_CENTRE_NM.length ||
    BAND_CENTRE_NM.some((nm, i) => m.bandCentresNm[i] !== nm)
  )
    throw Error('Incompatible bandpass');
  if (!m.cells.length) throw Error('Empty field');
  for (const p of m.cells) {
    if (!p.covered) throw Error('Missing coverage');
    for (const s of [p.radiance, p.sigma])
      if (s.length !== BAND_CENTRE_NM.length || BAND_CENTRE_NM.some((_, b) => !Number.isFinite(s[b]) || s[b]! < 0))
        throw Error('Incomplete measurement');
  }
  return m.cells;
}

// Exact mean of a piecewise-linear light curve. No extrapolation past data, no frame-rate clock.
// A periodic table includes the matching end knot. Integrate full cycles in constant time.
export function lightCurve(knots: readonly (readonly [number, number])[], periodic = false) {
  if (
    knots.length < 2 ||
    knots.some(([t, f], i) => !Number.isFinite(t) || !Number.isFinite(f) || f < 0 || (i > 0 && t <= knots[i - 1]![0]))
  )
    throw RangeError('Invalid light curve');
  const [first, initial] = knots[0]!,
    [last, final] = knots.at(-1)!;
  if (periodic && initial !== final) throw RangeError('Open period');
  const period = last - first;
  const area = (start: number, end: number) => {
    let sum = 0;
    for (let i = 1; i < knots.length; i++) {
      const [a, fa] = knots[i - 1]!,
        [b, fb] = knots[i]!;
      const lo = Math.max(a, start),
        hi = Math.min(b, end);
      if (hi > lo) sum += (hi - lo) * (fa + ((fb - fa) * (lo - a + (hi - a))) / (2 * (b - a)));
    }
    return sum;
  };
  const cycle = area(first, last);
  return ({ start, end }: Interval) => {
    if (!(end > start && Number.isFinite(end - start))) throw RangeError('Invalid time interval');
    if (!periodic) {
      if (start < first || end > last) throw RangeError('Outside measured epochs');
      return area(start, end) / (end - start);
    }
    const phase = first + ((((start - first) % period) + period) % period);
    const n = Math.floor((end - start) / period);
    const until = phase + (end - start - n * period);
    return (cycle * n + area(phase, until) + (until > last ? area(first, until - period) : 0)) / (end - start);
  };
}
