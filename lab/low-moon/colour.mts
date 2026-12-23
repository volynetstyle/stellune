// Colours and the score of SWEEP.md, shared by surface.mts.
export const linear = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
/** Linear sRGB to XYZ. */
export const xyz = ([r, g, b]: number[]) => [
  0.4123908 * r! + 0.3575843 * g! + 0.1804808 * b!,
  0.212639 * r! + 0.7151687 * g! + 0.0721923 * b!,
  0.0193308 * r! + 0.1191948 * g! + 0.9505322 * b!,
];
/** CIE 1976 u′v′. */
export const uv = ([X, Y, Z]: number[]): [number, number] => {
  const d = X! + 15 * Y! + 3 * Z!;
  return [(4 * X!) / d, (9 * Y!) / d];
};
const D65 = uv([0.95047, 1, 1.08883]);
const seen = uv(xyz([69, 39, 102].map(linear)));
const length = Math.hypot(seen[0] - D65[0], seen[1] - D65[1]);
/** Along D65 → the Moon's middle in observed/panel.png. */
export const score = (c: readonly number[]) =>
  ((c[0]! - D65[0]) * (seen[0] - D65[0]) + (c[1]! - D65[1]) * (seen[1] - D65[1])) / length;
