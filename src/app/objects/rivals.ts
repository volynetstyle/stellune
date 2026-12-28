// What else is bright around an object. Whether a planet is "the bright one" or "the reddish one" of its part of the sky
// is a judgement and no measurement: it weighs the stars and planets that Stellune knows, by their light after the air.
// An aeroplane, a satellite, a lamp on a hill and what one person takes for red are not in it. In doubt the answer is no,
// and the card gives an exact direction.
import type { StarSurvey } from '../../astro/survey.ts';
import { RECORD } from '../../astro/survey.ts';
import { angle, DEG, dot, type Vec3 } from '../../astro/vec.ts';

/** People say "in the east" of so much of the sky, radians. */
export const AROUND = 45 * DEG;
/** A light stands out among others that have less than this part of it: 1.2 magnitudes. */
const PART = 1 / 3;
/** A red star takes the name from a red planet while it is brighter than this part of it: colour is told from fainter. */
const RED_PART = 1 / 10,
  /** Cooler stars, K, look orange or red, as Arcturus and Antares do. Pollux, a little warmer, is pale yellow. */
  RED = 4500;
export const isRed = (kelvin: number) => kelvin > 0 && kelvin < RED;

/** Another light in that part of the sky, lux after the air. */
export interface Rival {
  lux: number;
  red: boolean;
}
/** `rivals` is undefined while some of them are not known. */
export const standsOut = (lux: number, by: 'light' | 'colour', rivals: readonly Rival[] | undefined) =>
  !!rivals &&
  rivals.every((rival) => (by === 'light' ? rival.lux < lux * PART : !rival.red || rival.lux < lux * RED_PART));

/**
 * Visits the stars brighter than `faintest` (up to 6) within `radius`, radians, of a J2000 direction. False if the stars
 * of a tile there are not here yet: they are fetched then, as nothing on screen may ask for them. Proper motion is left out: it is nothing beside the radius.
 */
export function brightStars(
  survey: StarSurvey,
  to: Vec3,
  radius: number,
  faintest: number,
  visit: (v: number, kelvin: number, u: Vec3) => void,
): boolean {
  const near = Math.cos(radius),
    u: Vec3 = [0, 0, 0];
  let all = true;
  for (const tile of survey.levels[0]!.tiles) {
    if (angle(survey.centre[tile]!, to) > radius + survey.radius[tile]!) continue;
    const r = survey.records[tile];
    if (!r) {
      all = false;
      // The survey tells when they have come. Without a network the answer stays that they are not known.
      survey.fetch(tile).catch(() => {});
      continue;
    }
    survey.touch(tile);
    // The brightest are first.
    for (let o = 0; o < r.length && r[o + 7]! < faintest; o += RECORD) {
      u[0] = r[o]!;
      u[1] = r[o + 1]!;
      u[2] = r[o + 2]!;
      if (dot(u, to) >= near) visit(r[o + 7]!, r[o + 8]!, u);
    }
  }
  return all;
}
