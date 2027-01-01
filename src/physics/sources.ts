// Spectral irradiance of the sources at the top of the atmosphere, in the 16 bands. W m^-2 nm^-1.
import type { PlanetName } from '../astro/bodies.ts';
import { PLANET_PHASE_COLOUR, PLANET_REFLECTANCE } from './planetData.ts';
import { BAND_CENTRE_NM, BAND_COUNT, BAND_WIDTH_NM, CIE_Y, SOLAR_IRRADIANCE } from './spectralData.ts';

export const V0_IRRADIANCE = 3.631e-11; // V = 0 at 550 nm (Bessell 1998)
export const S10_RADIANCE = 1.192e-11; // one V = 10 star per square degree, W m^-2 sr^-1 nm^-1
const CIE_Y_SUM = CIE_Y.reduce((a, b) => a + b, 0);
const yWeighted = (s: readonly number[]) => s.reduce((sum, v, i) => sum + v * CIE_Y[i]!, 0) / CIE_Y_SUM;

export const solarIrradiance = (distanceAu: number) => solarIrradianceInto(new Array<number>(BAND_COUNT), distanceAu);
export function solarIrradianceInto<T extends { [band: number]: number }>(out: T, distanceAu: number): T {
  for (let b = 0; b < BAND_COUNT; b++) out[b] = SOLAR_IRRADIANCE[b]! / (distanceAu * distanceAu);
  return out;
}

