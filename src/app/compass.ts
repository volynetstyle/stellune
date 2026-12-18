// The direction of the view as a second tape, under the time: the sides of the horizon move as a whole under the
// needle, the way the sky does when the view turns. In use it is a quiet grid, told apart by size and lightness, and
// the needle reads in degrees. At rest only the nearest side is left, under the needle.

/** CSS pixels in a degree: about three sides of the horizon are in sight. */
export const DEGREE = 2;
/** Degrees between dots: each side of the horizon is the fifth. */
const STEP = 9;
const SIDES = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;
const INK = '#dbe3ee';
/** As the needle of the time (tape.ts): where the view is now is the one accent. */
export const ACCENT = '#c98f57';

type Side = (typeof SIDES)[number];
const around = (n: number, of: number) => ((n % of) + of) % of;

/** The marks within `reach` degrees of an azimuth: how far to the right each is, degrees, and its side if it has one. */
export function* marks(azimuth: number, reach: number): Generator<{ offset: number; side?: Side }> {
  for (let i = Math.ceil((azimuth - reach) / STEP); i * STEP <= azimuth + reach; i++)
    yield { offset: i * STEP - azimuth, side: i % 5 === 0 ? SIDES[around(i / 5, 8)] : undefined };
}
/** The side of the horizon nearest to an azimuth. */
export const nearest = (azimuth: number): Side => SIDES[around(Math.round(azimuth / 45), 8)]!;
/** An azimuth in whole degrees, 0° to 359°. */
export const degrees = (azimuth: number) => `${around(Math.round(azimuth), 360)}°`;

const clamp = (v: number) => Math.max(0, Math.min(1, v));

/** Draws it about `middle`, the dots at `y` and the names under them, `level` of it; `ratio` is canvas pixels per CSS pixel. */
export function drawCompass(
  ctx: CanvasRenderingContext2D, azimuth: number, level: number, middle: number, y: number, ratio: number,
) {
  const scale = DEGREE * ratio, foot = y + 14 * ratio;
  const dot = (x: number, radius: number) => {
    ctx.beginPath();
    ctx.arc(x, y, radius * ratio, 0, 2 * Math.PI);
    ctx.fill();
  };
  ctx.font = `500 ${11 * ratio}px system-ui, sans-serif`;
  ctx.fillStyle = INK;
  if (level > 0) {
    for (const { offset, side } of marks(azimuth, middle / scale + 10)) {
      // Faint towards the ends, as the time above it. Not on whole pixels: a slow turn is smooth as well.
      const alpha = level * Math.min(1, 3 * (1 - Math.abs(offset * scale) / middle));
      if (alpha <= 0) continue;
      const x = middle + offset * scale, cardinal = side?.length === 1;
      ctx.globalAlpha = alpha * (cardinal ? 0.6 : side ? 0.48 : 0.3);
      dot(x, cardinal ? 2.5 : side ? 2 : 1);
      if (!side) continue;
      // A name makes room for the degrees.
      ctx.globalAlpha = alpha * (cardinal ? 0.66 : 0.55) * clamp((Math.abs(offset * DEGREE) - 24) / 10);
      ctx.fillText(side, x, foot);
    }
    ctx.globalAlpha = 0.75 * level;
    ctx.fillText(degrees(azimuth), middle, foot);
  }
  ctx.fillStyle = ACCENT;
  ctx.globalAlpha = 1;
  dot(middle, 2.5);
  ctx.globalAlpha = 1 - level;
  if (level < 1) ctx.fillText(nearest(azimuth), middle, foot);
  ctx.globalAlpha = 1;
}
