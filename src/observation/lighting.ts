import { atmosphereAtElevation, ATMOSPHERE_PROFILES, kastenYoungAirmass, type AtmosphereProfile } from "./atmosphere.ts";
import { weatherAtmosphere, type WeatherSample } from "../weather/model.ts";
import type { LinearRgb } from "./radiometry.ts";

/** Physical state only. Display/vision parameters never enter this object. */
export interface OpticalAtmosphere {
  profile: AtmosphereProfile;
  molecularScaleHeightM: number;
  aerosolScaleHeightM: number;
  aerosolSingleScatteringAlbedo: number;
  aerosolAsymmetry: number;
  clouds: readonly CloudLayer[];
  windEastMs: number;
  windNorthMs: number;
  source: "standard" | "weather-estimate" | "cams-aod";
  sourceTime: number | null;
}
export interface CloudLayer {
  baseM: number;
  thicknessM: number;
  cover: number;
  opticalDepth: number;
  singleScatteringAlbedo: number;
  asymmetry: number;
}
export interface SpectralCoefficients {
  rayleigh: number;
  aerosol: number;
  cloud: number;
  extinction: number;
  scattering: number;
  absorption: number;
}
export type SpectralSky = (direction: readonly [number, number, number], wavelengthNm: number) => number;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function createOpticalAtmosphere(weather: WeatherSample | null, elevationM: number): OpticalAtmosphere {
  const temperatureK = (weather?.temperatureC ?? 15) + 273.15;
  const estimate = weather ? weatherAtmosphere(weather) : atmosphereAtElevation(ATMOSPHERE_PROFILES.clear, elevationM);
  const cams = weather?.composition;
  // Meteorological visibility already includes hygroscopic growth. CAMS AOD
  // likewise includes ambient aerosol optics; neither receives a second RH gain.
  const profile = { ...estimate, greyOpticalDepth: 0.008,
    aerosolOpticalDepth550: cams?.aod550 ?? estimate.aerosolOpticalDepth550 };
  const cover = weather ? [weather.cloudLow ?? weather.cloudCover, weather.cloudMid ?? 0, weather.cloudHigh ?? 0] : [0, 0, 0];
  const base = weather?.dewPointC == null ? 1200 : clamp(125 * (weather.temperatureC - weather.dewPointC), 100, 3000);
  const windAngle = (weather?.windDirectionDegrees ?? 0) * Math.PI / 180;
  const wind = weather?.windSpeedMs ?? 0;
  return {
    profile, molecularScaleHeightM: 8434 * temperatureK / 288.15,
    aerosolScaleHeightM: 1200 * temperatureK / 288.15,
    aerosolSingleScatteringAlbedo: 0.93,
    aerosolAsymmetry: 0.76,
    clouds: [base, 4500, 9000].map((baseM, i) => ({
      baseM, thicknessM: [1200, 2000, 1500][i]!, cover: cover[i]!,
      opticalDepth: [6, 3, 0.6][i]!, singleScatteringAlbedo: 0.999, asymmetry: 0.85,
    })),
    // Meteorological direction is where the wind comes from.
    windEastMs: -wind * Math.sin(windAngle), windNorthMs: -wind * Math.cos(windAngle),
    source: cams ? "cams-aod" : weather ? "weather-estimate" : "standard",
    sourceTime: weather?.time ?? null,
  };
}

/** Both directions point away from the scatterer toward source and observer.
 * Here cosAngle is the forward-scattering cosine (aligned viewing/source rays). */
export function rayleighPhase(cosAngle: number): number {
  const c = clamp(cosAngle, -1, 1);
  return 3 * (1 + c * c) / (16 * Math.PI);
}
export function henyeyGreensteinPhase(cosAngle: number, g: number): number {
  if (!Number.isFinite(g) || Math.abs(g) >= 1) throw new RangeError("HG asymmetry must be in (−1, 1).");
  return (1 - g * g) / (4 * Math.PI * (1 + g * g - 2 * g * clamp(cosAngle, -1, 1)) ** 1.5);
}

