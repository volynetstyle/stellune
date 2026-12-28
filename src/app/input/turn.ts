// The way of the view to an object that was chosen: a turn that anyone can follow, and not another sky at once.

export interface Heading {
  azimuth: number;
  elevation: number;
}

const TURN = 2 * Math.PI;
/** The shortest turn, what a wider one takes more, and the longest, ms. */
const LEAST = 260,
  MORE = 480,
  MOST = 900;
/** A turn this small is none, radians. */
const NONE = 1e-7;

/** The turn between two azimuths, the shorter way round. */
const between = (from: number, to: number) => to - from - TURN * Math.round((to - from) / TURN);

/** How long a turn takes, ms. */
export function turnTime(from: Heading, to: Heading) {
  const across = between(from.azimuth, to.azimuth) * Math.cos((from.elevation + to.elevation) / 2),
    way = Math.hypot(across, to.elevation - from.elevation);
  return way < NONE ? 0 : Math.min(MOST, LEAST + MORE * Math.sqrt(way));
}

/** Where the view is after `part` of the time, 0…1: quick at first and slow to arrive. It goes by azimuth and elevation, for
 *  the horizon stays level and the way over the zenith would turn the sky about. */
export function turned(from: Heading, to: Heading, part: number): Heading {
  if (part >= 1) return to;
  const s = 1 - (1 - part) ** 3;
  return {
    azimuth: (((from.azimuth + between(from.azimuth, to.azimuth) * s) % TURN) + TURN) % TURN,
    elevation: from.elevation + (to.elevation - from.elevation) * s,
  };
}
