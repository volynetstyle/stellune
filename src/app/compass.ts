// The direction of the view as a second tape, under the time: the sides of the horizon move as a whole under the
// needle, the way the sky does when the view turns. In use it is a quiet grid, told apart by size and lightness, and
// the needle reads where the view looks, or in a zoom how wide it is. At rest only the nearest side is left there.

/** CSS pixels in a degree: about three sides of the horizon are in sight. */
export const DEGREE = 2;
/** Degrees between dots: each side of the horizon is the fifth. */
export const STEP = 9;
const SIDES = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;
const INK = '#dbe3ee';
/** As the needle of the time (tape.ts): where the view is now is the one accent. */
export const ACCENT = '#c98f57';

type Side = (typeof SIDES)[number];
const around = (n: number, of: number) => ((n % of) + of) % of;

/** The first mark no more than `reach` degrees to the left of an azimuth. Mark i is at i · STEP degrees, around and around. */
export const firstMark = (azimuth: number, reach: number) => Math.ceil((azimuth - reach) / STEP);
/** The side of the horizon a mark names, if it does. */
export const sideOf = (mark: number): Side | undefined => (mark % 5 === 0 ? SIDES[around(mark / 5, 8)] : undefined);
/** The side of the horizon nearest to an azimuth. */
export const nearest = (azimuth: number): Side => SIDES[around(Math.round(azimuth / 45), 8)]!;
/** An azimuth in whole degrees, 0° to 359°. */
export const degrees = (azimuth: number) => `${around(Math.round(azimuth), 360)}°`;

/** An elevation in whole degrees, with its sign. */
export function height(elevation: number) {
  const whole = Math.round(elevation);
  return `${whole > 0 ? '+' : whole < 0 ? '−' : ''}${Math.abs(whole)}°`;
}
/** A field of view in degrees: whole ones, and two figures of a narrower one. */
export function field(fov: number) {
  const figures = Number(fov.toPrecision(2));
  return `${figures >= 10 ? Math.round(fov) : figures.toFixed(1 - Math.floor(Math.log10(figures)))}°`;
}

/** Where the view looks and how wide it is, degrees. */
export interface Looking {
  azimuth: number;
  elevation: number;
  fov: number;
}

const clamp = (v: number) => Math.max(0, Math.min(1, v));
function dot(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, 2 * Math.PI);
  ctx.fill();
}

/**
 * Draws it about `middle`, the dots at `y` and the names under them, `level` of it, and `zoom` of the field of view;
 * `ratio` is canvas pixels per CSS pixel.
 */
export function drawCompass(
  ctx: CanvasRenderingContext2D,
  { azimuth, elevation, fov }: Looking,
  level: number,
  zoom: number,
  middle: number,
  y: number,
  ratio: number,
) {
  const scale = DEGREE * ratio,
    foot = y + 14 * ratio;
  ctx.font = `500 ${11 * ratio}px system-ui, sans-serif`;
  ctx.fillStyle = INK;
  const width = zoom > 0 ? `FOV ${field(fov)}` : '';
  if (level > 0) {
    const direction = `${degrees(azimuth)} · ${height(elevation)}`,
      reach = middle / scale + 10;
    // A name makes room for what the needle reads.
    const room = ctx.measureText(zoom > 0.5 ? width : direction).width / 2 + 12 * ratio;
    for (let i = firstMark(azimuth, reach); i * STEP <= azimuth + reach; i++) {
      const offset = i * STEP - azimuth,
        side = sideOf(i);
      // Faint towards the ends, as the time above it. Not on whole pixels: a slow turn is smooth as well.
      const alpha = level * Math.min(1, 3 * (1 - Math.abs(offset * scale) / middle));
      if (alpha <= 0) continue;
      const x = middle + offset * scale,
        cardinal = side?.length === 1;
      ctx.globalAlpha = alpha * (cardinal ? 0.6 : side ? 0.48 : 0.3);
      dot(ctx, x, y, (cardinal ? 2.5 : side ? 2 : 1) * ratio);
      if (!side) continue;
      ctx.globalAlpha = alpha * (cardinal ? 0.66 : 0.55) * clamp((Math.abs(offset * scale) - room) / (10 * ratio));
      ctx.fillText(side, x, foot);
    }
    ctx.globalAlpha = 0.75 * level * (1 - zoom);
    ctx.fillText(direction, middle, foot);
  }
  if (zoom > 0) {
    ctx.globalAlpha = 0.75 * zoom;
    ctx.fillText(width, middle, foot);
  }
  ctx.fillStyle = ACCENT;
  ctx.globalAlpha = 1;
  dot(ctx, middle, y, 2.5 * ratio);
  ctx.globalAlpha = (1 - level) * (1 - zoom);
  if (level < 1) ctx.fillText(nearest(azimuth), middle, foot);
  ctx.globalAlpha = 1;
}
