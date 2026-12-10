// Spectral irradiance of the sources at the top of the atmosphere, in the 16 bands. W m^-2 nm^-1.
import { BAND_CENTRE_NM, BAND_COUNT, CIE_Y, SOLAR_IRRADIANCE } from './spectralData.ts';

export const V0_IRRADIANCE = 3.631e-11; // V = 0 at 550 nm (Bessell 1998)
export const S10_RADIANCE = 1.192e-11; // one V = 10 star per square degree, W m^-2 sr^-1 nm^-1
const CIE_Y_SUM = CIE_Y.reduce((a, b) => a + b, 0);
const yWeighted = (s: readonly number[]) => s.reduce((sum, v, i) => sum + v * CIE_Y[i]!, 0) / CIE_Y_SUM;

export const solarIrradiance = (distanceAu: number) => SOLAR_IRRADIANCE.map((v) => v / (distanceAu * distanceAu));

/** Eddington–Barbier limb darkening in a grey atmosphere: I(μ)/I(1), Teff = 5772 K. */
export function limbDarkening(lambdaNm: number, mu: number) {
  const k = 14387768.8 / (lambdaNm * 5772);
  const x = (t: number) => k / (0.75 * (t + 2 / 3)) ** 0.25;
  return Math.expm1(x(1)) / Math.expm1(x(Math.max(0, mu)));
}
/** Mean of I/I(1) over the projected disc, 2 ∫ I μ dμ, per band. */
export const solarLimbMean: readonly number[] = BAND_CENTRE_NM.map((lambda) => {
  let sum = 0;
  const n = 2048;
  for (let i = 0; i < n; i++) {
    const mu = (i + 0.5) / n;
    sum += limbDarkening(lambda, mu) * mu;
  }
  return (2 * sum) / n;
});

/** A reflected-sunlight spectrum with a colour slope, normalized to a V magnitude (ȳ-weighted). */
export function reflectedIrradiance(magnitude: number, slope: number): number[] {
  const shape = SOLAR_IRRADIANCE.map((v, i) => v * (BAND_CENTRE_NM[i]! / 550) ** slope);
  const scale = (V0_IRRADIANCE * 10 ** (-0.4 * magnitude)) / yWeighted(shape);
  return shape.map((v) => v * scale);
}
/** Spectral slope that turns the solar B−V (0.65) into a body's B−V: ΔB−V ≈ 0.242 · slope. */
export const slopeForColour = (bv: number) => (bv - 0.65) / 0.242;

/** Zodiacal light: scattered sunlight, slightly reddened; radiance of 1 S10(V). */
export const zodiacalPerS10: readonly number[] = (() => {
  const shape = SOLAR_IRRADIANCE.map((v, i) => v * (BAND_CENTRE_NM[i]! / 550) ** 0.3);
  const scale = S10_RADIANCE / yWeighted(shape);
  return shape.map((v) => v * scale);
})();

/**
 * Night-sky airglow, zenith column radiance per band (W m^-2 sr^-1 nm^-1): OI 557.7 nm (250 R), Na D 589 nm
 * (50 R), OI 630 nm (100 R), OH Meinel bands in the deep red (≈ 1200 R in 690–780 nm) and the O2/NO
 * pseudo-continuum (≈ 0.8 R/Å). One rayleigh is 1e10/(4π) photons s^-1 m^-2 sr^-1. Typical solar-minimum values
 * (Leinert et al. 1998, §6); they give a zenith natural night sky near 21.9 mag/arcsec² in V.
 */
export const airglowZenith: readonly number[] = (() => {
  const h = 6.62607015e-34, c = 2.99792458e8;
  const radiance = (rayleigh: number, nm: number) => (rayleigh * 1e10 * h * c) / (nm * 1e-9) / (4 * Math.PI);
  const out = BAND_CENTRE_NM.map((nm) => radiance(8 * 25, nm) / 25); // continuum: 0.8 R/Å = 8 R/nm
  const line = (nm: number, rayleigh: number) => {
    const band = Math.min(BAND_COUNT - 1, Math.max(0, Math.floor((nm - 380) / 25)));
    out[band]! += radiance(rayleigh, nm) / 25;
  };
  line(557.7, 250);
  line(589.0, 50);
  line(630.0, 100);
  for (const nm of [697, 724, 741, 761, 772]) line(nm, 240);
  return out;
})();

/** Earth's spectral geometric albedo for earthshine: bluish (Rayleigh-scattering atmosphere), 0.367 at 550 nm. */
export const earthGeometricAlbedo = BAND_CENTRE_NM.map((nm) => 0.367 * (nm / 550) ** -0.6);

/**
 * Mean radiance of the natural night sky above the atmosphere, over the upper hemisphere: airglow with its van Rhijn
 * brightening (×1.6 averaged over the hemisphere), plus ~180 S10 of zodiacal light and integrated starlight. It
 * lights the lower air, which scatters it back: what keeps the natural horizon from going black.
 */
export const nightDiffuse: readonly number[] = airglowZenith.map((a, b) => 1.6 * a + 180 * zodiacalPerS10[b]!);
