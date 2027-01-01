import { set } from 'reflex-quant';
import { startClock, type Clock } from './runtime/clock.ts';
import { Controls } from './input/controls.ts';
import { Finder } from './objects/finder.ts';
import { Station } from './objects/station.ts';
import { followOtherTabs } from './places/choose.ts';
import { Labels } from './sky/labels.ts';
import { followAir } from './runtime/liveAir.ts';
import { followPlace } from './runtime/move.ts';
import { Overlays } from './sky/overlays.ts';
import { mountPanel } from './ui/panel.tsx';
import { presence } from './ui/presence.ts';
import { measureVisit } from './runtime/measure.ts';
import { keepScene, READY } from './runtime/recover.ts';
import { mountSearch } from './ui/search.tsx';
import { $ } from './state/settings.ts';
import { failed, finder as chosen, message } from './state/shown.ts';
import { loadWorld } from './runtime/world.ts';

async function start() {
  measureVisit(READY);
  set(message, 'Loading the sky…');
  mountPanel();

  const clock: Clock = { frames: 0 };
  const [world, debug] = await Promise.all([
    loadWorld(clock),
    import.meta.env.DEV ? import('./runtime/debug.ts') : undefined,
  ]);

  const { renderer, store, catalog, air } = world;

  keepScene();
  air.commit();

  const overlays = new Overlays(catalog);
  const ui = new Controls(renderer);
  followPlace(renderer, store);
  followAir();
  followOtherTabs();
  const labels = new Labels(catalog, overlays, $<HTMLCanvasElement>('labels'));
  const station = new Station(world.ephemeris);
  const finder = new Finder(catalog, overlays, labels, renderer, world.ephemeris, station);
  set(chosen, finder);
  mountSearch(catalog, finder);
  const measure = debug?.debug(world, ui, overlays, labels, clock);

  startClock(world, ui, labels, finder, station, clock, measure);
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
