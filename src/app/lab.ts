import type { AppModel, OpticsMode } from './model';
import type { SceneLayers, SceneSnapshot, StellariumSceneApi } from '../createStellariumScene';
import type { ObserverLocation } from '../astronomy/locations';

export interface SkyPreset {
  date: string;
  location: ObserverLocation;
  view: { azimuth: number; altitude: number; fov: number };
  layers?: Partial<SceneLayers>;
  optics?: OpticsMode;
  exposure?: number;
}

export interface LabBridge {
  lighting(): ReturnType<StellariumSceneApi['lightingDiagnostics']>;
  snapshot(): SceneSnapshot | null;
  setPreset(preset: SkyPreset): void;
}

/** Opt-in lab controls use the same model actions as the UI; no alternate renderer. */
export function installLab(model: AppModel, scene: StellariumSceneApi) {
  const bridge: LabBridge = {
    lighting: () => scene.lightingDiagnostics(),
    snapshot: () => model.sky.snapshot(),
    setPreset(preset: SkyPreset) {
      model.time.setRate(0);
      model.scene.clearSelection();
      model.observer.change(preset.location);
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
