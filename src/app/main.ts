import { brightNamed } from '../astro/catalog.ts';
import { startClock, type Clock } from './clock.ts';
import { Controls } from './controls.ts';
import { skyFinder } from './finder.ts';
import { Labels } from './labels.ts';
import { Overlays } from './overlays.ts';
import { $, state, status } from './settings.ts';
import { loadWorld } from './world.ts';

async function start() {
  const world = await loadWorld();
  const { renderer, catalog, physics } = world;
  const clock: Clock = { frames: 0 };
  const overlays = new Overlays(catalog);
  const labels = new Labels(catalog, overlays, $<HTMLCanvasElement>('labels'), brightNamed(catalog, 2));
  const ui = new Controls(renderer);
  const track = skyFinder(catalog, overlays, renderer, state);
  const measure = import.meta.env.DEV ? (await import('./debug.ts')).debug(world, ui, overlays, clock) : undefined;
  renderer.setPlace(state.place, physics);
  status.textContent = '';
  startClock(world, ui, labels, track, clock, measure);
}

start().catch((e: Error) => {
  console.error(e);
  status.textContent = e.message;
  document.body.dataset.error = e.message;
  const link = document.createElement('a');
  link.href = import.meta.env.BASE_URL + 'objects/';
  link.textContent = 'Browse the atlas instead →';
  status.append(link);
});