/** Local wavelength-dependent coefficients in m⁻¹. */
export function spectralCoefficients(state: OpticalAtmosphere, heightM: number, wavelengthNm: number, cloudDensity = 0): SpectralCoefficients {
  if (!Number.isFinite(wavelengthNm) || wavelengthNm <= 0 || !Number.isFinite(heightM) ||
      !Number.isFinite(cloudDensity) || cloudDensity < 0) throw new RangeError("Invalid spectral sample.");
  const h = Math.max(0, heightM), ratio = 550 / wavelengthNm;
  const rayleigh = state.profile.rayleighOpticalDepth550 * state.profile.pressureRatio * ratio ** 4 /
    state.molecularScaleHeightM * Math.exp(-h / state.molecularScaleHeightM);
  const aerosol = state.profile.aerosolOpticalDepth550 * ratio ** state.profile.angstromExponent /
    state.aerosolScaleHeightM * Math.exp(-h / state.aerosolScaleHeightM);
  const gas = state.profile.greyOpticalDepth / state.molecularScaleHeightM * Math.exp(-h / state.molecularScaleHeightM);
  const cloud = cloudDensity;
  const scattering = rayleigh + aerosol * state.aerosolSingleScatteringAlbedo + cloud * 0.999;
  const extinction = rayleigh + aerosol + gas + cloud;
  return { rayleigh, aerosol, cloud, extinction, scattering, absorption: Math.max(0, extinction - scattering) };
}

export function mixturePhase(state: OpticalAtmosphere, coefficients: SpectralCoefficients, cosAngle: number): number {
  if (coefficients.scattering <= 0) return 1 / (4 * Math.PI);
  return (coefficients.rayleigh * rayleighPhase(cosAngle) +
    coefficients.aerosol * state.aerosolSingleScatteringAlbedo * henyeyGreensteinPhase(cosAngle, state.aerosolAsymmetry) +
    coefficients.cloud * 0.999 * henyeyGreensteinPhase(cosAngle, 0.85)) / coefficients.scattering;
}

/** Homogeneous-column single-scattering RTE quadrature, shared convention with GPU.
 * Input is source irradiance (W/m²/nm); output is radiance (W/m²/sr/nm). */
export function singleScattering(state: OpticalAtmosphere, viewAltitude: number, sourceAltitude: number,
  cosAngle: number, wavelengthNm: number, sourceIrradiance: number): number {
  if (sourceIrradiance < 0 || !Number.isFinite(sourceIrradiance)) throw new RangeError("Irradiance must be finite and nonnegative.");
  if (sourceAltitude < 0 || viewAltitude < 0) return 0;
  const viewMass = kastenYoungAirmass(viewAltitude), sourceMass = kastenYoungAirmass(sourceAltitude);
  const ratio = 550 / wavelengthNm;
  const rayleigh = state.profile.rayleighOpticalDepth550 * state.profile.pressureRatio * ratio ** 4;
  const aerosol = state.profile.aerosolOpticalDepth550 * ratio ** state.profile.angstromExponent;
  const tau = rayleigh + aerosol + state.profile.greyOpticalDepth;
  const weightedPhase = rayleigh * rayleighPhase(cosAngle) + aerosol * state.aerosolSingleScatteringAlbedo *
    henyeyGreensteinPhase(cosAngle, state.aerosolAsymmetry);
  // Analytic integral avoids cancellation when the source and view have equal air mass.
  const a = tau * viewMass, b = tau * sourceMass;
  const integral = Math.abs(a - b) < 1e-5 ? Math.exp(-(a + b) / 2) :
    (Math.exp(-b) - Math.exp(-a)) / (a - b);
  return sourceIrradiance * weightedPhase * viewMass * integral;
}

/** Two-stream transport closure: diffuse transmitted energy cannot exceed the
 * portion removed from the direct beam. This is not a full 3D multiple-scatter solve. */
export function cloudDiffuseFraction(tau: number, albedo = 0.999, g = 0.85): number {
  if (![tau, albedo, g].every(Number.isFinite) || tau < 0 || albedo < 0 || albedo > 1 || Math.abs(g) >= 1)
    throw new RangeError("Invalid cloud optical properties.");
  const transport = Math.exp(-Math.sqrt(3 * (1 - albedo) * (1 - albedo * g)) * tau);
  return clamp((transport - Math.exp(-tau)) * albedo, 0, 1 - Math.exp(-tau));
}

