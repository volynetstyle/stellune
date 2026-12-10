// The clear atmosphere as a physical medium: what it is made of at each altitude and how each constituent
// interacts with light in each spectral band. No camera, no display, no time: the renderer only integrates it.
//
//  - Air: hydrostatic column integrated from the sea-level pressure and the US Standard Atmosphere 1976 lapse
//    rates (temperature offset faded out through the troposphere). Rayleigh cross sections (Bodhaine 1999).
//  - Ozone: Chapman-like layer peaking at 22 km, normalized to the total column in Dobson units. Bremen cross
//    sections, so the Chappuis band colours twilight.
//  - Aerosol: boundary layer (exponential) plus a stratospheric background layer at ~20 km, which makes the
//    purple light of deep twilight. AOD at 550 nm, Ångström exponent, single-scattering albedo, asymmetry.
import {
  AIR_REFRACTIVITY,
  BAND_CENTRE_NM,
  BAND_COUNT,
  OZONE_CROSS_SECTION,
  RAYLEIGH_CROSS_SECTION,
  STANDARD_NUMBER_DENSITY,
} from './spectralData.ts';

export const ATMOSPHERE_HEIGHT_KM = 100;
/** Samples of the altitude table on [0, ATMOSPHERE_HEIGHT_KM], uniform. */
export const PROFILE_SAMPLES = 512;
const DOBSON = 2.687e20; // molecules m^-2
const G0_M_OVER_R = 34.1632; // K/km, hydrostatic constant of dry air
const STANDARD_PRESSURE = 101325,
  STANDARD_TEMPERATURE = 288.15;

export interface AtmosphereSettings {
  /** Sea-level pressure, Pa. */
  readonly pressure: number;
  /** Sea-level temperature, K. */
  readonly temperature: number;
  /** Boundary-layer aerosol optical depth at 550 nm (vertical, from sea level). */
  readonly aerosolDepth: number;
  readonly aerosolScaleHeightKm: number;
  /** Stratospheric aerosol optical depth at 550 nm. */
  readonly stratosphericDepth: number;
  readonly angstrom: number;
  readonly aerosolAlbedo: number;
  /** Henyey–Greenstein-family asymmetry of the aerosol phase function. */
  readonly aerosolAsymmetry: number;
  /** Total ozone column, Dobson units. */
  readonly ozone: number;
  /** Mean spectral albedo of the ground around the observer (for multiple scattering), per band. */
  readonly groundAlbedo: readonly number[];
}

/** A generic vegetated/soil landscape, mean of grass and dry ground (band centres 392.5 … 767.5 nm). */
export const LANDSCAPE_ALBEDO: readonly number[] = [
  0.045, 0.05, 0.055, 0.06, 0.07, 0.1, 0.12, 0.115, 0.105, 0.1, 0.1, 0.11, 0.17, 0.27, 0.32, 0.33,
];

export const CLEAR_SKY: AtmosphereSettings = Object.freeze({
  pressure: STANDARD_PRESSURE,
  temperature: STANDARD_TEMPERATURE,
  aerosolDepth: 0.08,
  aerosolScaleHeightKm: 1.2,
  stratosphericDepth: 0.006,
  angstrom: 1.3,
  aerosolAlbedo: 0.93,
  aerosolAsymmetry: 0.72,
  ozone: 320,
  groundAlbedo: LANDSCAPE_ALBEDO,
});

/** US Standard Atmosphere 1976 layers below 86 km: geopotential base (km) and lapse rate (K/km). */
const LAYERS: readonly (readonly [number, number])[] = [
  [0, -6.5],
  [11, 0],
  [20, 1],
  [32, 2.8],
  [47, 0],
  [51, -2.8],
  [71, -2],
  [84.852, 0],
];
const R0 = 6356.766;
const geopotential = (z: number) => (R0 * z) / (R0 + z);

/** US1976 temperature at a geometric altitude, offset by the sea-level difference faded over the troposphere. */
export function temperatureAt(altitudeKm: number, settings: AtmosphereSettings): number {
  const h = geopotential(altitudeKm);
  let t = STANDARD_TEMPERATURE;
  for (let i = 0; i < LAYERS.length; i++) {
    const [base, lapse] = LAYERS[i]!,
      top = LAYERS[i + 1]?.[0] ?? Infinity;
    t += lapse * (Math.min(h, top) - base);
    if (h <= top) break;
  }
  return t + (settings.temperature - STANDARD_TEMPERATURE) * Math.max(0, 1 - h / 11);
}

