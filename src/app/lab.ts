import type { AppModel, OpticsMode } from './model';
import type { SceneLayers, SceneSnapshot, StellariumSceneApi } from '../createStellariumScene';
import type { ObserverLocation } from '@engine/astronomy';
import type { ObservationEnvironment } from '@engine/observation';
import { createObservationEnvironment } from '@engine/observation';
import { importAtmosphereFile } from '@engine/observation/data/adapters';
import type { ReconstructedAtmosphere } from '@engine/observation/data/reconstruction';

export interface SkyPreset {
  date: string;
  location: ObserverLocation;
  view: { azimuth: number; altitude: number; fov: number };
  layers?: Partial<SceneLayers>;
  optics?: OpticsMode;
  exposure?: number;
  environment?: Partial<ObservationEnvironment>;
}

export interface LabBridge {
  lighting(): ReturnType<StellariumSceneApi['lightingDiagnostics']>;
  snapshot(): SceneSnapshot | null;
  setPreset(preset: SkyPreset): void;
  importAtmosphere(text: string, recordId: string): ReconstructedAtmosphere;
}

/** Opt-in lab controls use the same model actions as the UI; no alternate renderer. */
export function installLab(model: AppModel, scene: StellariumSceneApi) {
  const bridge: LabBridge = {
    lighting: () => scene.lightingDiagnostics(),
    snapshot: () => model.sky.snapshot(),
    importAtmosphere(text, recordId) {
      const observation = importAtmosphereFile(text).find((record) => record.id === recordId);
      if (!observation)
        throw new RangeError(`Observation ${recordId} does not exist in the offline file.`);
      return scene.setAtmosphericObservation(observation);
    },
    setPreset(preset: SkyPreset) {
      model.time.setRate(0);
      model.scene.clearSelection();
      model.observer.change(preset.location);
      scene.setEnvironment(createObservationEnvironment(preset.environment));
      model.time.changeDate(new Date(preset.date));
      model.settings.setOptics(preset.optics ?? 'eye');
      model.settings.setExposure(preset.exposure ?? 0);
      for (const [key, value] of Object.entries(preset.layers ?? {})) {
        model.settings.changeLayer(key as keyof SceneLayers, value);
      }
      scene.setView(preset.view.azimuth, preset.view.altitude, preset.view.fov);
    },
  };
  window.__stelluneLab = bridge;
  return () => {
    if (window.__stelluneLab === bridge) delete window.__stelluneLab;
  };
}

declare global {
  interface Window {
    __stelluneLab?: LabBridge;
  }
}
