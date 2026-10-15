import type { AppModel, OpticsMode } from './store/index.ts';
import type { SceneLayers, SceneSnapshot, StellariumSceneApi } from '../runtime/api.ts';
import type { ObserverLocation } from '../runtime/controls.ts';
import type { ObservationEnvironment } from '../runtime/atmosphere.ts';
import { createObservationEnvironment } from '../runtime/atmosphere.ts';
import { importAtmosphereFile } from '../runtime/atmosphere.ts';
import type { ReconstructedAtmosphere } from '../runtime/atmosphere.ts';
import type { ProjectionKind } from '../runtime/controls.ts';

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
  observation(): ReturnType<StellariumSceneApi['observationSnapshot']>;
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
    observation: () => scene.observationSnapshot(),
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
