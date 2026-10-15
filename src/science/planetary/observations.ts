import type { Vec3, TimeInstant } from '../../core/units/index.ts';
import { spectralDistribution, SPECTRAL_WAVELENGTHS_NM } from '../radiometry/spectrum.ts';
import type { PlanetAsset, Reflectance, SolarIllumination, SpectralRadiance } from './types.ts';
import { add, dot, normalize, scale, cross } from '../../core/math/vector.ts';
import { compilePlanet, renderPlanet } from './transport.ts';
import type { EphemerisProvider } from '../astronomy/contracts.ts';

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
  let sum = 0;
  for (let i = 1; i < 12; i++)
    sum +=
      ((SPECTRAL_WAVELENGTHS_NM[i]! - SPECTRAL_WAVELENGTHS_NM[i - 1]!) *
        (radiance.values[i - 1]! * response(SPECTRAL_WAVELENGTHS_NM[i - 1]!) +
          radiance.values[i]! * response(SPECTRAL_WAVELENGTHS_NM[i]!))) /
      2;
  return sum;
}
export function compareObservation(rendered: readonly number[], fixture: ObservationFixture) {
  const reference = fixture.reference,
    count = reference.width * reference.height * 12;
  if (
    rendered.length !== count ||
    reference.radiance.length !== count ||
    reference.pixelSolidAngleSteradians <= 0 ||
    [...rendered, ...reference.radiance].some((v) => !Number.isFinite(v) || v < 0)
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
export function fixtureGeometry(spice: EphemerisProvider, fixture: ObservationFixture) {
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
