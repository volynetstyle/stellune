import type { ObserverLocation } from '@engine/astronomy/locations';
import type { SceneLayers } from '../../createStellariumScene';
import type { ProjectionKind } from '../../shared/projection';
import type { Locale } from '../i18n/locale';
import type { OpticsMode } from './optics';

export interface TimeCommands {
  setDate(date: Date): void;
  setRate(rate: number): void;
}
export interface ObserverCommands {
  setLocation(location: ObserverLocation): void;
}
export interface CameraCommands {
  setProjection(projection: ProjectionKind): void;
  setCameraMode(mode: 'horizon' | 'free'): void;
  setRoll(roll: number): void;
  setFov(fov: number): void;
  setView(azimuth: number, altitude: number, fov: number): void;
}
export interface OpticsCommands {
  setOptics(mode: OpticsMode): void;
  setExposure(exposure: number): void;
  setLimitingMagnitude(magnitude: number): void;
}
export interface LayersCommands {
  setLayers(layers: Partial<SceneLayers>): void;
}
export interface SelectionCommands {
  focus(id: string): void;
  select(id: string | null): void;
  focusSelected(id: string): void;
  zoomSelected(id: string): void;
}
export interface PreferencesCommands {
  setLocale(locale: Locale): void;
}
