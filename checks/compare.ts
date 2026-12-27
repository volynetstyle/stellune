// Whether a number has changed between two builds, judged by how much it differs without any change. Every run measures
// the old build twice and the new one once, on one machine: old, new, old again. What the two pages of the old build
// differ by is the noise, and a change is real when it is beyond that in every run, always the same way.
//
// There is no test of significance here: a few runs are too few for one, and the pages of a run share its machine.

/** One quantity in one run. */
export interface Measured {
  readonly name: string;
  readonly unit: string;
  /** Follows from the code alone, and is the same at every run: any difference is a change. */
  readonly exact?: boolean;
  /** A difference below this says nothing, in the unit: for what is about zero. */
  readonly least?: number;
  readonly old: number;
  readonly again?: number;
  readonly now: number;
}
export type Verdict = 'less' | 'more' | 'same' | 'unclear';
export interface Judged {
  readonly name: string;
  readonly unit: string;
  readonly old: number;
  readonly now: number;
  /** Of the old value; infinite if that is zero. */
  readonly change: number;
  /** The most that the old build differed from itself, of its value. */
  readonly noise: number;
  readonly runs: number;
  readonly verdict: Verdict;
}

/** Less than this is not called a change of what is timed or sampled, however quiet the machine was. */
export const FLOOR = 0.03;

export const median = (values: readonly number[]) => {
  const v = [...values].sort((a, b) => a - b);
  return (v[v.length >> 1]! + v[(v.length - 1) >> 1]!) / 2;
};
const ratio = (now: number, old: number) => (now === old ? 0 : old ? now / old - 1 : Infinity * Math.sign(now));

/** The runs of one quantity. */
export function judge(runs: readonly Measured[]): Judged {
  const { name, unit, exact = false, least = 0 } = runs[0]!;
  const seen = runs.map(({ old, again = old, now }) => {
    const before = (old + again) / 2,
      noise = Math.abs(again - old);
    return { before, now, noise, limit: exact ? 0 : Math.max(noise, least, FLOOR * Math.abs(before)) };
  });
  const beyond = (sign: number) => seen.filter((r) => sign * (r.now - r.before) > r.limit).length;
  const old = median(seen.map((r) => r.before)),
    now = median(seen.map((r) => r.now));
  const more = beyond(1),
    less = beyond(-1);
  return {
    name,
    unit,
    old,
    now,
    change: ratio(now, old),
    noise: Math.max(...seen.map((r) => (r.noise ? r.noise / Math.abs(r.before) : 0))),
    runs: runs.length,
    verdict: more === seen.length ? 'more' : less === seen.length ? 'less' : more || less ? 'unclear' : 'same',
  };
}

/** All quantities, in the order in which they first come. */
export function judgeAll(measured: readonly Measured[]): Judged[] {
  const by = new Map<string, Measured[]>();
  for (const m of measured) by.set(m.name, [...(by.get(m.name) ?? []), m]);
  return [...by.values()].map(judge);
}