export interface DisplayProfile {
  peakLuminance: number;
  blackLuminance: number;
  ambientLuminance: number;
  transfer: "srgb";
  primaries: "srgb";
  glareCompensation: boolean;
  calibrated: boolean;
}
export const DEFAULT_DISPLAY_PROFILE: DisplayProfile = {
  peakLuminance: 200, blackLuminance: 0.1, ambientLuminance: 0.03,
  transfer: "srgb", primaries: "srgb", glareCompensation: true, calibrated: false,
};
export function validDisplayProfile(value: DisplayProfile): boolean {
  return !!value && Number.isFinite(value.peakLuminance) && value.peakLuminance >= 40 && value.peakLuminance <= 10000 &&
    Number.isFinite(value.blackLuminance) && value.blackLuminance >= 0 && value.blackLuminance < value.peakLuminance &&
    Number.isFinite(value.ambientLuminance) && value.ambientLuminance >= 0 && value.ambientLuminance <= 1000 &&
    value.transfer === "srgb" && value.primaries === "srgb" && typeof value.glareCompensation === "boolean" &&
    typeof value.calibrated === "boolean";
}
export function adaptationStep(previous: number, target: number, deltaSeconds: number): number {
  if (![previous, target, deltaSeconds].every(Number.isFinite) || previous < 0 || target < 0 || deltaSeconds < 0)
    throw new RangeError("Invalid visual adaptation state.");
  const tau = target > previous ? 0.4 : 8;
  return Math.exp(Math.log(Math.max(1e-8, previous)) +
    (Math.log(Math.max(1e-8, target)) - Math.log(Math.max(1e-8, previous))) * -Math.expm1(-deltaSeconds / tau));
}
/** RGB approximation to scotopic response; spectral integration is available below. */
export function scotopicLuminance(rgb: LinearRgb): number {
  return Math.max(0, -0.702 * rgb[0] + 1.039 * rgb[1] + 0.433 * rgb[2]);
}

const fract = (n: number) => n - Math.floor(n);
const smooth = (a: number, b: number, v: number) => {
  const x = clamp((v - a) / (b - a), 0, 1); return x * x * (3 - 2 * x);
};
function cloudHash(x: number, y: number, z: number): number {
  const p = [x, y, z].map(n => fract(((n % 128 + 128) % 128) * 0.1031));
  const d = p[0]! * (p[1]! + 33.33) + p[1]! * (p[2]! + 33.33) + p[2]! * (p[0]! + 33.33);
  return fract((p[0]! + p[1]! + 2 * d) * (p[2]! + d));
}
function cloudNoise(x: number, y: number, z: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const f = [x, y, z].map(n => { const t = fract(n); return t * t * (3 - 2 * t); });
  let result = 0;
  for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) for (let c = 0; c < 2; c++)
    result += cloudHash(ix + a, iy + b, iz + c) * (a ? f[0]! : 1 - f[0]!) * (b ? f[1]! : 1 - f[1]!) * (c ? f[2]! : 1 - f[2]!);
  return result;
}
/** Same three-sample spherical cloud-column quadrature as transport.glsl. */
export function cloudColumnDepth(state: OpticalAtmosphere, direction: readonly [number, number, number], epochMs: number): number {
  const mu = Math.max(0, direction[1]), r = 6371000;
  const shell = (h: number) => h * (2 * r + h) / (Math.sqrt((r * mu) ** 2 + h * (2 * r + h)) + r * mu);
  const seconds = (epochMs - (state.sourceTime ?? epochMs)) / 1000;
  let depth = 0;
  state.clouds.forEach((layer, i) => {
    if (layer.cover <= 0) return;
    const lo = shell(layer.baseM), hi = shell(layer.baseM + layer.thicknessM), scale = 1200 + i * 2000;
    const threshold = clamp(0.5 + 0.17 * Math.log(Math.max(0.001, 1 - layer.cover) / Math.max(0.001, layer.cover)), 0, 1);
    let density = 0;
    for (let step = 0; step < 3; step++) {
      const f = (step + 0.5) / 3, distance = lo + (hi - lo) * f;
      const n = cloudNoise((direction[0] * distance - state.windEastMs * seconds) / scale,
        (direction[2] * distance + state.windNorthMs * seconds) / scale, f * 1.5 + i * 19);
      density += (layer.cover > 0.999 ? 1 : smooth(threshold - 0.07, threshold + 0.07, n)) * Math.sin(f * Math.PI) * 1.5;
    }
    depth += layer.opticalDepth * density / 3 * (hi - lo) / layer.thicknessM;
  });
  return Math.min(80, depth);
}
export function directTransmission(state: OpticalAtmosphere, direction: readonly [number, number, number], epochMs: number): [number, number, number] {
  if (direction[1] < 0) return [0, 0, 0];
  const air = kastenYoungAirmass(Math.asin(clamp(direction[1], 0, 1)) * 180 / Math.PI);
  const cloud = cloudColumnDepth(state, direction, epochMs);
  return [620, 550, 450].map(w => Math.exp(-air * (state.profile.rayleighOpticalDepth550 * state.profile.pressureRatio * (550 / w) ** 4 +
    state.profile.aerosolOpticalDepth550 * (550 / w) ** state.profile.angstromExponent + state.profile.greyOpticalDepth) - cloud)) as [number, number, number];
}
