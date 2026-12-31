// The stars of a view deep enough to show them as discs. A star stays a point of the survey until its radius reaches a
// small share of a pixel. From there it is a body like a planet: one operator draws it at every size, so nothing
// changes hands visibly. Both its place on the target and its frame are computed here in Float64. At a milliarcsecond
// of field a float32 direction is off by many times the screen.
import { starDirection, type Sky } from '../astro/sky.ts';
import { ARCHIVE_FIRST } from '../astro/archive.ts';
import { RECORD } from '../astro/survey.ts';
import { SECONDS_PER_DAY } from '../astro/time.ts';
import { dot, matmulTransposed, mulTransposeInto, type Vec3 } from '../astro/vec.ts';
import {
  angularRadiusOf,
  photosphere,
  starFrame,
  starFrom,
  surfaceAt,
  type Photosphere,
  type Star,
} from '../physics/photosphere.ts';
import { createShape, momentsInto, shapeInto, type Shape, type Surface } from '../physics/surface.ts';
import type { Atmosphere } from './atmosphere.ts';
import type { StarTiles } from './starTiles.ts';
import type { ViewState } from './state.ts';

/** Bodies set aside for stars, as STAR_DISCS in points.wgsl. Fainter discs of a crowded view stay points. */
export const STAR_DISCS = 4;
/** Radius in pixels from which a star is a body. The kernel takes it for a point with a variance up to about 0.1. */
const LEAST_RADIUS = 0.05;
/** Rotation allowed between selections of the survey's tiles, with room for aberration (starTiles.ts). */
const SLACK = 0.013;
/** Parallax, light deflection, aberration and proper motion beyond that, before a star's place is worked out. */
const COARSE = 0.08;
/** Below this pixel, radians, every star of the view is a candidate: a zoom may go on to any of them. */
const EVERY = 2e-7;
/** Reconstructions kept, with their integrals. */
const KEPT = 16;

/** No star of the survey is cooler, so none of its magnitude is wider. */
const COOLEST = 2000,
  WIDEST = angularRadiusOf(0, COOLEST);
/** The magnitude beyond which no star reaches this angular radius. */
const faintest = (radius: number) => 5 * Math.log10(WIDEST / radius);

interface Model {
  readonly star: Star;
  readonly photosphere: Photosphere;
  readonly plain: Surface;
  /** As of the last integral. */
  surface: Surface;
  readonly moments: Shape;
  /** Days between integrals, and the interval the last one was made in. */
  readonly step: number;
  made: number;
}
interface Candidate {
  slot: number;
  readonly u: Vec3;
  readonly motion: Vec3;
  parallax: number;
  v: number;
  t: number;
  radius: number;
  key: number;
}

export interface StarDisc {
  slot: number;
  /** The scintillation key of points.wgsl: the star's own J2000 direction. Also the seed of its surface. */
  key: number;
  v: number;
  angularRadius: number;
  direction: Vec3;
  /** Pixel, x right and y down, and radius in pixels. */
  x: number;
  y: number;
  r: number;
  model: Model;
  readonly shape: Shape;
}

const bits = new Uint32Array(3),
  floats = new Float32Array(bits.buffer);
/** As `twinkle` in points.wgsl. */
export function starKey(u: Vec3) {
  floats.set(u);
  return (Math.imul(bits[0]!, 0x9e3779b1) ^ Math.imul(bits[1]!, 0x85ebca6b) ^ Math.imul(bits[2]!, 0xc2b2ae35)) >>> 0;
}

export class StarDiscs {
  /** The discs in the view, widest first. Only the first `count` are current. */
  readonly discs: StarDisc[] = [];
  count = 0;
  /** Grows whenever another set of stars is shown. */
  version = 0;
  /** V of the brightest star in the view that is still a point: a bound on those not looked at. */
  brightestPoint = Infinity;
  /** The star nearest to the middle of the image, disc or not, in a view deep enough to look at every one. */
  central?: { readonly angularRadius: number; readonly x: number; readonly y: number; readonly r: number };
  private candidates: Candidate[] = [];
  private builtFor = Infinity;
  private readonly models = new Map<number, Model>();
  private readonly apparent: Vec3 = [0, 0, 0];
  private readonly look: Vec3 = [0, 0, 1];

  /** The candidates again, for this view and any down to a quarter of its field: every star bright enough for a disc. */
  private collect(stars: StarTiles, sky: Sky, look: Vec3, cone: number, pixelAngle: number) {
    this.builtFor = pixelAngle / 4;
    const limit = this.limit(),
      // Those of the archive are too many to follow them all.
      faint = faintest(LEAST_RADIUS * this.builtFor),
      near = Math.cos(Math.min(Math.PI, cone + SLACK)),
      coarse = Math.cos(Math.min(Math.PI, cone + COARSE));
    const [x, y, z] = mulTransposeInto(this.look, sky.gcrsToEnu, look);
    this.candidates = [];
    stars.visit((r, row, id) => {
      const o = row * RECORD,
        v = r[o + 7]!,
        t = r[o + 8]!;
      if (v > (id >= ARCHIVE_FIRST ? faint : limit) || r[o]! * x + r[o + 1]! * y + r[o + 2]! * z < coarse) return;
      const c: Candidate = {
        slot: stars.slotOf(id)!,
        u: [r[o]!, r[o + 1]!, r[o + 2]!],
        motion: [r[o + 3]!, r[o + 4]!, r[o + 5]!],
        parallax: r[o + 6]!,
        v,
        t,
        radius: angularRadiusOf(v, t),
        key: 0,
      };
      if (dot(starDirection(sky, c.u, c.motion, c.parallax), look) < near) return;
      c.key = starKey(c.u);
      this.candidates.push(c);
    });
    this.candidates.sort((a, b) => b.radius - a.radius || a.key - b.key);
  }

