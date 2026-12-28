// Where the sheets of a phone come to rest (sheet.ts), by the place and the speed of the finger that lets them go.

/** How long a sheet goes on at the speed of the finger that lets it go, ms. */
const THROW = 180;
/** How far a card is moved to change its place, and a folded one to be let go, CSS pixels. */
const REACH = 60,
  LEAVE = 48;

export type Place = 'open' | 'folded' | 'gone';

/** Where a card comes to rest that is let go at `at`, 0 open and `fold` folded, with a speed in pixels per ms. */
export function rest(at: number, speed: number, fold: number, open: boolean): Place {
  const to = at + speed * THROW,
    reach = Math.min(REACH, fold / 2);
  // A throw passes one place at most: a card above its folded place is folded first, unless the finger itself brings it
  // further.
  if ((open || at < fold ? at : to) > fold + LEAVE) return 'gone';
  return to < (open ? reach : fold - reach) ? 'open' : 'folded';
}
/** Whether the time bar hides, let go `at` pixels down of its `height`. */
export function hides(at: number, speed: number, height: number, hidden: boolean) {
  return at + speed * THROW > (hidden ? 2 / 3 : 1 / 3) * height;
}
/** A place between two ends; beyond them it follows the finger less and less willingly. */
export const band = (at: number, low: number, high: number) =>
  at < low ? low - (low - at) / 4 : at > high ? high + (at - high) / 4 : at;
