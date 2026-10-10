import type { AppModel, OpticsMode } from './store';
import type { SceneLayers, SceneSnapshot, StellariumSceneApi } from '../createStellariumScene';
import type { ObserverLocation } from '@engine/astronomy';
import type { ObservationEnvironment } from '@engine/observation';
import { createObservationEnvironment } from '@engine/observation';
import { importAtmosphereFile } from '@engine/observation/data/adapters';
import type { ReconstructedAtmosphere } from '@engine/observation/data/reconstruction';
import type { ProjectionKind } from '../shared/projection.ts';

export interface SkyPreset {
  date: string;
  location: ObserverLocation;
  view: {
    azimuth: number;
    altitude: number;
    fov: number;
    projection?: ProjectionKind;
    cameraMode?: 'horizon' | 'free';
    roll?: number;
  };
  layers?: Partial<SceneLayers>;
  optics?: OpticsMode;
  exposure?: number;
  environment?: Partial<ObservationEnvironment>;
}

export interface LabBridge {
  performance(): ReturnType<StellariumSceneApi['performanceDiagnostics']>;
  setGpuTiming(enabled: boolean): void;
  lighting(): ReturnType<StellariumSceneApi['lightingDiagnostics']>;
  snapshot(): SceneSnapshot | null;
  setPreset(preset: SkyPreset): void;
  importAtmosphere(text: string, recordId: string): ReconstructedAtmosphere;
}

/** Opt-in lab controls use the same model actions as the UI; no alternate renderer. */
export function installLab(model: AppModel, scene: StellariumSceneApi) {
  const bridge: LabBridge = {
    performance: () => scene.performanceDiagnostics(),
    setGpuTiming: (enabled) => scene.setGpuTiming(enabled),
    lighting: () => scene.lightingDiagnostics(),
    snapshot: () => model.sky.snapshot,
    importAtmosphere(text, recordId) {
      const observation = importAtmosphereFile(text).find((record) => record.id === recordId);
      if (!observation)
        throw new RangeError(`Observation ${recordId} does not exist in the offline file.`);
      return scene.setAtmosphericObservation(observation);
    },
    setPreset(preset: SkyPreset) {
      model.batch(() => {
        model.time.setRate(0);
        model.selection.clearSelection();
        model.observer.change(preset.location);
        scene.setEnvironment(createObservationEnvironment(preset.environment));
        model.time.changeDate(new Date(preset.date));
        model.optics.setOptics(preset.optics ?? 'eye');
        model.optics.setExposure(preset.exposure ?? 0);
        for (const [key, value] of Object.entries(preset.layers ?? {})) {
          model.layers.changeLayer(key as keyof SceneLayers, value);
        }
        model.camera.setProjection(preset.view.projection ?? 'perspective');
        model.camera.setCameraMode(preset.view.cameraMode ?? 'horizon');
        // Apply FOV after selecting the projection, so wide stereo presets are not perspective-clamped.
        model.camera.setView(preset.view.azimuth, preset.view.altitude, preset.view.fov);
        if (preset.view.cameraMode === 'free') model.camera.setRoll(preset.view.roll ?? 0);
      });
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
