// When conditions hold, all of them together. Nothing here knows of the sky: a condition is a function of time and how
// much it can bend. Between two times a function stays within bend · (b − a)² / 8 of the straight line between its values
// there. So a stretch is answered whole, or halved, and nothing in it is passed over: what a table of values would step
// across comes back as an edge.

export interface Condition {
  /** It holds while this is over zero. NaN where that is not known. */
  at(t: number): number;
  /** The second derivative is nowhere larger than this, either way, per unit of time squared. */
  bend: number;
}

export interface Part {
  from: number;
  to: number;
  /**
   * `yes` and `no` are so at every time of it. `edge` is too short to go on: a crossing if the answers on its two sides
   * differ, and perhaps a touch if they are the same. `unknown` has no values, and halving it would give none.
   */
  is: 'yes' | 'no' | 'edge' | 'unknown';
}

/** The answers from one time to another, in their order and without gaps. No half shorter than `exact` is halved. */
export function where(conditions: readonly Condition[], from: number, to: number, exact: number): Part[] {
  const parts: Part[] = [];
  const add = (from: number, to: number, is: Part['is']) => {
    const last = parts.at(-1);
    if (last?.is === is) last.to = to;
    else parts.push({ from, to, is });
  };
  const ask = (asked: readonly Condition[], a: number, b: number) => {
    const open: Condition[] = [];
    let blind = 0;
    for (const condition of asked) {
      const x = condition.at(a),
        y = condition.at(b),
        off = (condition.bend * (b - a) ** 2) / 8;
      // The others are not asked: the dear ones come last.
      if (Math.max(x, y) + off <= 0) return add(a, b, 'no');
      // What holds here holds in both halves.
      if (Math.min(x, y) - off > 0) continue;
      open.push(condition);
      if (Number.isNaN(x) && Number.isNaN(y)) blind++;
    }
    if (!open.length) return add(a, b, 'yes');
    if (blind === open.length) return add(a, b, 'unknown');
    if (b - a <= exact) return add(a, b, blind ? 'unknown' : 'edge');
    const middle = (a + b) / 2;
    ask(open, a, middle);
    ask(open, middle, b);
  };
  ask(conditions, from, to);
  return parts;
}
