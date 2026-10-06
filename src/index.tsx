import { createInitialState, parseInitialState } from './initialState';
import { createStelluneApp } from './createStelluneApp';
import { AppSpace } from './App';

const initialState =
  parseInitialState(document.getElementById('stellune-state')?.textContent) ?? createInitialState();

createStelluneApp(
  <AppSpace
    {...initialState}
    clientRuntime={{
      loadScene: () =>
        import('./createStellariumScene').then((module) => module.createStellariumScene),
      loadNightEvents: () =>
        import('@engine/astronomy/ephemeris').then((module) => module.calculateNightEvents),
      loadStars: () => import('@engine/scene/catalog').then((module) => module.stars),
    }}
  />,
);

performance.mark('stellune:shell');
