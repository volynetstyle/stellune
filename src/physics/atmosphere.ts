// The clear atmosphere as a physical medium: what it is made of at each altitude and how each constituent
// interacts with light in each spectral band. No camera, no display, no time: the renderer only integrates it.
//
//  - Air: hydrostatic column integrated from the sea-level pressure and the US Standard Atmosphere 1976 lapse
//    rates (temperature offset faded out through the troposphere). Rayleigh cross sections (Bodhaine 1999).
//  - Ozone: Chapman-like layer peaking at 22 km, normalized to the total column in Dobson units. Bremen cross
//    sections, so the Chappuis band colours twilight.
//  - Aerosol: boundary layer (exponential), the background of the free troposphere (OPAC: Hess, Koepke & Schult
//    1998) and a stratospheric background layer at ~20 km. AOD at 550 nm of each, one Ångström exponent,
//    single-scattering albedo and asymmetry for all three.
import {
  AIR_REFRACTIVITY,
  BAND_CENTRE_NM,
  BAND_COUNT,
  OZONE_CROSS_SECTION,
  RAYLEIGH_CROSS_SECTION,
  STANDARD_NUMBER_DENSITY,
} from './spectralData.ts';

/** Samples of the altitude table: altitude = top · u², u uniform on [0, 1] (dense where the air is). */
export const PROFILE_SAMPLES = 1024;
/** The model extends to this altitude; the optical top is derived from the medium (atmosphereTop). */
export const MODEL_CEILING_KM = 250;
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
  /** Optical depth at 550 nm of the free troposphere's background aerosol (FREE_TROPOSPHERE). */
  readonly freeTroposphereDepth: number;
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

/**
 * The free troposphere's aerosol in OPAC (Hess, Koepke & Schult 1998, BAMS 79, 831, Tables 3 and 5): from the top
 * of the mixing layer (2 km for the continental and maritime types) to 12 km, number density ∝ exp(−h/8 km), the
 * scale height of the air; τ(550 nm) = 0.013, ω₀ = 0.934, Ångström exponent 1.21 (350–500 nm) and 1.58
 * (500–800 nm). Here the heights are above sea level, where the column starts.
 */
export const FREE_TROPOSPHERE = Object.freeze({ bottomKm: 2, topKm: 12, scaleHeightKm: 8, depth: 0.013 });

