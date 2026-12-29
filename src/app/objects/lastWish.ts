import { set, signal, read, untracked } from 'reflex-quant';
import { latest } from '../../jsx/rxcore.ts';

/** What is done once all that it needs is here. */
type Act = () => void;

/** For wishes that have to wait for the network: the last one alone comes true, in whatever order they are answered.
 *  Returns what takes a wish. Without one it lets go of the last, and `refuse` is told if that cannot be had. */
export function lastWish(refuse: (error: Error) => void) {
  // Each is a function of its own, so the same thing can be wished for again.
  const wish = signal<(() => Promise<Act>) | undefined>(undefined);
  latest(
    () => {
      const bring = read(wish);
      return bring && untracked(bring);
    },
    (act) => act(),
    { fail: refuse },
  );
  return (bring?: () => Promise<Act>) => set(wish, bring);
}
