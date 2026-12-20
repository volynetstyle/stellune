// The way to another place, or to other air. What is asked for (state.place) takes time to compute, and the sky stays
// whole at the old place until then. The clock takes the new one over in the frame that also observes the sky from it
// (src/app/clock.ts): the observation, the air, its refraction and the horizon change together.
import { effect, peek, set } from 'reflex-quant';
import type { PlacePhysics } from '../physics/place.ts';
import { placePhysicsOffThread } from '../render/atmosphere.ts';
import type { RenderState } from '../render/frame.ts';
import type { Place } from '../render/state.ts';
import { standing, state } from './settings.ts';

export interface Arrival {
  readonly place: Place;
  /** Missing if the worker failed: the renderer computes the same. */
  readonly physics?: PlacePhysics;
}
let arrival: Arrival | undefined;

/** The place asked for, once its air is ready and until the clock takes it over. */
export const arriving = () => arrival;

export function arrive(renderer: RenderState, { place, physics }: Arrival) {
  arrival = undefined;
  renderer.setPlace(place, physics);
  set(standing, place);
}

/** Prepares each place asked for. A later request, or a return to where we stand, drops an earlier one. */
export function followPlace() {
  effect(() => {
    const place: Place = { ...state.place },
      now = peek(standing);
    if (place.site === now.site && place.atmosphere === now.atmosphere) return;
    let wanted = true;
    const timer = setTimeout(
      () => {
        void placePhysicsOffThread(place)
          .catch(() => undefined)
          .then((physics) => {
            if (wanted) arrival = { place, physics };
          });
        // The air comes from sliders: wait for them to rest.
      },
      place.site === now.site ? 250 : 0,
    );
    return () => {
      wanted = false;
      arrival = undefined;
      clearTimeout(timer);
    };
  });
}
