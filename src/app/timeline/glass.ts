// The time bar is glass, and what lies under it may be a night or a noon. It is as dense as its text needs over the
// picture of the moment, and no denser: at night the CSS alone decides (timeline.css).
import { BACKDROP_HEIGHT, BACKDROP_WIDTH, measureInto } from '../../render/backdrop.ts';
import type { RenderState } from '../../render/frame.ts';
import { encode, linear } from '../sky/tint.ts';
import { ACCENT } from './compass.ts';

const hex = (colour: string, i: number) => linear(parseInt(colour.slice(1 + 2 * i, 3 + 2 * i), 16) / 255);
const luminance = (colour: string) => 0.2126 * hex(colour, 0) + 0.7152 * hex(colour, 1) + 0.0722 * hex(colour, 2);

/** Encoded luma of the glass itself: #090c10. */
export const GLASS = encode(luminance('#090c10'));
/** The darkest of what is written on it, the needle and the side of the horizon, and the contrast of text (WCAG 2). */
export const INK = encode(luminance(ACCENT)),
  TARGET = 4.5;
/** The brightest ground on which that ink reads. */
const GROUND = encode((linear(INK) + 0.05) / TARGET - 0.05);
/** Smaller changes than this are not worth another style. */
const STEP = 1 / 50;

/** The least density of the glass at which its text reads over a sky of encoded luma `sky`; 0 where it needs none. */
export function density(sky: number) {
  const needed = sky > GROUND ? (sky - GROUND) / (sky - GLASS) : 0;
  return Math.ceil(needed / STEP - 1e-9) * STEP;
}

export class Glass {
  private version = 0;
  private shown = 0;
  private readonly sky: [number, number] = [0, 0];

  constructor(private readonly bar: HTMLElement) {}

  /** Looks under the bar whenever the picture has been read again: at most twice a second. */
  draw({ backdrop, surface }: RenderState) {
    if (this.version === backdrop.version) return;
    this.version = backdrop.version;
    const { left, top, right, bottom } = this.bar.getBoundingClientRect(),
      x = BACKDROP_WIDTH / surface.cssWidth,
      y = BACKDROP_HEIGHT / surface.cssHeight;
    // Drawn down under a card it has nothing behind it, and stays as it was.
    if (!measureInto(this.sky, backdrop.cells, left * x, top * y, right * x, bottom * y)) return;
    // One deviation above the mean, as under a name (src/app/sky/labels.ts).
    const now = density(Math.min(1, this.sky[0] + this.sky[1]));
    if (now === this.shown) return;
    this.shown = now;
    this.bar.style.setProperty('--glass', now.toFixed(2));
  }
}
