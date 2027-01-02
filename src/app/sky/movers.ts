// What goes its own way over the sky, faster than the stars turn: an artificial satellite. Whoever plans the frames or keeps what
// was drawn asks here what there is of it and how fast it goes, and knows none of it by name. Another satellite is another entry
// of movers(), and nothing else (spec/architecture.md, section 4).
import { STATION, type ObjectId } from '../../astro/catalog.ts';
import type { Sky } from '../../astro/sky.ts';
import type { Vec3 } from '../../astro/vec.ts';

export interface Mover {
  readonly id: ObjectId;
  /** Airless, ENU. */
  readonly direction: Vec3;
  /** V outside the air; undefined while it has no light. */
  readonly magnitude: number | undefined;
  /** No faster than this over the sky, radians in a second of the sky's time. */
  readonly speed: number;
}

const NONE: readonly Mover[] = [];

export function movers({ station }: Sky): readonly Mover[] {
  if (!station) return NONE;
  const { direction, magnitude, speed } = station;
  return [{ id: STATION, direction, magnitude, speed }];
}

/** Whether an object is one of them: it is somewhere else a moment later, and one look at it would lose it. */
export const moves = (id: ObjectId) => id === STATION;

/** What the picture shows (RenderState.shows). */
export interface Picture {
  shows(direction: Vec3, v: number, ahead: number): boolean;
}

/** What is chosen: `led`, the object that the view goes with, and `marked`, the one with a ring around it. */
export interface Chosen {
  readonly led?: ObjectId;
  readonly marked?: ObjectId;
}

/**
 * How fast the swiftest of them goes through the picture, radians in a ms of the sky's time; 0 if nothing of them is seen there.
 * The one that the view goes with counts also unseen, for the whole sky goes by it, and of the marked one the ring is seen when
 * its light is not. `ahead`: ms of the sky's time that the picture may stay, in which one may come into it.
 */
export function swiftest(all: readonly Mover[], picture: Picture, { led, marked }: Chosen, ahead: number) {
  let most = 0;
  for (const { id, direction, magnitude, speed } of all) {
    const own = speed / 1000,
      v = id === marked ? -Infinity : magnitude;
    if (own <= most) continue;
    if (id === led || (v !== undefined && picture.shows(direction, v, own * ahead))) most = own;
  }
  return most;
}
