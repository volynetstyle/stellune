// What checks/halo.mts expects of a frame, in Float64: the width of the seeing that turns the image without it into the
// one with it, and the luminance the eye adapts to. The next frames are drawn meanwhile (pool.ts).
import { adaptingLight } from './retina.ts';

/** Moffat's α of a profile with β = 3 and this full width at half maximum of 1. */
const ALPHA = 0.5 / Math.sqrt(2 ** (1 / 3) - 1);
/** The detector's narrowest profile, pixels. */
const DETECTOR = 1.6;

/** The width of the seeing in arcseconds, fitted at the `probes` of the image without seeing (`before`) and with it
 *  (`after`), both n × n and `scale` arcseconds a pixel. How far the two are apart then, and with the `expected` width. */
export function seeing(
  before: Float32Array,
  after: Float32Array,
  n: number,
  scale: number,
  probes: { x: number; y: number }[],
  expected: number,
) {
  const lit: number[] = [];
  for (let i = 0; i < n * n; i++) if (before[i]! > 0) lit.push(i % n, Math.floor(i / n), before[i]!);
  const light = Float64Array.from(lit);
  // Moffat β = 3 sampled at pixel centres, only fitted where the width spans several pixels.
  const predict = (fwhm: number) => {
    const a2 = ((ALPHA * fwhm) / scale) ** 2,
      peak = 2 / (Math.PI * a2);
    return probes.map((p) => {
      let s = 0;
      for (let i = 0; i < light.length; i += 3) {
        const dx = light[i]! - p.x,
          dy = light[i + 1]! - p.y,
          u = 1 + (dx * dx + dy * dy) / a2;
        s += (light[i + 2]! * peak) / (u * u * u);
      }
      return s;
    });
  };
  // The image without seeing already has the detector's narrowest profile, 1.6 pixels. The other one gets it here too:
  // then the two differ by the air's profile alone. (Widths of this profile do not add in squares: 3 % at 5 pixels.)
  const narrow = (ALPHA * DETECTOR) ** 2,
    AROUND = 40;
  const drawn = probes.map((p) => {
    let s = 0;
    for (let y = Math.max(0, p.y - AROUND); y <= Math.min(n - 1, p.y + AROUND); y++)
      for (let x = Math.max(0, p.x - AROUND); x <= Math.min(n - 1, p.x + AROUND); x++)
        s += (after[y * n + x]! * 2) / (Math.PI * narrow * (1 + ((x - p.x) ** 2 + (y - p.y) ** 2) / narrow) ** 3);
    return s;
  });
  // The width is in the shape alone: a small disc twinkles as a whole, and the wings may end outside the frame.
  const misfit = (fwhm: number) => {
    const model = predict(fwhm),
      gain = model.reduce((s, v, i) => s + v * drawn[i]!, 0) / model.reduce((s, v) => s + v * v, 0);
    return Math.sqrt(
      model.reduce((s, v, i) => s + (gain * v - drawn[i]!) ** 2, 0) / drawn.reduce((s, v) => s + v * v, 0),
    );
  };
  let lo = 0.5,
    hi = 12;
  for (let k = 0; k < 18; k++) {
    const a = lo + (hi - lo) * 0.382,
      b = lo + (hi - lo) * 0.618;
    if (misfit(a) < misfit(b)) hi = b;
    else lo = a;
  }
  const fitted = (lo + hi) / 2;
  return { fitted, misfit: misfit(fitted), misfitExpected: misfit(expected) };
}

/** The luminance that the eye adapts to before an image of n × n pixels, cd/m². */
export const adapted = (x: Float32Array, y: Float32Array, z: Float32Array, n: number) =>
  adaptingLight([Float64Array.from(x), Float64Array.from(y), Float64Array.from(z)], n)[1];
