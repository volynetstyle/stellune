export type SceneFactory = typeof import('./createStellariumScene').createStellariumScene;
export type NightEventsCalculator =
  typeof import('@engine/astronomy/ephemeris').calculateNightEvents;
export type StarCatalog = typeof import('@engine/scene/catalog').stars;

/** Type-only contract: UI code does not evaluate rendering or astronomy modules. */
export interface ClientRuntime {
  loadScene(): Promise<SceneFactory>;
  loadNightEvents(): Promise<NightEventsCalculator>;
  loadStars(): Promise<StarCatalog>;
}
