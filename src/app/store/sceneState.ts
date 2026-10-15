import { createStore, leaf } from '@volynets/reflex-store';
import type { SceneSnapshot } from '../../runtime/api.ts';
import type { NightEventsCalculator } from '../../runtime/clientRuntime.ts';

/** Private renderer input; consumers receive read-only projections. */
export function createSceneState() {
  const store = createStore(
    {
      snapshot: leaf<SceneSnapshot | null>(null),
      eventCalculator: null as NightEventsCalculator | null,
      errorMessage: '',
    },
    { name: 'Stellune.sceneState' },
  );
  return store;
}
export type SceneState = ReturnType<typeof createSceneState>;
