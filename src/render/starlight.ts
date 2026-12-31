// Every star's light is in the sky once: as a point where the star is drawn (starTiles.ts), else in the scene behind the points.
// The map of the Milky Way has the stars that the survey lacks. The survey's own levels have a small map each, LEVEL_LIGHT, and
// the scene takes from it what no point of the view gives: levels that are drawn only in narrow fields, tiles still on
// their way, and for the eye the stars under its threshold, whose light it sees all the same.
import { LEVEL_LIGHT } from './milkyWayMap.ts';

/** Star counts grow as 10^(0.47 V) between V 6 and 12, so the light of a magnitude as 10^(0.07 V). */
const LIGHT_SLOPE = 0.47 - 0.4;
const STEPS = 24;

/** The share of a level's light that the eye sees as stars, with its threshold at `limit`: the visibility of points.wgsl (modulate). */
export function seenByEye(from: number, to: number, limit: number) {
  let seen = 0,
    all = 0;
  for (let i = 0; i < STEPS; i++) {
    const v = from + ((i + 0.5) * (to - from)) / STEPS,
      light = 10 ** (LIGHT_SLOPE * (v - from));
    all += light;
    seen += light * (1 - Math.exp(-0.6931 * 10 ** (0.4 * 3.5 * (limit - v))));
  }
  return seen / all;
}

/** The share of the light of each level from V 6 on that the scene has to give. */
export class Undrawn {
  readonly share = new Float32Array([1, 1, 1, 1]);
  private limit = NaN;
  private readonly seen = new Float64Array(4);

  /** `drawn`: the share of each level's stars that the view draws (StarTiles.drawnShare). Tells whether anything changed. */
  update(drawn: ArrayLike<number>, { eye, darkSkyLimit }: { eye: boolean; darkSkyLimit: number }) {
    const limit = eye ? darkSkyLimit : Infinity,
      { bands } = LEVEL_LIGHT;
    if (limit !== this.limit) {
      this.limit = limit;
      for (let k = 0; k < 4; k++) this.seen[k] = eye ? seenByEye(bands[k]!, bands[k + 1]!, limit) : 1;
    }
    let changed = false;
    for (let k = 0; k < 4; k++) {
      const share = Math.fround(1 - drawn[k + 1]! * this.seen[k]!);
      if (share === this.share[k]) continue;
      this.share[k] = share;
      changed = true;
    }
    return changed;
  }
}