/** Eddington–Barbier limb darkening in a grey atmosphere: I(μ)/I(1), for the Sun unless another Teff is given. */
export function limbDarkening(lambdaNm: number, mu: number, teff = 5772) {
  const k = 14387768.8 / (lambdaNm * teff);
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

/** Solar template with a colour slope, before normalization. */
export function tiltedSolar(slope: number) {
  return SOLAR_IRRADIANCE.map((v, i) => v * (BAND_CENTRE_NM[i]! / 550) ** slope);
}

/** Scale any spectral shape to the requested V magnitude (ȳ-weighted). */
export function normalizeSpectrumToV(shape: readonly number[], magnitude: number): number[] {
  const y = yWeighted(shape);
  if (shape.length !== BAND_COUNT || !(y > 0) || !Number.isFinite(y) || shape.some((v) => v < 0))
    throw new RangeError('Expected a non-negative spectrum with positive V flux');
  const scale = (V0_IRRADIANCE * 10 ** (-0.4 * magnitude)) / y;
  return shape.map((v) => v * scale);
}
const fullPhase = (planet: PlanetName) =>
  normalizeSpectrumToV(
    SOLAR_IRRADIANCE.map((v, b) => v * PLANET_REFLECTANCE[planet][b]!),
    0,
  );
const FULL_PHASE = Object.fromEntries(
  (Object.keys(PLANET_REFLECTANCE) as PlanetName[]).map((planet) => [planet, fullPhase(planet)]),
) as Record<PlanetName, number[]>;
/**
 * Sunlight reflected by a planet of this magnitude V, written to `out`. Its measured reflectance (planetData.ts) sets the
 * colour, with its measured change over the phase angle (degrees) where there is one, and nothing else does.
 */
export function planetIrradianceInto<T extends { [band: number]: number }>(
  out: T,
  planet: PlanetName,
  phase: number,
  magnitude: number,
): T {
  const full = FULL_PHASE[planet],
    colour = PLANET_PHASE_COLOUR[planet];
  let gain = 10 ** (-0.4 * magnitude);
  if (!colour) {
    for (let b = 0; b < BAND_COUNT; b++) out[b] = full[b]! * gain;
    return out;
  }
  const a = Math.min(phase, colour.limit);
  let y = 0;
  for (let b = 0; b < BAND_COUNT; b++) {
    const c = colour.bands[b]!;
    let m = 0;
    for (let k = c.length - 1; k >= 0; k--) m = (m + c[k]!) * a;
    out[b] = full[b]! * 10 ** (-0.4 * m);
    y += out[b]! * CIE_Y[b]!;
  }
  // The magnitude is that of the whole disc at this phase: the colour may not change it.
  gain *= (V0_IRRADIANCE * CIE_Y_SUM) / y;
  for (let b = 0; b < BAND_COUNT; b++) out[b]! *= gain;
  return out;
}
/** The same for V = 0. */
export const planetSpectrumV0 = (planet: PlanetName, phase = 0) =>
  planetIrradianceInto(new Array<number>(BAND_COUNT), planet, phase, 0);

// Leinert et al. (1998), A&AS 127, table 16. Zodiacal brightness in S10 at 500 nm.
// Rows: |λ−λ☉| 0…45° every 5°, then every 15° to 180°. Columns: |β| 0…30° every 5°, then 45°,60°,75°.
// Zero marks the solar vicinity outside the table. The ecliptic pole is 60 S10 at all longitudes.
const ZODIACAL = [
  [0, 0, 0, 2450, 1260, 770, 500, 215, 117, 78],
  [0, 0, 0, 2300, 1200, 740, 490, 212, 117, 78],
  [0, 0, 3700, 1930, 1070, 675, 460, 206, 116, 78],
  [9000, 5300, 2690, 1450, 870, 590, 410, 196, 114, 78],
  [5000, 3500, 1880, 1100, 710, 495, 355, 185, 110, 77],
  [3000, 2210, 1350, 860, 585, 425, 320, 174, 106, 76],
  [1940, 1460, 955, 660, 480, 365, 285, 162, 102, 74],
  [1290, 990, 710, 530, 400, 310, 250, 151, 98, 73],
  [925, 735, 545, 415, 325, 264, 220, 140, 94, 72],
  [710, 570, 435, 345, 278, 228, 195, 130, 91, 70],
  [395, 345, 275, 228, 190, 163, 143, 105, 81, 67],
  [264, 248, 210, 177, 153, 134, 118, 91, 73, 64],
  [202, 196, 176, 151, 130, 115, 103, 81, 67, 62],
  [166, 164, 154, 133, 117, 104, 93, 75, 64, 60],
  [147, 145, 138, 120, 108, 98, 88, 70, 60, 58],
  [140, 139, 130, 115, 105, 95, 86, 70, 60, 57],
  [140, 139, 129, 116, 107, 99, 91, 75, 62, 56],
  [153, 150, 140, 129, 118, 110, 102, 81, 64, 56],
  [180, 166, 152, 139, 127, 116, 105, 82, 65, 56],
];
export const zodiacalLogS10 = ZODIACAL.flatMap((row, i) =>
  [...row, 60].map((s, j) => {
    if (s) return Math.log2(s);
    // Continue the inner power law only inside the unsampled region, capped at 2°.
    return Math.log2(9000 * (15 / Math.max(2, 5 * Math.hypot(i, j))) ** 1.75);
  }),
);

/** Zodiacal light: scattered sunlight, slightly reddened; radiance of 1 S10(V). */
export const zodiacalPerS10: readonly number[] = (() => {
  const shape = tiltedSolar(0.3);
  const scale = S10_RADIANCE / yWeighted(shape);
  return shape.map((v) => v * scale);
})();

// Leinert et al. (1998), table 13. Separate the upper red oxygen lines from the mesospheric
// continuum and green line. One rayleigh is 1e10/(4π) photons s⁻¹ m⁻² sr⁻¹.
const radiance = (rayleigh: number, nm: number) =>
  (rayleigh * 1e10 * 6.62607015e-34 * 299792458) / (nm * 1e-9 * 4 * Math.PI);

/** Line list in nm and Rayleighs → mean spectral radiance in each band. */
export function emissionLines(lines: readonly [number, number][]) {
  const spectrum = Array<number>(BAND_COUNT).fill(0);
  const start = BAND_CENTRE_NM[0]! - BAND_WIDTH_NM / 2;
  for (const [nm, rayleigh] of lines) {
    const band = Math.floor((nm - start) / BAND_WIDTH_NM);
    if (band >= 0 && band < BAND_COUNT) spectrum[band]! += radiance(rayleigh, nm) / BAND_WIDTH_NM;
  }
  return spectrum;
}

export const upperAirglow = emissionLines([
  [630, 60],
  [636.4, 20],
  [656.3, 5],
]);
const lowerLines = emissionLines([
  [557.7, 250],
  [589, 50],
  [697, 240],
  [724, 240],
  [741, 240],
  [761, 240],
  [772, 240],
]);
export const lowerAirglow = BAND_CENTRE_NM.map((nm, i) => {
  const start = nm - BAND_WIDTH_NM / 2;
  // 0.8 R/Å in the Herzberg bands below 400 nm, 0.3 R/Å at 400–700 nm.
  const uv = Math.max(0, 400 - start);
  const visible = Math.max(0, Math.min(700, start + BAND_WIDTH_NM) - Math.max(400, start));
  return lowerLines[i]! + radiance(8 * uv + 3 * visible, nm) / BAND_WIDTH_NM;
});
export const airglowZenith = lowerAirglow.map((v, i) => v + upperAirglow[i]!);

/**
 * The Earth's geometric albedo per band. Robinson (2025, arXiv:2507.22258) fitted 531 nights of earthshine and the
 * pictures of DSCOVR, EPOXI, Galileo and LCROSS: 0.277, 0.226 and 0.221 (±0.004) at 400–500, 500–600 and 600–700 nm.
 * Here a grey part and a λ⁻⁴ part of the air, by least squares over the three: 0.7 %, 3.0 % and 2.2 % from them. The
 * level is that of his phase law, 0.23 over 400–700 nm against 0.242 for the three (earthshine.ts earthPhase).
 * The 0.367 of Allen's tables, used here before, is Danjon's of 1928, drawn on past his last phase angle.
 */
export const earthGeometricAlbedo = BAND_CENTRE_NM.map((nm) => (0.23 / 0.242) * (0.1991 + 0.0327 * (nm / 550) ** -4));

// Hemispheric mean of the van Rhijn factor 1/√(1 − k² sin² θ), k = R/(R+h).
function meanVanRhijn(heightKm: number) {
  const k = 6371 / (6371 + heightKm);
  return Math.atanh(k) / k;
}
const lowerMean = meanVanRhijn(90),
  upperMean = meanVanRhijn(275);
/** Diffuse light incident on the atmosphere, including ~180 S10 of starlight and zodiacal light. */
export const nightDiffuse = lowerAirglow.map(
  (v, i) => lowerMean * v + upperMean * upperAirglow[i]! + 180 * zodiacalPerS10[i]!,
);
