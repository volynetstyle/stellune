// Where a name goes beside its object: the cheapest of a few places around it, in CSS pixels.
//
// Names are placed in order of importance, each around what is already there. A place costs what it takes from the
// picture: light and detail under the text, stars it would cover, nearness to the edge, distance from the object, and
// the change from where the name was. Covering another name or a body is no place at all. When every place costs too
// much the name is left out: an empty sky reads better than a crowded one.

/** The sectors around an object: E, NE, SE, W, NW, SW, N, S, and the middle, for a name of an area. */
export const SECTORS = 9;
const MIDDLE = 8;
const D = Math.SQRT1_2;
const UX = [1, D, D, -1, -D, -D, 0, 0, 0] as const;
const UY = [0, -D, D, 0, -D, D, -1, 1, 0] as const;
/** What is left of reading order when nothing else decides. */
const PRIOR = [0, 0.03, 0.05, 0.07, 0.1, 0.11, 0.14, 0.12, 0] as const;

/** A name gives way to a better place only when that is better by this much: places of near-equal cost never alternate. */
const KEEP = 0.18;
const SLIDE = 0.05,
  SLIDE_CHANGE = 0.07;
/** The second ring, for a name that finds no room beside its object. */
const RING = 12,
  RING_COST = 0.3;
const LIGHT = 0.9,
  DETAIL = 1.8;
const EDGE = 4,
  EDGE_REACH = 32,
  EDGE_COST = 0.5;
const GROUND_COST = 0.45;
/** The most a place may cost, and how much more a name already shown may cost before it goes. */
const LIMIT = 0.95,
  SHOWN = 0.25;

/** The free space between an object of this radius and its name. */
export const gap = (radius: number) => radius + 7 + Math.min(24, 0.08 * radius);

/** A name's place, kept from layout to layout, and the picture measured under each sector. */
export interface Spot {
  /** −1 while the name has no place. */
  sector: number;
  ring: number;
  /** −1, 0 or 1: along the sector. */
  slide: number;
  /** Half the size of the text with its padding. */
  halfWidth: number;
  halfHeight: number;
  /** Mean and deviation of the display's encoded luma, 0…1, per sector, once measured. */
  measured: boolean;
  readonly mean: Float32Array;
  readonly deviation: Float32Array;
}
export const createSpot = (): Spot => ({
  sector: -1,
  ring: 0,
  slide: 0,
  halfWidth: 0,
  halfHeight: 0,
  measured: false,
  mean: new Float32Array(SECTORS),
  deviation: new Float32Array(SECTORS),
});

/** The centre of a name relative to its object. Sliding follows the tangent, so it never comes nearer to the disc. */
export function offsetInto(
  out: [number, number],
  s: Spot,
  radius: number,
  sector: number,
  ring: number,
  slide: number,
) {
  const ux = UX[sector]!,
    uy = UY[sector]!,
    g = gap(radius) + ring * RING;
  const along = slide * (uy === 0 ? Math.min(14, s.halfHeight + 6) : ux === 0 ? Math.min(20, 0.7 * s.halfWidth) : 10);
  out[0] = ux * g + Math.sign(ux) * s.halfWidth - uy * along;
  out[1] = uy * g + Math.sign(uy) * s.halfHeight + ux * along;
  return out;
}

export class Layout {
  private width = 0;
  private height = 0;
  /** Names placed so far: x0, y0, x1, y1. */
  private readonly boxes: number[] = [];
  private boxCount = 0;
  /** Objects: x, y, radius, the cost of covering them (Infinity: never). */
  private readonly discs: number[] = [];
  private discCount = 0;
  /** What stays when another layout is made over this one. */
  private keptBoxes = 0;
  private keptDiscs = 0;
  private readonly at: [number, number] = [0, 0];

  /** `ground`: whether a point of the image shows something other than sky. */
  constructor(private readonly ground: (x: number, y: number) => boolean = () => false) {}

