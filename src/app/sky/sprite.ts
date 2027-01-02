// How a name is written on a canvas, and a canvas as small as one name, for an object that goes its own way (movers.ts). The
// browser lays it over the picture, and the large canvas with all the other names stays as it was drawn.

/** A name as it is written now. */
export interface Written {
  readonly text: string;
  font: string;
  colour: string;
  alpha: number;
  /** The strength of the dark edge around the letters. */
  halo: number;
}

/** The state of a canvas that names are written on. A change of its size undoes it. */
export function readyToWrite(ctx: CanvasRenderingContext2D) {
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.direction = 'ltr';
  ctx.lineJoin = 'round';
}

/** Writes a name around a pixel, in the font that is set. `ratio`: pixels of the canvas in a CSS pixel. */
export function write(
  ctx: CanvasRenderingContext2D,
  { text, colour, alpha, halo }: Written,
  x: number,
  y: number,
  ratio: number,
) {
  if (halo > 0.02) {
    ctx.globalAlpha = halo;
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 2 * ratio;
    ctx.strokeText(text, x, y);
  }
  ctx.globalAlpha = alpha;
  ctx.fillStyle = colour;
  ctx.fillText(text, x, y);
}

/** Room around the box of a name for its dark edge and for what hangs below the line, CSS pixels. */
const ROOM = 3;

export class Sprite {
  private readonly canvas = document.createElement('canvas');
  private readonly ctx = this.canvas.getContext('2d')!;
  private readonly last = { x: NaN, y: NaN, font: '', colour: '', alpha: NaN, halo: NaN };

  constructor(over: HTMLCanvasElement) {
    this.canvas.className = 'moving-name';
    this.canvas.setAttribute('aria-hidden', 'true');
    over.after(this.canvas);
  }

  /** The name with its middle at a pixel of the large canvas, in a box of so many CSS pixels to each side. */
  draw(name: Written, x: number, y: number, halfWidth: number, halfHeight: number, ratio: number) {
    const { canvas, ctx, last } = this,
      { font, colour, alpha, halo } = name;
    const width = 2 * Math.ceil((halfWidth + ROOM) * ratio),
      height = 2 * Math.ceil((halfHeight + ROOM) * ratio);
    const fits = canvas.width === width && canvas.height === height && last.font === font,
      there = last.x === x && last.y === y && last.colour === colour && last.alpha === alpha && last.halo === halo;
    if (canvas.hidden) canvas.hidden = false;
    else if (fits && there) return;
    if (fits) ctx.clearRect(0, 0, width, height);
    else {
      canvas.width = width;
      canvas.height = height;
      canvas.style.width = `${width / ratio}px`;
      canvas.style.height = `${height / ratio}px`;
      readyToWrite(ctx);
      ctx.font = font;
    }
    // It lies on whole pixels of the picture, and what is left of its place is in the writing: a name is as sharp as the others.
    const left = Math.round(x) - width / 2,
      top = Math.round(y) - height / 2;
    write(ctx, name, x - left, y - top, ratio);
    canvas.style.transform = `translate(${left / ratio}px, ${top / ratio}px)`;
    last.x = x;
    last.y = y;
    last.font = font;
    last.colour = colour;
    last.alpha = alpha;
    last.halo = halo;
  }

  hide() {
    this.canvas.hidden = true;
  }
  remove() {
    this.canvas.remove();
  }
}
