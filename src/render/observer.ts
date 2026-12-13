// Calibration of the observer's display mapping: parameters to calibrate, read by display.wgsl and adapt.wgsl.
// The semantic contract (spec/semantics.ts, eye.colour) fixes the invariants of the mapping, not these values.

export interface ObserverCalibration {
  /**
   * Chromaticity x, y given to what the cones no longer carry (rod vision). The default is the blue shift of
   * Jensen et al. (2001), a convention of painters and film (Thompson, Shirley & Ferwerda 2002), not a measurement.
   */
  readonly scotopicWhite: readonly [number, number];
  /**
   * Photopic luminance of a stimulus (cd/m²) at which the cones keep half its chroma, for warm (red–yellow) and
   * cool (green–blue) hues. Provisional, after Shin, Yaguchi & Shioiri (2004): their chips lose chroma below about
   * 0.1 lx (reds, yellows) and 1 lx (greens, blues), about 0.01 and 0.1 cd/m² at a reflectance of 0.3.
   */
  readonly coneHalf: readonly [number, number];
}

export const DEFAULT_OBSERVER: ObserverCalibration = { scotopicWhite: [0.285, 0.3], coneHalf: [0.01, 0.1] };

/** `scotopic=x,y` and `cone=warm,cool` (cd/m²) override the defaults, for calibration. */
export function observerFrom(query: URLSearchParams, fallback = DEFAULT_OBSERVER): ObserverCalibration {
  const pair = (key: string, valid: (a: number, b: number) => boolean, otherwise: readonly [number, number]) => {
    const parts = query.get(key)?.split(',').map(Number);
    return parts?.length === 2 && valid(parts[0]!, parts[1]!) ? [parts[0]!, parts[1]!] as const : otherwise;
  };
  return {
    scotopicWhite: pair('scotopic', (x, y) => x > 0 && y > 0 && x + y < 1, fallback.scotopicWhite),
    coneHalf: pair('cone', (w, c) => w > 0 && c > 0 && Number.isFinite(w) && Number.isFinite(c), fallback.coneHalf),
  };
}