export interface AtmosphereProfile {
  /** Interleaved per altitude sample: molecular density / standard, aerosol extinction at 550 nm (km^-1),
   *  ozone number density (1e18 m^-3), temperature (K). */
  readonly table: Float32Array;
  readonly pressureAt: (altitudeKm: number) => number;
  readonly densityRatioAt: (altitudeKm: number) => number;
}

/** Hydrostatic integration, then the constituents on the altitude grid. */
export function atmosphereProfile(settings: AtmosphereSettings): AtmosphereProfile {
  const step = 0.01,
    n = Math.round(ATMOSPHERE_HEIGHT_KM / step) + 1;
  const lnP = new Float64Array(n);
  lnP[0] = Math.log(settings.pressure);
  for (let i = 1; i < n; i++) {
    const z = (i - 0.5) * step;
    // dlnP/dz = −(g0 M / R) / T, with the geopotential factor dH/dz = (R0 / (R0 + z))².
    lnP[i] = lnP[i - 1]! - (G0_M_OVER_R / temperatureAt(z, settings)) * step * (R0 / (R0 + z)) ** 2;
  }
  const pressureAt = (z: number) => {
    const x = Math.min(Math.max(z / step, 0), n - 1.000001),
      i = Math.floor(x),
      f = x - i;
    return Math.exp(lnP[i]! * (1 - f) + lnP[i + 1]! * f);
  };
  const densityRatioAt = (z: number) =>
    (pressureAt(z) / STANDARD_PRESSURE) * (STANDARD_TEMPERATURE / temperatureAt(z, settings));

  // Ozone: asymmetric Gaussian around 22 km (widths 7 km below, 9 km above), normalized to the column.
  const ozoneShape = (z: number) => Math.exp(-(((z - 22) / (z < 22 ? 7 : 9)) ** 2));
  // Boundary-layer aerosol exp(−z/H), normalized to its AOD; stratospheric Gaussian at 20 km, σ = 4 km.
  const stratShape = (z: number) => Math.exp(-0.5 * ((z - 20) / 4) ** 2);
  let ozoneIntegral = 0,
    stratIntegral = 0;
  for (let z = step / 2; z < ATMOSPHERE_HEIGHT_KM; z += step) {
    ozoneIntegral += ozoneShape(z) * step;
    stratIntegral += stratShape(z) * step;
  }
  const H = settings.aerosolScaleHeightKm;
  const boundaryNorm = settings.aerosolDepth / (H * -Math.expm1(-ATMOSPHERE_HEIGHT_KM / H));
  const ozoneColumn = settings.ozone * DOBSON; // m^-2
  const table = new Float32Array(PROFILE_SAMPLES * 4);
  for (let i = 0; i < PROFILE_SAMPLES; i++) {
    const z = (i / (PROFILE_SAMPLES - 1)) * ATMOSPHERE_HEIGHT_KM;
    table[i * 4] = densityRatioAt(z);
    table[i * 4 + 1] = boundaryNorm * Math.exp(-z / H) + (settings.stratosphericDepth / stratIntegral) * stratShape(z);
    // number density m^-3 = column (m^-2) × shape / (integral km × 1000 m/km); stored in 1e18 m^-3.
    table[i * 4 + 2] = (ozoneColumn * ozoneShape(z)) / (ozoneIntegral * 1000) / 1e18;
    table[i * 4 + 3] = temperatureAt(z, settings);
  }
  return { table, pressureAt, densityRatioAt };
}

export interface BandCoefficients {
  /** Rayleigh scattering at standard density, km^-1. */
  readonly rayleigh: Float32Array;
  /** Aerosol extinction relative to 550 nm. */
  readonly aerosol: Float32Array;
  /** Ozone absorption per 1e18 m^-3, km^-1. */
  readonly ozone: Float32Array;
}

export function bandCoefficients(settings: AtmosphereSettings): BandCoefficients {
  const rayleigh = new Float32Array(BAND_COUNT),
    aerosol = new Float32Array(BAND_COUNT),
    ozone = new Float32Array(BAND_COUNT);
  for (let b = 0; b < BAND_COUNT; b++) {
    rayleigh[b] = RAYLEIGH_CROSS_SECTION[b]! * STANDARD_NUMBER_DENSITY * 1000;
    aerosol[b] = (BAND_CENTRE_NM[b]! / 550) ** -settings.angstrom;
    ozone[b] = OZONE_CROSS_SECTION[b]! * 1e18 * 1000;
  }
  return { rayleigh, aerosol, ozone };
}

/** Refractivity n − 1 of air at a density ratio, in band b (dry air; humidity changes it by < 0.1 %). */
export const refractivity = (band: number, densityRatio: number) => AIR_REFRACTIVITY[band]! * densityRatio;
