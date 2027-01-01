// One way of a spacecraft out of all that has been published of it. At any time the publication holds that began last before it:
// what an earlier one says of that time was a forecast, and the later one has measurements. What lies ahead is from the newest.
import { clipPiece, type OrbitPiece } from '../../src/astro/orbit.ts';
import { instant } from '../../src/astro/time.ts';

/** The pieces in the order of time. Where the next publication begins the place jumps by what the forecast has erred. */
export function merge(publications: readonly { readonly pieces: readonly OrbitPiece[] }[]): OrbitPiece[] {
  const first = (p: (typeof publications)[number]) => p.pieces[0]!;
  const newest = [...publications].sort(
    (a, b) => first(b).from - first(a).from || first(b).published - first(a).published,
  );
  const merged: OrbitPiece[] = [];
  let until = Infinity;
  for (const publication of newest) {
    merged.push(...publication.pieces.flatMap((piece) => clipPiece(piece, -Infinity, until) ?? []));
    until = Math.min(until, first(publication).from);
  }
  return merged.sort((a, b) => a.from - b.from);
}

const WEEK_MS = 7 * 86_400_000,
  A_MONDAY = Date.UTC(2021, 0, 4);
export interface Week {
  /** The date of its Monday. It goes from 00:00 UTC to 00:00 UTC. */
  readonly monday: string;
  readonly from: number;
  readonly to: number;
}
/** The weeks, whole ones, that have something of the time between two TT seconds past J2000. */
export function weeksOf(from: number, to: number): Week[] {
  const weeks: Week[] = [];
  const tt = (week: number) => instant(A_MONDAY + week * WEEK_MS).ttSec;
  let week = Math.floor((from - tt(0)) / (WEEK_MS / 1000));
  for (; tt(week) < to; week++)
    weeks.push({
      monday: new Date(A_MONDAY + week * WEEK_MS).toISOString().slice(0, 10),
      from: tt(week),
      to: tt(week + 1),
    });
  return weeks;
}
