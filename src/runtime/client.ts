import type { ClientRuntime } from './clientRuntime.ts';

/** Independent lazy entry points preserve the first-frame and panel-data loading sequence. */
export const browserRuntime: ClientRuntime = {
  loadScene: () =>
    import('./createStellariumScene.ts').then((module) => module.createStellariumScene),
  loadNightEvents: () =>
    import('../science/astronomy/ephemeris.ts').then((module) => module.calculateNightEvents),
  loadStars: () => import('../data/catalogs/stars.ts').then((module) => module.stars),
};