export const CLEAR_SKY: AtmosphereSettings = Object.freeze({
  pressure: STANDARD_PRESSURE,
  temperature: STANDARD_TEMPERATURE,
  aerosolDepth: 0.08,
  aerosolScaleHeightKm: 1.2,
  freeTroposphereDepth: FREE_TROPOSPHERE.depth,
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
  /** Optical top of the atmosphere, km (see atmosphereTop). */
  readonly topKm: number;
  /** Interleaved per sample i (altitude topKm · (i / (PROFILE_SAMPLES − 1))²): molecular density / standard,
   *  aerosol extinction at 550 nm (km^-1), ozone number density (1e18 m^-3), temperature (K). */
  readonly table: Float32Array;
  readonly pressureAt: (altitudeKm: number) => number;
  readonly densityRatioAt: (altitudeKm: number) => number;
}

/** A constituent of the table (0 molecules, 1 aerosol, 2 ozone) between its samples, as medium() has it in atmosphere.wgsl. */
export function constituentAt({ topKm, table }: Pick<AtmosphereProfile, 'topKm' | 'table'>, z: number, c: number) {
  const x = Math.min(1, Math.sqrt(Math.max(0, z) / topKm)) * (PROFILE_SAMPLES - 1),
    i = Math.min(Math.floor(x), PROFILE_SAMPLES - 2),
    at = 4 * i + c;
  return table[at]! + (table[at + 4]! - table[at]!) * (x - i);
}

/**
 * US Standard Atmosphere 1976 mass density above 86 km (geometric km, kg m^-3), where the thermosphere is not in
 * hydrostatic equilibrium with a constant composition. Sea level is 1.225 kg m^-3.
 */
const US1976_UPPER: readonly (readonly [number, number])[] = [
  [86, 6.958e-6],
  [90, 3.416e-6],
  [95, 1.393e-6],
  [100, 5.604e-7],
  [110, 9.708e-8],
  [120, 2.222e-8],
  [130, 8.152e-9],
  [140, 3.831e-9],
  [150, 2.076e-9],
  [160, 1.233e-9],
  [180, 5.194e-10],
  [200, 2.541e-10],
  [250, 6.073e-11],
];
function upperDensityRatio(z: number): number {
  const t = US1976_UPPER;
  let i = 0;
  while (i < t.length - 2 && z > t[i + 1]![0]) i++;
  const [z0, r0] = t[i]!,
    [z1, r1] = t[i + 1]!;
  const f = (z - z0) / (z1 - z0);
  return Math.exp(Math.log(r0) * (1 - f) + Math.log(r1) * f) / 1.225;
}

/**
 * The optical top: the altitude above which the air can no longer change the image. The most demanding case is
 * deep twilight, when only the highest air is sunlit and is seen edge-on near the horizon: the slant column of a
 * ray grazing the shell at height h. Above the top, single-scattered sunlight from that column in the bluest band
 * stays below a tenth of the natural night sky near the horizon (airglow raised by the van Rhijn effect, zodiacal
 * light and starlight: ≈ 6e-9 W m^-2 sr^-1 nm^-1 at 400 nm).
 */
export function atmosphereTop(densityRatioAt: (z: number) => number, earthRadiusKm = 6371): number {
  const sigma = RAYLEIGH_CROSS_SECTION[0]! * STANDARD_NUMBER_DENSITY * 1000; // km^-1 at standard density
  const sunlight = 1.21; // W m^-2 nm^-1 at 392.5 nm, top of atmosphere
  const limit = 6e-10;
  const slantDepth = (h: number) => {
    // Tangent ray at height h: altitude along the ray z(s) = √((R+h)² + s²) − R, both directions.
    let tau = 0;
    const ds = 2;
    for (let s = ds / 2; s < 3000; s += ds) {
      const z = Math.hypot(earthRadiusKm + h, s) - earthRadiusKm;
      if (z > MODEL_CEILING_KM) break;
      tau += 2 * sigma * densityRatioAt(z) * ds;
    }
    return tau;
  };
  for (let h = 60; h < MODEL_CEILING_KM; h += 1) {
    if (sunlight * (3 / (16 * Math.PI)) * slantDepth(h) < limit) return h;
  }
  return MODEL_CEILING_KM;
}

/** Hydrostatic integration to 86 km, the US1976 thermosphere above, then the constituents on the altitude grid. */
export function atmosphereProfile(settings: AtmosphereSettings): AtmosphereProfile {
  const step = 0.01,
    joinKm = 86,
    n = Math.round(joinKm / step) + 1;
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
  const lowerRatio = (z: number) =>
    (pressureAt(z) / STANDARD_PRESSURE) * (STANDARD_TEMPERATURE / temperatureAt(z, settings));
  // Join continuously: the thermosphere does not follow surface weather, so the table is scaled to meet the
  // hydrostatic column at 86 km and the scale is faded out by 120 km.
  const joinScale = lowerRatio(joinKm) / upperDensityRatio(joinKm);
  const densityRatioAt = (z: number) => {
    if (z <= joinKm) return lowerRatio(z);
    const w = Math.min(1, (z - joinKm) / (120 - joinKm));
    return upperDensityRatio(z) * joinScale ** (1 - w);
  };
  const topKm = atmosphereTop(densityRatioAt);

  // Ozone: asymmetric Gaussian around 22 km (widths 7 km below, 9 km above), normalized to the column.
  const ozoneShape = (z: number) => Math.exp(-(((z - 22) / (z < 22 ? 7 : 9)) ** 2));
  // Boundary-layer aerosol exp(−z/H), normalized to its AOD; the free troposphere's exponential layer; the
  // stratospheric Gaussian at 20 km, σ = 4 km.
  const stratShape = (z: number) => Math.exp(-0.5 * ((z - 20) / 4) ** 2);
  const { bottomKm, topKm: ftTop, scaleHeightKm: Z } = FREE_TROPOSPHERE;
  const freeShape = (z: number) => (z >= bottomKm && z <= ftTop ? Math.exp(-z / Z) : 0);
  const freeNorm = settings.freeTroposphereDepth / (Z * (Math.exp(-bottomKm / Z) - Math.exp(-ftTop / Z)));
  let ozoneIntegral = 0,
    stratIntegral = 0;
  for (let z = step / 2; z < topKm; z += step) {
    ozoneIntegral += ozoneShape(z) * step;
    stratIntegral += stratShape(z) * step;
  }
  const H = settings.aerosolScaleHeightKm;
  const boundaryNorm = settings.aerosolDepth / (H * -Math.expm1(-topKm / H));
  const ozoneColumn = settings.ozone * DOBSON; // m^-2
  const table = new Float32Array(PROFILE_SAMPLES * 4);
  for (let i = 0; i < PROFILE_SAMPLES; i++) {
    const z = topKm * (i / (PROFILE_SAMPLES - 1)) ** 2;
    table[i * 4] = densityRatioAt(z);
    table[i * 4 + 1] =
      boundaryNorm * Math.exp(-z / H) +
      freeNorm * freeShape(z) +
      (settings.stratosphericDepth / stratIntegral) * stratShape(z);
    // number density m^-3 = column (m^-2) × shape / (integral km × 1000 m/km); stored in 1e18 m^-3.
    table[i * 4 + 2] = (ozoneColumn * ozoneShape(z)) / (ozoneIntegral * 1000) / 1e18;
    table[i * 4 + 3] = z <= joinKm ? temperatureAt(z, settings) : 186.87;
  }
  return { topKm, table, pressureAt, densityRatioAt };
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

/** Cornette–Shanks (1992) phase function at scattering cosine c, normalized over the sphere (as phaseAerosol in WGSL). */
export function cornetteShanks(c: number, g: number): number {
  const g2 = g * g;
  const denom = Math.max(1 + g2 - 2 * g * c, 1e-6);
  return ((3 / (8 * Math.PI)) * (1 - g2) * (1 + c * c)) / ((2 + g2) * denom * Math.sqrt(denom));
}

/**
 * Legendre moments k_l = 2π ∫ p(c) P_l(c) dc, l = 0 … count − 1, of the Cornette–Shanks phase function: by
 * Funk–Hecke, scattering multiplies a field's harmonics of degree l by k_l. k_0 = 1; Simpson's rule on 20 000
 * intervals, dense enough for the forward lobe of any g < 0.95.
 */
export function phaseMoments(g: number, count: number): number[] {
  const n = 20000;
  const moments = new Array<number>(count).fill(0);
  for (let i = 0; i <= n; i++) {
    const c = -1 + (2 * i) / n;
    const w = ((i === 0 || i === n ? 1 : i % 2 ? 4 : 2) * 2) / (3 * n);
    const p = 2 * Math.PI * cornetteShanks(c, g) * w;
    let p0 = 1,
      p1 = c;
    for (let l = 0; l < count; l++) {
      const pl = l === 0 ? 1 : l === 1 ? c : ((2 * l - 1) * c * p1 - (l - 1) * p0) / l;
      if (l >= 2) {
        p0 = p1;
        p1 = pl;
      }
      moments[l]! += p * pl;
    }
  }
  return moments;
}
