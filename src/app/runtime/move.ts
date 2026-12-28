// The way to another place, or to other air. What is asked for (state.place) takes time to compute, and the sky stays
// whole at the old place until then. The clock takes the new one over in the frame that also observes the sky from it
// (src/app/runtime/clock.ts): the observation, the air, its refraction and the horizon change together.
import { latest } from 'quant-dom';
import { batch, peek, set } from 'reflex-quant';
import { placePhysics } from '../../physics/place.ts';
import { placePhysicsOffThread, type FieldStore, type PreparedAir } from '../../render/atmosphere.ts';
import type { RenderState } from '../../render/frame.ts';
import type { Place } from '../../render/state.ts';
import { follow } from './loss.ts';
import { standing, state } from '../state/settings.ts';
import { message } from '../state/shown.ts';

export interface Arrival {
  readonly place: Place;
  readonly air: PreparedAir;
}
let arrival: Arrival | undefined;
/** What the page says of the last place asked for, if it failed. */
let failure: string | undefined;

/** The place asked for, once its air is ready and until the clock takes it over. */
export const arriving = () => arrival;

export function arrive({ place, air }: Arrival) {
  arrival = undefined;
  air.commit();
  set(standing, place);
  if (failure !== undefined && peek(message) === failure) set(message, '');
  failure = undefined;
}

/** The place asked for cannot be had. The settings go back to where we stand, so that it can be asked for again. */
function refuse(error: Error) {
  set(message, (failure = `${error.message}. The sky stays where it was.`));
  const { site, atmosphere } = peek(standing);
  batch(() => {
    state.place.site = site;
    state.place.atmosphere = atmosphere;
  });
}

/** The place with its air, after `delay` ms in which another may be asked for instead. */
async function prepare(
  renderer: RenderState,
  store: FieldStore | undefined,
  place: Place,
  delay: number,
  signal: AbortSignal,
): Promise<Arrival> {
  await new Promise((resolve) => setTimeout(resolve, delay));
  signal.throwIfAborted();
  const physics = await placePhysicsOffThread(place)
    // The same, computed here.
    .catch(() => placePhysics(place.site, place.eyeHeight, place.atmosphere));
  signal.throwIfAborted();
  const air = await follow('tables of another place', renderer.preparePlace(place, physics, { signal, follow, store }));
  return { place, air };
}

/** Prepares each place asked for. A later request, or a return to where we stand, drops an earlier one. */
export function followPlace(renderer: RenderState, store?: FieldStore) {
  latest(
    (signal) => {
      const place: Place = { ...state.place },
        now = peek(standing);
      arrival?.air.discard();
      arrival = undefined;
      if (place.site === now.site && place.atmosphere === now.atmosphere) return;
      // The air comes from sliders: wait for them to rest.
      return prepare(renderer, store, place, place.site === now.site ? 250 : 0, signal);
    },
    (ready) => {
      arrival = ready;
    },
    { late: ({ air }) => air.discard(), fail: refuse },
  );
}
