import type { Vec3, TimeInstant } from '../observation/units.ts';
import { spectralDistribution, SPECTRAL_WAVELENGTHS_NM } from '../observation/spectrum.ts';
import type { PlanetAsset, Reflectance, SolarIllumination, SpectralRadiance } from './types.ts';
import { add, dot, normalize, scale, cross } from '../../shared/vector.ts';
import { compilePlanet, renderPlanet } from './transport.ts';
import type { SpiceEphemeris } from './spice.ts';

export interface SpectralResponse {
  readonly wavelengthsNm: readonly number[];
  readonly sensitivity: readonly number[];
  readonly name: string;
}
export interface SpiceObserver {
  readonly naifId: number;
  readonly offsetMeters: Vec3;
}
export interface CalibratedObservation {
  readonly width: number;
  readonly height: number;
  readonly radiance: readonly number[];
  readonly unit: 'W m^-2 sr^-1 nm^-1';
  readonly pixelSolidAngleSteradians: number;
  readonly provenance: PlanetAsset['provenance'];
}
export interface ObservationFixture {
  readonly epoch: TimeInstant<'TDB'>;
  readonly observer: SpiceObserver;
  readonly bodyNaifId: number;
  readonly filters: readonly SpectralResponse[];
  readonly reference: CalibratedObservation;
}
/** Sensor response integration is independent of exposure, vision and display transfer. */
export function sensorSignal(radiance: SpectralRadiance, filter: SpectralResponse): number {
  if (
    filter.wavelengthsNm.length !== filter.sensitivity.length ||
    filter.wavelengthsNm.length < 2 ||
    filter.wavelengthsNm.some((v, i, a) => !Number.isFinite(v) || (i > 0 && v <= a[i - 1]!)) ||
    filter.sensitivity.some((v) => !Number.isFinite(v) || v < 0)
  )
    throw new RangeError('Invalid sensor response.');
  const response = (w: number) => {
    const i = filter.wavelengthsNm.findIndex((v) => v >= w);
    if (i <= 0) return i === 0 && w === filter.wavelengthsNm[0] ? filter.sensitivity[0]! : 0;
    const t =
      (w - filter.wavelengthsNm[i - 1]!) /
      (filter.wavelengthsNm[i]! - filter.wavelengthsNm[i - 1]!);
    return filter.sensitivity[i - 1]! * (1 - t) + filter.sensitivity[i]! * t;
  };
  const wavelengths = SPECTRAL_WAVELENGTHS_NM;
  const minimum = Math.max(wavelengths[0]!, filter.wavelengthsNm[0]!);
  const maximum = Math.min(
    wavelengths[wavelengths.length - 1]!,
    filter.wavelengthsNm[filter.wavelengthsNm.length - 1]!,
  );
  if (maximum <= minimum) return 0;
  const knots = [...new Set([minimum, maximum, ...wavelengths, ...filter.wavelengthsNm])]
    .filter((w) => w >= minimum && w <= maximum)
    .sort((a, b) => a - b);
  const sample = (w: number) => {
    const upper = wavelengths.findIndex((v) => v >= w);
    if (upper === 0) return radiance.values[0]!;
    const t = (w - wavelengths[upper - 1]!) / (wavelengths[upper]! - wavelengths[upper - 1]!);
    return radiance.values[upper - 1]! * (1 - t) + radiance.values[upper]! * t;
  };
  let sum = 0;
  for (let i = 1; i < knots.length; i++) {
    const a = knots[i - 1]!,
      b = knots[i]!;
    const l0 = sample(a),
      l1 = sample(b),
      s0 = response(a),
      s1 = response(b);
    sum += ((b - a) * (2 * l0 * s0 + l0 * s1 + l1 * s0 + 2 * l1 * s1)) / 6;
  }
  return sum;
}
export function compareObservation(rendered: readonly number[], fixture: ObservationFixture) {
  const reference = fixture.reference,
    count = reference.width * reference.height * 12;
  if (
    rendered.length !== count ||
    reference.radiance.length !== count ||
    !Number.isSafeInteger(reference.width) ||
    reference.width < 1 ||
    !Number.isSafeInteger(reference.height) ||
    reference.height < 1 ||
    !Number.isFinite(reference.pixelSolidAngleSteradians) ||
    reference.pixelSolidAngleSteradians <= 0 ||
    rendered.some((v) => !Number.isFinite(v) || v < 0) ||
    reference.radiance.some((v) => !Number.isFinite(v) || v < 0)
  )
    throw new RangeError('Invalid calibrated observation arrays.');
  const actual = Array<number>(12).fill(0),
    expected = Array<number>(12).fill(0),
    limb = Array<number>(16).fill(0),
    referenceLimb = Array<number>(16).fill(0),
    bins = Array<number>(16).fill(0);
  let error = 0,
    energy = 0,
    terminator = 0,
    referenceTerminator = 0;
  for (let y = 0; y < reference.height; y++)
    for (let x = 0; x < reference.width; x++) {
      const radius = Math.hypot(
          ((x + 0.5) * 2) / reference.width - 1,
          ((y + 0.5) * 2) / reference.height - 1,
        ),
        bin = Math.min(15, Math.floor(radius * 16)),
        index = (y * reference.width + x) * 12;
      for (let b = 0; b < 12; b++) {
        const a = rendered[index + b]!,
          e = reference.radiance[index + b]!;
        actual[b]! += a * reference.pixelSolidAngleSteradians;
        expected[b]! += e * reference.pixelSolidAngleSteradians;
        error += (a - e) ** 2;
        energy += e * e;
      }
      limb[bin]! += rendered[index + 6]!;
      referenceLimb[bin]! += reference.radiance[index + 6]!;
      bins[bin]!++;
      if (x > 0) {
        terminator += Math.abs(rendered[index + 6]! - rendered[index - 12 + 6]!);
        referenceTerminator += Math.abs(
          reference.radiance[index + 6]! - reference.radiance[index - 12 + 6]!,
        );
      }
    }
  return {
    diskIntegratedFlux: actual,
    referenceFlux: expected,
    relativeSpatialRms: Math.sqrt(error / Math.max(1e-30, energy)),
    limbProfile: limb.map((v, i) => v / Math.max(1, bins[i]!)),
    referenceLimbProfile: referenceLimb.map((v, i) => v / Math.max(1, bins[i]!)),
    terminatorGradient: terminator,
    referenceTerminatorGradient: referenceTerminator,
  };
}
export function fixtureGeometry(spice: SpiceEphemeris, fixture: ObservationFixture) {
  const body = spice.state(fixture.bodyNaifId, fixture.epoch),
    observer = spice.state(fixture.observer.naifId, fixture.epoch),
    sun = spice.state(10, fixture.epoch);
  return {
    body,
    observer: add(scale(observer.positionKm, 1000), fixture.observer.offsetMeters),
    sun: scale(sun.positionKm, 1000),
  };
}
export function phaseCurve(
  asset: PlanetAsset,
  light: SolarIllumination,
  epoch: TimeInstant<'TDB'>,
  distanceMeters: number,
  angles: readonly number[],
  resolution = 16,
): readonly Reflectance[] {
  const planet = compilePlanet(asset),
    axis = normalize(light.center),
    tangent = normalize(
      cross(axis, Math.abs(axis.z) < 0.9 ? { x: 0, y: 0, z: 1 } : { x: 0, y: 1, z: 0 }),
    );
  return angles.map((angle) => {
    if (!Number.isFinite(angle) || angle < 0 || angle > Math.PI)
      throw new RangeError('Invalid phase angle.');
    const observer = scale(
        add(scale(axis, Math.cos(angle)), scale(tangent, Math.sin(angle))),
        distanceMeters,
      ),
      flux = renderPlanet(planet, observer, light, epoch, resolution).spectralIrradiance;
    return spectralDistribution(
      '1',
      flux.values.map((v, i) => v / light.spectralIrradiance.values[i]!),
    );
  });
}
export function phaseAngle(observer: Vec3, light: Vec3): number {
  return Math.acos(Math.max(-1, Math.min(1, dot(normalize(observer), normalize(light)))));
}
