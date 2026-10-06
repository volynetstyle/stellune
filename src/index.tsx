import { createApp } from '@volynets/reflex-dom';
import { AppSpace } from './App';
import { createInitialState, parseInitialState } from './initialState';
import type { ClientRuntime } from './clientRuntime';

const container = document.getElementById('app');

if (!container) {
  throw new Error('Application container #app was not found.');
}

const initialState =
  parseInitialState(document.getElementById('stellune-state')?.textContent) ?? createInitialState();

const clientRuntime: ClientRuntime = {
  loadScene: () => import('./createStellariumScene').then((module) => module.createStellariumScene),
  loadNightEvents: () =>
    import('@engine/astronomy/ephemeris').then((module) => module.calculateNightEvents),
  loadStars: () => import('@engine/scene/catalog').then((module) => module.stars),
};

const page = <AppSpace {...initialState} clientRuntime={clientRuntime} />;

const app = createApp({
  effectStrategy: 'flush',
});

const cleanup = container.hasChildNodes()
  ? app.hydrate(page, container)
  : app.render(page, container);

import.meta.hot?.dispose(cleanup);

performance.mark('stellune:shell');
