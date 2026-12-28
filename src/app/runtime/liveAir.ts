// Real air: while it is on, the air of the model is that of the place at the time of the scene, by the hour
// (src/app/places/sources.ts). It comes after the first sky, and a service that does not answer changes nothing.
import { latest } from 'quant-dom';
import { computed, read, set } from 'reflex-quant';
import { airOf, rememberHere } from '../places/choose.ts';
import { airAt } from '../places/sources.ts';
import { live, second, state } from '../state/settings.ts';
import { airNote } from '../state/shown.ts';

const HOUR = 3600;
/** While time runs faster than this the air stays: it would be computed anew all the time. */
const SLOW = 60;

export function followAir() {
  const hour = computed<number>((before) => {
    const now = Math.round(read(second) / HOUR);
    return before !== undefined && Math.abs(state.rate) > SLOW ? before : now;
  });
  latest(
    () => {
      if (!read(live)) {
        set(airNote, '');
        return;
      }
      const site = state.place.site,
        utcMs = read(hour) * HOUR * 1000;
      return airOf(site).then((known) => airAt(known, site, utcMs));
    },
    ({ settings, note }) => {
      state.place.atmosphere = settings;
      set(airNote, note);
      rememberHere();
    },
    { fail: () => set(airNote, 'The services of the air do not answer. It stays as it was.') },
  );
}
