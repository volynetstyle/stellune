import { action } from '@volynets/reflex-store';
import {
  getActiveRuntimeContext,
  runWithRuntimeContext,
} from '@volynets/reflex-store/runtime/internal';
import type { ObserverLocation } from '../../runtime/controls.ts';
import type { Locale } from '../../data/localization/locale.ts';
import { createTimeStore } from './time.ts';
import { createObserverStore } from './observer.ts';
import { createCameraStore } from './camera.ts';
import { createOpticsStore } from './optics.ts';
import { createLayersStore } from './layers.ts';
import { createSelectionStore } from './selection.ts';
import { createPanelsStore } from './panels.ts';
import { createPreferencesStore } from './preferences.ts';
import { createSceneState } from './sceneState.ts';
import { createSceneController, type BatchAction } from './sceneController.ts';
import { createSkyModel } from './sky.ts';

export interface AppConfig {
  date: Date;
  location: ObserverLocation;
  locale?: Locale;
}

export function createAppModel(config: AppConfig) {
  // Renderer callbacks and the lab invoke actions outside component/event scope.
  // Retain this app's scheduler instead of publishing into the default runtime.
  const runtime = getActiveRuntimeContext();
  const batchAction: BatchAction = (fn) => {
    const update = action(fn);
    return (...args) => runWithRuntimeContext(runtime, () => update(...args));
  };
  const sceneController = createSceneController(batchAction);
  const ports = sceneController.commands;
  const time = createTimeStore(config.date, ports.time);
  const preferences = createPreferencesStore(config.locale, ports.preferences);
  const observer = createObserverStore(config.location, () => preferences.locale, ports.observer);
  const camera = createCameraStore(ports.camera);
  const optics = createOpticsStore(ports.optics);
  const layers = createLayersStore(ports.layers);
  const selection = createSelectionStore(() => preferences.locale, ports.selection);
  const panels = createPanelsStore();
  const stores = { time, observer, camera, optics, layers, selection, panels, preferences };
  const state = createSceneState();
  sceneController.connect(stores, state);
  const sky = createSkyModel(time, observer, preferences, state);
  let disposed = false;

  return {
    ...stores,
    sky,
    sceneController,
    batch: batchAction((update: () => void) => update()),
    dispose() {
      if (disposed) return;
      disposed = true;
      try {
        sceneController.dispose();
      } finally {
        sky.dispose();
        for (const store of Object.values(stores)) store.dispose();
      }
    },
  };
}
export type AppModel = ReturnType<typeof createAppModel>;
