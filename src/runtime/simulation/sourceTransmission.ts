import type { ObservedRadiator } from '../../observation/pipeline/model.ts';
import type { ObservationEnvironment } from '../../observation/environment/state.ts';
import { compileOpticalAtmosphere } from '../../science/atmosphere/models/optical.ts';
import { PLANET_RADIUS_KM } from '../../science/atmosphere/models/state.ts';
import {
  integrateDensityColumnsInto,
  rayIntersectsGround,
} from '../../science/atmosphere/transport/transmittance.ts';
import { SPECTRAL_WAVELENGTHS_NM } from '../../science/radiometry/spectrum.ts';
import { SPECTRAL_RESPONSE_WEIGHTS } from '../../science/photometry/response.ts';

/** Per-observation transport: camera motion does not change a source's atmospheric path.
 * Invalidate after every observation sample, including same-date asset/SPICE changes.
 * The environment setter also invalidates cloud depth and optical coefficients.
 */
export function createSourceTransmission(initial: ObservationEnvironment, capacity: number) {
  let environment = initial;
  let compiledAtmosphere = compileOpticalAtmosphere(environment.atmosphere);
  const transmissionCoefficients = SPECTRAL_WAVELENGTHS_NM.map((wavelength) =>
    compiledAtmosphere.coefficients(wavelength),
  );
  const transmissionColumns = new Float64Array(3);
  let sourceTransmissions = new Float64Array(capacity * 3);
  let valid = new Uint8Array(capacity);
  let integrations = 0;
  let revision = 0;

  function sourceTransmission(radiator: ObservedRadiator, index: number) {
    const offset = index * 3;
    if (valid[index] === 1) return offset;
    const center = radiator.physicalCenter;
    const mu = center.y / Math.hypot(center.x, center.y, center.z);
    const radiusKm = PLANET_RADIUS_KM + environment.atmosphere.observerAltitudeKm;
    if (rayIntersectsGround(radiusKm, mu)) {
      sourceTransmissions[offset] = 0;
      sourceTransmissions[offset + 1] = 0;
      sourceTransmissions[offset + 2] = 0;
      valid[index] = 1;
      return offset;
    }
    integrations++;
    integrateDensityColumnsInto(compiledAtmosphere, radiusKm, mu, 256, transmissionColumns);
    let beforeX = 0,
      beforeY = 0,
      beforeZ = 0,
      afterX = 0,
      afterY = 0,
      afterZ = 0;
    const spectrum = radiator.spectralIrradiance.values;
    for (let i = 0; i < SPECTRAL_WAVELENGTHS_NM.length; i++) {
      const value = spectrum[i]!;
      const weights = SPECTRAL_RESPONSE_WEIGHTS[i]!;
      const coefficients = transmissionCoefficients[i]!;
      const transmittance = Math.exp(
        -(
          transmissionColumns[0]! * coefficients.rayleighKmInverse +
          transmissionColumns[1]! * coefficients.aerosolKmInverse +
          transmissionColumns[2]! * coefficients.ozoneKmInverse
        ),
      );
      beforeX += value * weights[0];
      beforeY += value * weights[1];
      beforeZ += value * weights[2];
      const transmittedValue = value * transmittance;
      afterX += transmittedValue * weights[0];
      afterY += transmittedValue * weights[1];
      afterZ += transmittedValue * weights[2];
    }
    const originalR = 3.2404542 * beforeX - 1.5371385 * beforeY - 0.4985314 * beforeZ;
    const originalG = -0.969266 * beforeX + 1.8760108 * beforeY + 0.041556 * beforeZ;
    const originalB = 0.0556434 * beforeX - 0.2040259 * beforeY + 1.0572252 * beforeZ;
    const transmittedR = 3.2404542 * afterX - 1.5371385 * afterY - 0.4985314 * afterZ;
    const transmittedG = -0.969266 * afterX + 1.8760108 * afterY + 0.041556 * afterZ;
    const transmittedB = 0.0556434 * afterX - 0.2040259 * afterY + 1.0572252 * afterZ;
    const cloud = Math.exp(-environment.clouds.opticalDepth / Math.max(0.05, Math.abs(mu)));
    sourceTransmissions[offset] = (Math.max(0, transmittedR) / Math.max(1e-30, originalR)) * cloud;
    sourceTransmissions[offset + 1] =
      (Math.max(0, transmittedG) / Math.max(1e-30, originalG)) * cloud;
    sourceTransmissions[offset + 2] =
      (Math.max(0, transmittedB) / Math.max(1e-30, originalB)) * cloud;
    valid[index] = 1;
    return offset;
  }

  return {
    sample: sourceTransmission,
    get values() {
      return sourceTransmissions;
    },
    get compiled() {
      return compiledAtmosphere;
    },
    get integrations() {
      return integrations;
    },
    get revision() {
      return revision;
    },
    invalidate(count: number) {
      revision++;
      if (count > valid.length) {
        valid = new Uint8Array(count);
        sourceTransmissions = new Float64Array(count * 3);
      } else valid.fill(0);
    },
    setEnvironment(next: ObservationEnvironment) {
      revision++;
      environment = next;
      compiledAtmosphere = compileOpticalAtmosphere(next.atmosphere);
      for (let i = 0; i < SPECTRAL_WAVELENGTHS_NM.length; i++)
        transmissionCoefficients[i] = compiledAtmosphere.coefficients(SPECTRAL_WAVELENGTHS_NM[i]!);
      valid.fill(0);
    },
  };
}
