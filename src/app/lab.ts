import type { AppModel, OpticsMode } from "./model";
import type { SceneLayers, SceneSnapshot, StellariumSceneApi } from "../createStellariumScene";
import type { LocalWeatherState } from "../weather/model";
import type { ObserverLocation } from "../astronomy/locations";
import type { ProjectionMode, DisplayCalibration } from "../observation/projection";

export interface SkyPreset {
  date: string;
  location: ObserverLocation;
  view: { azimuth: number; altitude: number; fov: number };
  layers?: Partial<SceneLayers>;
  optics?: OpticsMode;
  exposure?: number;
  projection?: ProjectionMode;
  displayCalibration?: DisplayCalibration;
}

export interface LabBridge {
  weather(): LocalWeatherState;
  atmosphere(): ReturnType<StellariumSceneApi["inspectAtmosphere"]>;
  snapshot(): SceneSnapshot | null;
  setPreset(preset: SkyPreset): void;
  project(azimuth: number, altitude: number): ReturnType<StellariumSceneApi["projectSkyDirection"]>;
  unproject(x: number, y: number): ReturnType<StellariumSceneApi["screenSkyDirection"]>;
}

/** Opt-in lab controls use the same model actions as the UI; no alternate renderer. */
export function installLab(model: AppModel, scene: StellariumSceneApi) {
  const bridge: LabBridge = {
    weather: () => model.weather.state(),
    atmosphere: () => scene.inspectAtmosphere(),
    snapshot: () => model.sky.snapshot(),
    project: (azimuth,altitude) => scene.projectSkyDirection(azimuth,altitude),
    unproject: (x,y) => scene.screenSkyDirection(x,y),
    setPreset(preset: SkyPreset) {
      model.time.setRate(0);
      model.scene.clearSelection();
      model.observer.change(preset.location);
      model.time.changeDate(new Date(preset.date));
      model.settings.setOptics(preset.optics ?? "eye");
      model.settings.setExposure(preset.exposure ?? 0);
      for (const [key, value] of Object.entries(preset.layers ?? {})) {
        model.settings.changeLayer(key as keyof SceneLayers, value);
      }
      scene.setView(preset.view.azimuth, preset.view.altitude, preset.view.fov);
      if(preset.displayCalibration) model.settings.setDisplayCalibration(preset.displayCalibration);
      if(preset.projection) model.settings.setProjection(preset.projection);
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
