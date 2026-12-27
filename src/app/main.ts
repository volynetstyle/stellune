import { set } from 'reflex-quant';
import { insert } from 'quant-dom';
import { Card } from './ui/card.tsx';
import { startClock, type Clock } from './runtime/clock.ts';
import { Controls } from './input/controls.ts';
import { deviceSettings } from './ui/device.ts';
import { Finder } from './objects/finder.ts';
import { Labels } from './sky/labels.ts';
import { follow } from './runtime/loss.ts';
import { followPlace } from './runtime/move.ts';
import { Overlays } from './sky/overlays.ts';
import { mountPanel } from './ui/panel.tsx';
import { presence } from './ui/presence.ts';
import { keepScene, recover } from './runtime/recover.ts';
import { mountSearch } from './ui/search.tsx';
import { $, explore } from './state/settings.ts';
import { failed, message } from './state/shown.ts';
import { loadWorld } from './runtime/world.ts';

async function start() {
  set(message, 'Loading the sky…');
  mountPanel();

  const [world, debug] = await Promise.all([
    loadWorld(),
    import.meta.env.DEV ? import('./runtime/debug.ts') : undefined,
  ]);

  const { renderer, catalog, place, physics } = world;

  const { queue } = renderer.device;
  const clock: Clock = { frames: 0, answers: queue.onSubmittedWorkDone() };
  recover(renderer.device, clock);
  keepScene();
  const air = await follow('tables of the place', renderer.preparePlace(place, physics, { follow }));
  air.commit();

  const overlays = new Overlays(catalog);
  const ui = new Controls(renderer);
  followPlace(renderer);
  deviceSettings();
  const labels = new Labels(catalog, overlays, $<HTMLCanvasElement>('labels'), explore);
  const finder = new Finder(catalog, overlays, renderer);
  insert($('panel'), Card({ finder }), document.querySelector('.timeline'));
  mountSearch(catalog, finder);
  const measure = debug?.debug(world, ui, overlays, clock);

  startClock(world, ui, labels, finder, clock, measure);
  presence($('sky'));
}

function fail(error: unknown) {
  const text = error instanceof Error ? error.message : String(error);

  console.error(error);
  set(message, text);
  set(failed, true);
  document.body.dataset.error = text;
}

start().catch(fail);
