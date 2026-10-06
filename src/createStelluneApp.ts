import { type JSXRenderable, createApp } from '@volynets/reflex-dom';

export const createStelluneApp = (App: JSXRenderable) => {
  const container = document.getElementById('app');

  if (!container) {
    throw new Error('Application container #app was not found.');
  }

  const app = createApp({
    effectStrategy: 'flush',
  });

  const cleanup = container.hasChildNodes()
    ? app.hydrate(App, container)
    : app.render(App, container);

  import.meta.hot?.dispose(cleanup);
};
