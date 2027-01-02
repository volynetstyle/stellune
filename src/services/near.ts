// The way of the space station for the days around now. It lies on the site itself, which is given a new one each day
// (.github/workflows/orbits.yml), so nobody else hears of it, and of any other day src/services/orbits.ts knows.
import { Orbit } from '../astro/orbit.ts';
import { readNear } from '../astro/nearWay.ts';
import { gunzip } from '../astro/packed.ts';

/** Its place on the site. */
export const NEAR = 'data/station.bin';
const PATIENCE = 20_000;
/** What an orbit of a station can be: km from the centre of the Earth, and km/s. */
const FAR = [6500, 7200],
  FAST = [7, 8.5];

/** Throws if there is none, or nothing of use in it. */
export async function readNearWay(): Promise<Orbit> {
  // Asked anew each time, with the tag of the one at hand: its name stays, and what it holds does not.
  const response = await fetch(import.meta.env.BASE_URL + NEAR, {
    signal: AbortSignal.timeout(PATIENCE),
    priority: 'low',
    cache: 'no-cache',
  });
  if (!response.ok) throw new Error(`${NEAR} unavailable (${response.status})`);
  const orbit = new Orbit(readNear(await gunzip(await response.arrayBuffer())));
  const can = (x: number, [least, most]: readonly number[]) => x >= least! && x <= most!;
  if (!can(orbit.farthest, FAR) || !can(orbit.fastest, FAST)) throw new Error(`${NEAR} is not the way of a station`);
  return orbit;
}
