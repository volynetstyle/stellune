// Host side of Body and SurfaceTerm in shaders/points.wgsl. The layouts are read back by checks/field-oracle.mts.
import { norm, type Vec3 } from '../astro/vec.ts';
import { cellPhase } from '../physics/cells.ts';
import {
  createShape,
  darkestSpot,
  spotCentre,
  spotDepth,
  type Shape,
  type Spot,
  type Surface,
} from '../physics/surface.ts';
import type { StructWriter } from './gpu.ts';

/** Body, bytes. */
export const BODY_BYTES = 240;
/** A wave or a spot: two vec4f. */
export const TERM_FLOATS = 8;
/** Terms the points pass has room for, over all bodies. */
export const TERM_CAPACITY = 256;

/** The terms of a surface as surface.wgsl reads them: waves, then spots, each from coarse to fine. Refuses a model that could emit negative light. */
export function packTerms(out: Float32Array, at: number, surface: Surface, days: number) {
  if (!(spotDepth(surface.spots, days) < darkestSpot(surface)))
    throw new RangeError(surface.id + ': surface terms can make the radiance negative');
  let i = at * TERM_FLOATS;
  for (const t of [...surface.waves].sort((a, b) => norm(a.k) - norm(b.k))) {
    const turns = (t.phase + (t.rate ?? 0) * days) / (2 * Math.PI);
    out.set([...t.k, t.amplitude, (turns - Math.floor(turns)) * 2 * Math.PI, norm(t.k), 0, 0], i);
    i += TERM_FLOATS;
  }
  const finest = (t: Spot) => 1 / Math.min(t.east, t.north);
  for (const t of [...surface.spots].sort((a, b) => finest(a) - finest(b))) {
    out.set([...spotCentre(t, days), t.amplitude, 1 / t.east, 1 / t.north, finest(t), 0], i);
    i += TERM_FLOATS;
  }
}

/** One Body of points.wgsl. A steady point has no shape: its disc fields are zero. */
export function writeBody(
  w: StructWriter,
  direction: Vec3,
  angularRadius: number,
  irradiance: ArrayLike<number>,
  intrinsicFwhm: number,
  shape: Shape = POINT,
  surface?: Surface,
  firstTerm = 0,
  days = 0,
  twinkle = 0,
) {
  w.vec3(direction).float(angularRadius).s16(irradiance);
  w.vec3(shape.axisU).float(shape.inverseIntegral).vec3(shape.axisV).float(intrinsicFwhm);
  w.vec3(shape.frameU)
    .float(shape.sunU)
    .vec3(shape.frameV)
    .float(shape.oblateness)
    .vec3(shape.frameW)
    .float(shape.sunW);
  const limb = surface?.limb;
  w.vec4(limb?.[0] ?? 0, limb?.[1] ?? 0, limb?.[2] ?? 0, shape.versine);
  w.float(shape.centreU).float(shape.centreV).float(shape.variance).uint(twinkle);
  w.uint(firstTerm)
    .uint(surface?.waves.length ?? 0)
    .uint(surface?.spots.length ?? 0)
    .uint(limb ? 1 : 0);
  const [x, y, z, v] = surface?.response ?? GREY,
    cells = surface?.cells;
  w.vec4(x, y, z, v);
  return w
    .float(cells?.frequency ?? 0)
    .float(cells?.contrast ?? 0)
    .float(cells ? cellPhase(cells, days) : 0)
    .uint(cells?.seed ?? 0);
}
const POINT = createShape(),
  GREY = [1, 1, 1, 1] as const;
