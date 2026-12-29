// Real air: while it is on, the air of the model is that of the place at the time of the scene, by the hour
// (src/app/places/sources.ts). It comes after the first sky, and a service that does not answer changes nothing. What it
// said before stands in for it, and it is asked again once the device is back in the network.
import { latest } from 'quant-dom';
import { computed, peek, read, set, signal, update } from 'reflex-quant';
import { permit } from '../../services/ask.ts';
import { rememberHere } from '../places/choose.ts';
import { airAt, knownAir } from '../places/sources.ts';
import { live, named, second, state } from '../state/settings.ts';
import { airNote } from '../state/shown.ts';

const HOUR = 3600;
/** While time runs faster than this the air stays: it would be computed anew all the time. */
const SLOW = 60;

export function followAir() {
  // The rate first: while the air stays, the seconds are not followed (S-08 in spec/rxcore-cases.md).
  const hour = computed<number>((before) =>
    before !== undefined && Math.abs(state.rate) > SLOW ? before : Math.round(read(second) / HOUR),
  );
  /** Grows when it is worth asking again. */
  const again = signal(0);
  let wanting = false;
  addEventListener('online', () => {
    if (wanting) update(again, (n) => n + 1);
  });
  latest(
    (signal) => {
      read(again);
      wanting = false;
      if (!read(live)) {
        set(airNote, '');
        // Without a place to forget, nobody would tell the device to drop what the services said.
        if (!peek(named)) permit(false);
        return;
      }
      const site = state.place.site,
        utcMs = read(hour) * HOUR * 1000;
      // Real air is on by the reader's own hand, now or at an earlier visit.
      permit(true);
      return knownAir(site, signal).then((known) => {
        wanting = known.old !== undefined;
        return airAt(known, site, utcMs);
      });
    },
    ({ settings, note }) => {
      state.place.atmosphere = settings;
      set(airNote, note);
      rememberHere();
    },
    {
      fail: () => {
        wanting = true;
        set(airNote, 'The services of the air do not answer. It stays as it was.');
      },
    },
  );
}
