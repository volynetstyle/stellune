import { startClock, type Clock } from './clock.ts';
import { Controls } from './controls.ts';
import { deviceSettings } from './device.ts';
import { skyFinder } from './finder.ts';
import { Labels } from './labels.ts';
import { Overlays } from './overlays.ts';
import { presence } from './presence.ts';
import { keepScene, recover } from './recover.ts';
import { $, explore, state, status } from './settings.ts';
import { loadWorld } from './world.ts';

async function start() {
  status.textContent = 'Loading the sky…';

  const [world, debug] = await Promise.all([loadWorld(), import.meta.env.DEV ? import('./debug.ts') : undefined]);

  const { renderer, catalog, physics } = world;

  recover(renderer.device);
  keepScene();
  renderer.setPlace(state.place, physics);

  const clock: Clock = { frames: 0 };
  const overlays = new Overlays(catalog);
  const ui = new Controls(renderer);
  deviceSettings();
  const labels = new Labels(catalog, overlays, $<HTMLCanvasElement>('labels'), explore);
  const track = skyFinder(catalog, overlays, renderer, state);
  const measure = debug?.debug(world, ui, overlays, clock);

  startClock(world, ui, labels, track, clock, measure);
  presence($('sky'));
}

function fail(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);

  console.error(error);
  status.textContent = message;
  document.body.dataset.error = message;

  const link = document.createElement('a');
  link.href = `${import.meta.env.BASE_URL}objects/`;
  link.textContent = 'Browse the atlas instead →';
  status.append(link);
}

start().catch(fail);
