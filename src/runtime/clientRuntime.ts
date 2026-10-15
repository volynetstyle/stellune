export type SceneFactory = typeof import('./createStellariumScene.ts').createStellariumScene;
export type NightEventsCalculator =
  typeof import('../science/astronomy/ephemeris.ts').calculateNightEvents;
export type StarCatalog = typeof import('../data/catalogs/stars.ts').stars;

/** Type-only contract: UI code does not evaluate rendering or astronomy modules. */
export interface ClientRuntime {
  loadScene(): Promise<SceneFactory>;
  loadNightEvents(): Promise<NightEventsCalculator>;
  loadStars(): Promise<StarCatalog>;
}
