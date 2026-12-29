import { set, signal, read, untracked } from 'reflex-quant';
import { latest } from '../../jsx/rxcore.ts';

/** What is done once all that it needs is here. */
type Act = () => void;

/** For wishes that have to wait for the network: the last one alone comes true, in whatever order they are answered.
 *  Returns what takes a wish; without one it lets go of the last. `refuse` is told if the last cannot be had.
 *
 *  What is let go is not done, but it is still fetched: this is for what is kept anyway, as the tiles of the survey
 *  are, and holds nothing that has to be freed. For that there is `latest` with its signal and `late`. */
export function lastWish(refuse: (error: Error) => void) {
  // An object of its own for each, so the same thing can be wished for again.
  const wish = signal<{ bring: () => Promise<Act> } | undefined>(undefined);
  latest(
    () => {
      const last = read(wish);
      return last && untracked(last.bring);
    },
    (act) => act(),
    { fail: refuse },
  );
  return (bring?: () => Promise<Act>) => set(wish, bring && { bring });
}
