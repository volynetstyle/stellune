// The colour of a sky lit by another source than the Sun, from that of the same sky lit by the Sun: X, Y, Z and V′ of the
// one are a 4 × 4 matrix times those of the other. The skies are kept as those four numbers (src/render/shaders/
// skytable.wgsl), and the Moon differs from the Sun by a smooth factor per band, a slightly redder one, or a coppery one in
// the Earth's shadow. The four numbers do not say what the spectrum was, but the spectra of skies are of few kinds: light
// scattered by air or haze, then dimmed by air, haze and ozone on its way. The matrix is the best one for all of those.
//
// Exact for a source with the Sun's spectrum at any brightness. For the Moon, eclipsed or not, over a whole sky down to a
// Moon at −9°: Y within 0.3 %, V′ 0.7 %, colour 0.0035 in u′v′, and a third of that beside the night's own light.
import {
  BAND_CENTRE_NM,
  BAND_COUNT,
  CIE_V_SCOTOPIC,
  CIE_X,
  CIE_Y,
  CIE_Z,
  OZONE_CROSS_SECTION,
  RAYLEIGH_CROSS_SECTION,
  SOLAR_IRRADIANCE,
} from './spectralData.ts';

/** Of a radiance over the irradiance of the source, for the Sun at 1 AU: the weights of X, Y, Z (cd/m²) and V′ per band. */
export const SUNLIT: readonly (readonly number[])[] = [CIE_X, CIE_Y, CIE_Z, CIE_V_SCOTOPIC].map((w, k) =>
  w.map((v, b) => (k === 3 ? 1700 : 683) * v * SOLAR_IRRADIANCE[b]!),
);

/** Spectra of light from the sky over that of its source. */
function skySpectra(): Float64Array[] {
  const spectra: Float64Array[] = [];
  for (const power of [4.1, 1.3, 0])
    for (const air of [0, 0.5, 1, 2, 4, 8, 16, 32])
      for (const ozone of [0, 2, 6, 14])
        for (const haze of [0, 0.3, 1.2])
          spectra.push(
            Float64Array.from({ length: BAND_COUNT }, (_, b) => {
              const wave = BAND_CENTRE_NM[b]! / 550;
              // Vertical columns of air and of ozone (320 DU), and depths of haze in green light.
              const depth =
                (0.098 * air * RAYLEIGH_CROSS_SECTION[b]!) / 4.5273e-31 +
                haze * wave ** -1.3 +
                ozone * 8.6e22 * OZONE_CROSS_SECTION[b]!;
              return wave ** -power * Math.exp(-depth);
            }),
          );
  return spectra;
}

/** The inverse of a symmetric 4 × 4 matrix. */
function inverse(m: readonly Float64Array[]): number[][] {
  const a = m.map((row, i) => [...row, ...[0, 1, 2, 3].map((j) => (i === j ? 1 : 0))]);
  for (let i = 0; i < 4; i++) {
    let pivot = i;
    for (let r = i; r < 4; r++) if (Math.abs(a[r]![i]!) > Math.abs(a[pivot]![i]!)) pivot = r;
    [a[i], a[pivot]] = [a[pivot]!, a[i]!];
    const by = a[i]![i]!;
    for (let c = 0; c < 8; c++) a[i]![c]! /= by;
    for (let r = 0; r < 4; r++) {
      if (r === i) continue;
      const f = a[r]![i]!;
      for (let c = 0; c < 8; c++) a[r]![c]! -= f * a[i]![c]!;
    }
  }
  return a.map((row) => row.slice(4));
}

/** Per band and entry of the matrix what a source's irradiance over the Sun's adds to it. */
const PER_BAND = /* @__PURE__ */ (() => {
  const spectra = skySpectra(),
    out = new Float64Array(BAND_COUNT * 16);
  for (let k = 0; k < 4; k++) {
    // Least squares of relative errors: Σ c cᵀ / c_k² and, per band, Σ c · x_b w_b / c_k².
    const square = Array.from({ length: 4 }, () => new Float64Array(4)),
      right = Array.from({ length: BAND_COUNT }, () => new Float64Array(4));
    for (const x of spectra) {
      const c = SUNLIT.map((w) => w.reduce((sum, v, b) => sum + v * x[b]!, 0)),
        weight = 1 / c[k]! ** 2;
      for (let i = 0; i < 4; i++) {
        for (let j = 0; j < 4; j++) square[i]![j]! += weight * c[i]! * c[j]!;
        for (let b = 0; b < BAND_COUNT; b++) right[b]![i]! += weight * c[i]! * SUNLIT[k]![b]! * x[b]!;
      }
    }
    const solved = inverse(square);
    for (let b = 0; b < BAND_COUNT; b++)
      for (let j = 0; j < 4; j++)
        out[16 * b + 4 * j + k] = solved[j]!.reduce((sum, v, i) => sum + v * right[b]![i]!, 0);
  }
  return out;
})();

/** The matrix, by columns as in WGSL, for a source of this irradiance (W m⁻² nm⁻¹) into `out` from `at`. */
export function relightInto(out: Float32Array | Float64Array, at: number, irradiance: ArrayLike<number>) {
  for (let i = 0; i < 16; i++) out[at + i] = 0;
  for (let b = 0; b < BAND_COUNT; b++) {
    const over = irradiance[b]! / SOLAR_IRRADIANCE[b]!;
    for (let i = 0; i < 16; i++) out[at + i]! += over * PER_BAND[16 * b + i]!;
  }
}
