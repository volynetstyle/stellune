// Scalar functions that physics, rendering and the interface share.

/** To 0…1. */
export const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
/** 0 to 1 with no slope at either end, as smoothstep(0, 1, x) in WGSL. */
export const smooth = (x: number) => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};
/** smoothstep(a, b, x). */
export const ramp = (a: number, b: number, x: number) => smooth((x - a) / (b - a));
