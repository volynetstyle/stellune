import type { SceneSnapshot, StellariumSceneApi } from '../../runtime/api.ts';
import type { NightEventsCalculator } from '../../runtime/clientRuntime.ts';
import type { CameraStore } from './camera.ts';
import type { LayersStore } from './layers.ts';
import type { ObserverStore } from './observer.ts';
import type { OpticsStore } from './optics.ts';
import type { PanelsStore } from './panels.ts';
import type { PreferencesStore } from './preferences.ts';
import type { SceneState } from './sceneState.ts';
import type { SelectionStore } from './selection.ts';
import type { TimeStore } from './time.ts';
import type {
  CameraCommands,
  LayersCommands,
  ObserverCommands,
  OpticsCommands,
  PreferencesCommands,
  SelectionCommands,
  TimeCommands,
} from './commands.ts';

export interface SceneDomains {
  time: TimeStore;
  observer: ObserverStore;
  camera: CameraStore;
  optics: OpticsStore;
  layers: LayersStore;
  selection: SelectionStore;
  panels: PanelsStore;
  preferences: PreferencesStore;
}
export type BatchAction = <Args extends unknown[]>(
  fn: (...args: Args) => void,
) => (...args: Args) => void;

/** Owns the renderer; command ports keep Three.js out of domain stores. */
export function createSceneController(batch: BatchAction) {
  let scene: StellariumSceneApi | undefined = undefined;
  let domains: SceneDomains | undefined = undefined;
  let state: SceneState | undefined = undefined;
  let disposed = false;

  const commands = {
    time: {
      setDate: (value) => scene?.setDate(value),
      setRate: (value) => scene?.setTimeScale(value),
    } satisfies TimeCommands,
    observer: { setLocation: (value) => scene?.setLocation(value) } satisfies ObserverCommands,
    camera: {
      setProjection: (value) => scene?.setProjection(value),
      setCameraMode: (value) => scene?.setCameraMode(value),
      setRoll: (value) => scene?.setRoll(value),
      setFov: (value) => scene?.setFov(value),
      setView: (azimuth, altitude, fov) => scene?.setView(azimuth, altitude, fov),
    } satisfies CameraCommands,
    optics: {
      setOptics: (value) => scene?.setOptics(value),
      setExposure: (value) => scene?.setExposure(value),
      setLimitingMagnitude: (value) => scene?.setLimitingMagnitude(value),
    } satisfies OpticsCommands,
    layers: { setLayers: (value) => scene?.setLayers(value) } satisfies LayersCommands,
    selection: {
      focus(id) {
        scene?.selectObject(id);
        scene?.focusObject(id);
        domains?.panels.revealSelection();
      },
      select: (id) => scene?.selectObject(id),
      focusSelected: (id) => scene?.focusObject(id),
      zoomSelected: (id) => scene?.zoomObject(id),
    } satisfies SelectionCommands,
    preferences: { setLocale: (value) => scene?.setLocale(value) } satisfies PreferencesCommands,
  };

  const detach = () => {
    const previous = scene;
    scene = undefined;
    previous?.dispose();
  };

  return {
    commands,
    connect(stores: SceneDomains, source: SceneState) {
      if (disposed || domains) throw new Error('Scene controller cannot be connected twice.');
      domains = stores;
      state = source;
    },
    get error() {
      return domains?.preferences.translate(state?.errorMessage ?? '') ?? '';
    },
    setError(message: string) {
      if (!disposed && state) state.errorMessage = message;
    },
    setEventCalculator(calculate: NightEventsCalculator) {
      if (!disposed && state) state.eventCalculator = calculate;
    },
    attach(value: StellariumSceneApi) {
      if (disposed || !domains) {
        value.dispose();
        throw new Error('Scene controller is not connected or has been disposed.');
      }
      if (scene === value) return;
      detach();
      scene = value;
      const { time, observer, camera, optics, layers, selection, preferences } = domains;
      // Setters can synchronously publish a renderer snapshot into these stores.
      // Retain the restored time and view before the first setter changes them.
      const initialDate = time.currentDate,
        initialRate = time.scale;
      const initialCamera = {
        projection: camera.projection,
        cameraMode: camera.cameraMode,
        azimuth: camera.azimuth,
        altitude: camera.altitude,
        fov: camera.fov,
        roll: camera.roll,
      };
      try {
        value.setDate(initialDate);
        value.setTimeScale(initialRate);
        value.setLocation(observer.current);
        value.setLocale(preferences.locale);
        value.setLayers(layers.visible);
        value.setOptics(optics.mode);
        value.setExposure(optics.exposure);
        value.setLimitingMagnitude(optics.limitingMagnitude);
        value.setProjection(initialCamera.projection);
        value.setCameraMode(initialCamera.cameraMode);
        value.setView(initialCamera.azimuth, initialCamera.altitude, initialCamera.fov);
        if (initialCamera.cameraMode === 'free') value.setRoll(initialCamera.roll);
        if (selection.focusedObject) {
          value.selectObject(selection.focusedObject);
          value.focusObject(selection.focusedObject);
        }
      } catch (error) {
        detach();
        throw error;
      }
    },
    detach,
    setFromSnapshot: batch((value: SceneSnapshot) => {
      if (disposed || !scene || !domains || !state) return;
      domains.time.acceptFrame(value.date, value.timeScale);
      const camera = domains.camera;
      camera.azimuth = value.azimuth;
      camera.altitude = value.altitude;
      camera.fov = value.fov;
      camera.roll = value.roll;
      camera.projection = value.projection;
      camera.cameraMode = value.cameraMode;
      domains.selection.current = value.selected;
      state.snapshot = value;
    }),
    onSelect: batch((id: string | null) => {
      if (disposed || !domains) return;
      domains.selection.focusedObject = id;
      domains.panels.revealSelection();
    }),
    handleShortcut(code: string) {
      if (code === 'Space') domains?.time.togglePlayback();
      if (code === 'Escape') domains?.selection.clearSelection();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      try {
        detach();
      } finally {
        state?.dispose();
        state = undefined;
        domains = undefined;
      }
    },
  };
}
export type SceneController = ReturnType<typeof createSceneController>;