  begin(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.boxCount = this.discCount = 0;
  }
  /** All that was placed so far stays for over(). */
  keep() {
    this.keptBoxes = this.boxCount;
    this.keptDiscs = this.discCount;
  }
  /** Begins another layout over the one that was kept: its names find room among those, and move none of them. */
  over() {
    this.boxCount = this.keptBoxes;
    this.discCount = this.keptDiscs;
  }
  /** Something a name should not cover; every object is added before the first name is placed. */
  avoid(x: number, y: number, radius: number, cost = Infinity) {
    const n = this.discCount++ * 4,
      d = this.discs;
    d[n] = x;
    d[n + 1] = y;
    d[n + 2] = radius;
    d[n + 3] = cost;
  }
  /** The cost of what a box covers, or Infinity. */
  private covered(x0: number, y0: number, x1: number, y1: number) {
    const b = this.boxes,
      d = this.discs;
    for (let i = 0, n = 4 * this.boxCount; i < n; i += 4)
      if (x0 < b[i + 2]! && x1 > b[i]! && y0 < b[i + 3]! && y1 > b[i + 1]!) return Infinity;
    let cost = 0;
    for (let i = 0, n = 4 * this.discCount; i < n; i += 4) {
      const x = d[i]!,
        y = d[i + 1]!,
        r = d[i + 2]!;
      const dx = Math.max(x0 - x, 0, x - x1),
        dy = Math.max(y0 - y, 0, y - y1);
      if (dx * dx + dy * dy < r * r) cost += d[i + 3]!;
    }
    return cost;
  }
  /** Finds the name of the object at (x, y) its place and takes it; false when there is none worth having. */
  place(s: Spot, x: number, y: number, radius: number, area = false): boolean {
    const { at, width, height } = this,
      { halfWidth: hw, halfHeight: hh } = s;
    const had = s.sector >= 0;
    let dark = Infinity;
    if (s.measured) for (let i = 0; i < SECTORS; i++) dark = Math.min(dark, s.mean[i]!);
    // Nothing above the limit is a place, so it starts as the best so far.
    let best = LIMIT + (had ? SHOWN : 0),
      sector = -1,
      ring = 0,
      slide = 0;
    for (let r = 0; r < 2; r++)
      for (let i = 0; i < SECTORS; i++) {
        if (i === MIDDLE && (!area || r)) continue;
        const moved = had && (i !== s.sector || r !== s.ring);
        let base = r * RING_COST + (area && i !== MIDDLE ? 0.1 : 0) + PRIOR[i]! + (moved ? KEEP : 0);
        // A bright sky is as bright on every side: only what this side adds to the darkest one counts.
        if (s.measured) base += LIGHT * (s.mean[i]! - dark) + DETAIL * s.deviation[i]!;
        for (let k = -1; k < 2; k++) {
          if (i === MIDDLE && k) continue;
          let cost = base + SLIDE * Math.abs(k) + (had && !moved ? SLIDE_CHANGE * Math.abs(k - s.slide) : 0);
          if (cost >= best) continue;
          offsetInto(at, s, radius, i, r, k);
          const cx = x + at[0],
            cy = y + at[1];
          const edge = Math.min(cx - hw, cy - hh, width - cx - hw, height - cy - hh);
          if (edge < EDGE) continue;
          if (edge < EDGE_REACH) cost += EDGE_COST * (1 - edge / EDGE_REACH) ** 2;
          if (cost >= best) continue;
          cost += this.covered(cx - hw, cy - hh, cx + hw, cy + hh);
          if (cost >= best) continue;
          if (this.ground(cx, cy)) cost += GROUND_COST;
          if (cost >= best) continue;
          best = cost;
          sector = i;
          ring = r;
          slide = k;
        }
      }
    s.sector = sector;
    if (sector < 0) return false;
    s.ring = ring;
    s.slide = slide;
    offsetInto(at, s, radius, sector, ring, slide);
    const n = this.boxCount++ * 4,
      b = this.boxes;
    b[n] = x + at[0] - hw;
    b[n + 1] = y + at[1] - hh;
    b[n + 2] = x + at[0] + hw;
    b[n + 3] = y + at[1] + hh;
    return true;
  }
}
