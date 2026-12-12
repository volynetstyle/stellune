// Spectral reflectance of a photographed surface from its linear-sRGB albedo (r, g, b):
//   R(λ) = r·B_r(λ) + g·B_g(λ) + b·B_b(λ),  B_r + B_g + B_b = 1 at every band,  0 ≤ B_c ≤ 1.
// A grey albedo is a flat spectrum, and every albedo in [0, 1]³ is a physical reflectance. Two logistic edges, σ_b at
// 489.6 nm (9.3 nm wide) and σ_r at 590.8 nm (4.0 nm), give B_b = 1 − σ_b, B_g = σ_b(1 − σ_r) and B_r = σ_b·σ_r. They
// are fitted so that each B_c lit by D65 (stood in for by a 6504 K Planck spectrum) and seen through the CIE 1931
// observer is the sRGB primary c to within 0.021 in every channel (tests/reflectance.test.ts).
import { BAND_CENTRE_NM } from './spectralData.ts';

const logistic = (x: number) => 1 / (1 + Math.exp(-x));
const blueEdge = BAND_CENTRE_NM.map((l) => logistic((l - 489.62) / 9.28));
const redEdge = BAND_CENTRE_NM.map((l) => logistic((l - 590.75) / 3.96));
export const REFLECTANCE_BLUE: readonly number[] = blueEdge.map((s) => 1 - s);
export const REFLECTANCE_GREEN: readonly number[] = blueEdge.map((s, i) => s * (1 - redEdge[i]!));
export const REFLECTANCE_RED: readonly number[] = blueEdge.map((s, i) => s * redEdge[i]!);
