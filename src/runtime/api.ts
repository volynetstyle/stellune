import type { BodyPosition } from '../science/astronomy/ephemeris.ts';
import type { ObserverLocation } from '../science/astronomy/observers.ts';
import type { OpticalMode } from '../science/optics/psf.ts';
import type { ObservationEnvironment } from '../observation/environment/state.ts';
import type { ReconstructedAtmosphere } from '../science/atmosphere/reconstruction.ts';
import type { AtmosphericObservation } from '../data/schemas/atmosphere.ts';
import type { PlanetAsset } from '../science/planetary/types.ts';
import type { AtmosphereDiagnostics } from '../rendering/skyMeter.ts';
import type { createGpuTimer } from '../rendering/gpu/timer.ts';
import type { ProjectionKind } from '../projection/models.ts';
import type { Locale } from '../data/localization/locale.ts';
import type { ObservationSnapshot } from '../observation/context/types.ts';

export interface SceneLayers {
  atmosphere: boolean;
  constellations: boolean;
  grid: boolean;
  landscape: boolean;
  labels: boolean;
  milkyWay: boolean;
}
export type BootStage = 'shell' | 'observation-ready' | 'render-ready' | 'sky-visible' | 'enhanced';
export interface SelectedObject {
  id: string;
  name: string;
  kind: 'star' | 'body';
  azimuth: number;
  altitude: number;
  magnitude: number;
  ra: number;
  dec: number;
  distanceAu?: number;
  illumination?: number;
}
export interface SceneSnapshot {
  date: Date;
  location: ObserverLocation;
  bodies: BodyPosition[];
  selected: SelectedObject | null;
  azimuth: number;
  altitude: number;
  fov: number;
  projection: ProjectionKind;
  cameraMode: 'horizon' | 'free';
  roll: number;
  timeScale: number;
  siderealHours: number;
  moonPhase: string;
  eclipseVisibility: number;
}
export interface StellariumSceneApi {
  observationSnapshot(): ObservationSnapshot;
  setGpuTiming(enabled: boolean): void;
  performanceDiagnostics(): {
    transport: { integrations: number; exposureEvaluations: number };
    resizeNotifications: number;
    bufferResizes: number;
    psfBuilds: number;
    atmosphere: { transmittance: number; multiScattering: number; skyView: number };
    viewport: { width: number; height: number; bufferWidth: number; bufferHeight: number };
    firstFrame: {
      cpuMs: number;
      prepareMs: number;
      planetaryMs: number;
      atmosphereMs: number;
      meterMs: number;
      sceneMs: number;
      displayMs: number;
      programsBefore: number;
      programsAfter: number;
      newPrograms: string[];
    } | null;
    gpu: ReturnType<ReturnType<typeof createGpuTimer>['inspect']>;
  };
  lightingDiagnostics(): AtmosphereDiagnostics & {
    skyRenders: number;
    frames: number;
    integrations: number;
    textureProjections: number;
    extinction550Magnitude: number;
    atmosphericObservation: AtmosphericObservation | null;
    reconstructionAssumptions: readonly string[];
  };
  setDate(date: Date): void;
  setTimeScale(rate: number): void;
  setLocation(location: ObserverLocation): void;
  setEnvironment(environment: ObservationEnvironment): void;
  setPlanetaryAsset(asset: PlanetAsset): void;
  setAtmosphericObservation(observation: AtmosphericObservation): ReconstructedAtmosphere;
  setLayers(layers: Partial<SceneLayers>): void;
  setOptics(mode: OpticalMode): void;
  setExposure(ev: number): void;
  setLimitingMagnitude(magnitude: number): void;
  selectObject(id: string | null): void;
  focusObject(id: string): void;
  zoomObject(id: string): void;
  setFov(degrees: number): void;
  setProjection(projection: ProjectionKind): void;
  setCameraMode(mode: 'horizon' | 'free'): void;
  setRoll(degrees: number): void;
  setView(azimuth: number, altitude: number, fov: number): void;
  setLocale(locale: Locale): void;
  dispose(): void;
}
export interface SceneOptions {
  locale?: Locale;
  initialDate?: Date;
  location?: ObserverLocation;
  environment?: ObservationEnvironment;
  onSnapshot?(snapshot: SceneSnapshot): void;
  onSelect?(id: string): void;
  onError?(message: string): void;
  onFirstFrame?(): void;
}