  private limit() {
    return this.builtFor < EVERY / 4 ? Infinity : faintest(LEAST_RADIUS * this.builtFor);
  }

  private model(c: Candidate): Model {
    let m = this.models.get(c.key);
    if (m)
      this.models.delete(c.key); // and back in as the latest
    else {
      const star = starFrom(c.v, c.t, c.parallax),
        p = photosphere(star, c.key),
        { surface } = p;
      // The integral moves with the spots' turn, the life of wide cells and the drift of the broad waves.
      const turn = surface.spots.length ? (2 * Math.PI) / p.spin / 720 : Infinity;
      m = {
        star,
        photosphere: p,
        surface,
        plain: { ...surface, waves: [], spots: [], cells: undefined },
        moments: createShape(),
        made: NaN,
        step: Math.max(
          1e-3,
          Math.min(
            turn,
            (surface.cells?.frequency ?? Infinity) <= 32 ? p.cellLife / 50 : Infinity,
            0.4 * Math.max(p.cellLife, 0.05),
          ),
        ),
      };
    }
    this.models.set(c.key, m);
    for (const old of this.models.keys()) {
      if (this.models.size <= KEPT) break;
      this.models.delete(old);
    }
    return m;
  }

  /** The discs of this view. `changed`: the survey's groups were selected again. */
  update(
    stars: StarTiles,
    sky: Sky,
    view: ViewState,
    air: Atmosphere,
    refraction: boolean,
    cone: number,
    changed: boolean,
  ) {
    const { pixelAngle, width, height } = view,
      least = LEAST_RADIUS * pixelAngle;
    let n = 0,
      moved = false,
      middle = Infinity;
    this.central = undefined;
    this.brightestPoint = -Infinity;
    if (faintest(least) < -2) {
      this.candidates.length = 0;
      this.builtFor = Infinity;
    } else {
      if (changed || pixelAngle < this.builtFor || pixelAngle > 16 * this.builtFor)
        this.collect(stars, sky, view.forward, cone, pixelAngle);
      this.brightestPoint = this.limit();
      for (const c of this.candidates) {
        const direction = starDirection(sky, c.u, c.motion, c.parallax),
          at = air.apparentInto(direction, refraction, this.apparent);
        const along = dot(at, view.forward);
        if (along <= 0) continue;
        // Rectilinear: any view this deep is.
        const x = 0.5 * width + dot(at, view.right) / (along * pixelAngle),
          y = 0.5 * height - dot(at, view.up) / (along * pixelAngle);
        const r = c.radius / pixelAngle,
          reach = r + 130;
        if (!(x > -reach && y > -reach && x < width + reach && y < height + reach)) continue;
        const off = Math.hypot(x - width / 2, y - height / 2) - r;
        if (off < middle && off < Math.hypot(width, height) / 2) {
          middle = off;
          this.central = { angularRadius: c.radius, x, y, r };
        }
        if (n === STAR_DISCS || c.radius < least) {
          this.brightestPoint = Math.min(this.brightestPoint, c.v);
          continue;
        }
        let d = this.discs[n];
        if (!d || d.key !== c.key || n >= this.count) {
          moved = true;
          d = this.discs[n] = {
            slot: 0,
            key: c.key,
            v: c.v,
            angularRadius: c.radius,
            direction,
            x,
            y,
            r,
            model: this.model(c),
            shape: d?.shape ?? createShape(),
          };
        }
        d.slot = c.slot;
        d.direction = direction;
        d.x = x;
        d.y = y;
        d.r = r;
        n++;
      }
    }
    if (moved || n !== this.count) this.version++;
    this.count = n;
  }

  /** The shape of a disc at this instant: its pose each time, its integral once per `step`. */
  shape(d: StarDisc, sky: Sky, days: number): Shape {
    const { model: m, shape } = d;
    shapeInto(
      shape,
      d.direction,
      d.direction,
      matmulTransposed(starFrame(m.photosphere, days), sky.gcrsToEnu),
      1,
      m.plain,
    );
    const made = Math.floor(days / m.step);
    if (made !== m.made) {
      m.made = made;
      m.surface = surfaceAt(m.photosphere, days);
      momentsInto(Object.assign(m.moments, shape), m.surface, days);
    }
    const { inverseIntegral, centreU, centreV, variance } = m.moments;
    return Object.assign(shape, { inverseIntegral, centreU, centreV, variance });
  }
}

export const daysOf = (sky: Sky) => sky.instant.tdbSec / SECONDS_PER_DAY;
