import { set } from 'reflex-quant';
import { insert } from 'quant-dom';
import { Card } from './card.tsx';
import { startClock, type Clock } from './clock.ts';
import { Controls } from './controls.ts';
import { deviceSettings } from './device.ts';
import { Finder } from './finder.ts';
import { Labels } from './labels.ts';
import { follow } from './loss.ts';
import { followPlace } from './move.ts';
import { Overlays } from './overlays.ts';
import { mountPanel } from './panel.tsx';
import { presence } from './presence.ts';
import { keepScene, recover } from './recover.ts';
import { mountSearch } from './search.tsx';
import { $, explore } from './settings.ts';
import { failed, message } from './shown.ts';
import { loadWorld } from './world.ts';

async function start() {
  set(message, 'Loading the sky…');
  mountPanel();

  const [world, debug] = await Promise.all([loadWorld(), import.meta.env.DEV ? import('./debug.ts') : undefined]);

  const { renderer, catalog, place, physics } = world;

  const { queue } = renderer.device;
  const clock: Clock = { frames: 0, answers: queue.onSubmittedWorkDone() };
  recover(renderer.device, clock);
  keepScene();
  renderer.setPlace(place, physics);
  void follow('tables of the place', queue.onSubmittedWorkDone());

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
