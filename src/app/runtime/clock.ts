import { peek, set } from 'reflex-quant';
import { Presentation } from './presentation.ts';
import { follow } from './loss.ts';
import { drawn } from './measure.ts';
import { READY } from './recover.ts';
import { LONGEST, Stillness, sweeps } from './stillness.ts';
import { direction, isStar, lookup, record, resolve, type ObjectId } from '../../astro/catalog.ts';
import { horizontal } from '../../astro/earth.ts';
import { observeSkyAt, type Sky } from '../../astro/sky.ts';
import { instant } from '../../astro/time.ts';
import { arrive, arriving } from './move.ts';
import { query, standing, state } from '../state/settings.ts';
import { message } from '../state/shown.ts';
import { followSceneAssets, type World } from './world.ts';
import type { Controls } from '../input/controls.ts';
import type { Labels } from '../sky/labels.ts';
import { movers, moves, swiftest } from '../sky/movers.ts';
import type { Finder } from '../objects/finder.ts';
import type { Station } from '../objects/station.ts';

export interface Clock {
  frames: number;
  sky?: Sky;
  lookAt?: string;
  assetsPending?: boolean;
  /** Asked of the GPU before it had work: settles at once in a browser that reports what is finished. */
  answers?: Promise<unknown>;
}

/** The canvas appears in the time that its first pictures take to change (src/render/fade.ts). */
const OPENING: KeyframeAnimationOptions = { duration: 400, easing: 'ease-out' };

export function startClock(
  { renderer, ephemeris, ephemerisStartup, catalog }: World,
  ui: Controls,
  labels: Labels,
  finder: Finder,
  station: Station,
  clock: Clock,
  measure?: (now: number, dt: number, start: number) => void,
) {
  const rotation = { dut1: NaN, xp: NaN, yp: NaN };
  /** The way of the space station in the last sky. There is none while it is down and nobody has asked for it. */
  let way: ReturnType<Station['way']>;
  const mode = query.get('presentation');
  const presentation = (import.meta.env.DEV ? mode === 'adaptive' : mode !== 'native') ? new Presentation() : undefined;
  if (clock.answers) presentation?.answers(clock.answers);
  renderer.fades = presentation !== undefined;
  const stillness = presentation && new Stillness(renderer, () => schedule());
  let last = performance.now();
  let startup: AbortController | undefined = ephemerisStartup;
  let updateAssets: ReturnType<typeof followSceneAssets> | undefined;
  let pendingChunk: { file?: string; abort: AbortController; error?: Error } | undefined;
  let failedTime: number | undefined;
  let chunkError: string | undefined;
  clock.lookAt = query.get('look') ?? undefined;
  /** ?look=<any designation>: centre the view on the object once. What is loaded answers at once, the rest later. */
  let looking: ObjectId | undefined,
    request = '';
  const look = (text: string) => {
    request = text;
    // A star is placed by its record: at once if its tile is resident, otherwise once it is fetched.
    const id = lookup(catalog, text)[0];
    // It moves on, so that one look would lose it: the view goes with it.
    if (id !== undefined && moves(id)) return finder.select(id);
    looking = id !== undefined && (!isStar(catalog, id) || record(catalog, id)) ? id : undefined;
    if (looking === undefined)
      void resolve(catalog, text).then((o) => {
        if (request === text) looking = o;
      });
  };

  const updateSky = (next: number) => {
    // A place whose air is ready is taken over with the sky seen from it, so not before the ephemeris has its instant.
    const sky = clock.sky,
      arrival = arriving(),
      { site } = arrival?.place ?? peek(standing);
    const { dut1, xp, yp } = state,
      known = station.way(next, site);
    if (
      sky?.instant.utcMs === next &&
      sky.site === site &&
      rotation.dut1 === dut1 &&
      rotation.xp === xp &&
      rotation.yp === yp &&
      way === known
    ) {
      pendingChunk?.abort.abort();
      pendingChunk = undefined;
      if (arrival) arrive(arrival);
      return;
    }
    if (failedTime === state.utcMs) return;
    failedTime = undefined;

    const t = instant(next, dut1);
    const chunk = ephemeris.ready(t.tdbSec);
    if (chunk) {
      pendingChunk?.abort.abort();
      pendingChunk = undefined;
      if (!sky || (chunkError !== undefined && peek(message) === chunkError)) set(message, '');
      if (chunkError !== undefined) delete document.body.dataset.error;
      chunkError = undefined;
      state.utcMs = next;
      rotation.dut1 = dut1;
      rotation.xp = xp;
      rotation.yp = yp;
      way = known;
      const observed = observeSkyAt(chunk, site, t, rotation, known);
      clock.sky = observed;
      if (arrival) arrive(arrival);
      return;
    }

    const file = ephemeris.fileFor(t.tdbSec);
    if (!pendingChunk || pendingChunk.file !== file) {
      pendingChunk?.abort.abort();
      const request: NonNullable<typeof pendingChunk> = { file, abort: new AbortController() };
      pendingChunk = request;
      void ephemeris.prepare(t.tdbSec, request.abort.signal).catch((error: Error) => {
        request.error = error;
      });
      return;
    }
    if (!pendingChunk.error) return;
    chunkError = pendingChunk.error.message;
    pendingChunk = undefined;
    set(message, chunkError);
    state.rate = 0;
    if (sky) state.utcMs = sky.instant.utcMs;
    else {
      failedTime = state.utcMs;
      document.body.dataset.error = chunkError;
    }
  };

  let timer = 0,
    callback = 0;
  /** The next animation callback, after `delay` ms in which the browser may rest as well. */
  const schedule = (delay = 0) => {
    clearTimeout(timer);
    if (delay) timer = window.setTimeout(() => schedule(), delay);
    else callback ||= requestAnimationFrame(frame);
  };

  const frame = (now: number) => {
    callback = 0;
    if (renderer.lost) return;
    const { rate } = state,
      own = rate && clock.sky ? swiftest(movers(clock.sky), renderer, finder, LONGEST * Math.abs(rate)) : 0;
    // A picture that gives way to the next is a motion too: also at rest and with the time stopped it goes on evenly.
    const moving =
      now < ui.motionUntil || finder.turning || renderer.fading || sweeps(rate, renderer.view.pixelAngle, own);
    const still = stillness?.until(now, moving, rate, own) ?? 0;
    // A refresh early, so that the picture does not outstay its time.
    schedule(still > 100 ? still - 17 : 0);
    if (document.hidden || !renderer.surface.cssWidth || !renderer.surface.cssHeight) {
      last = now;
      return;
    }
    // The tape stays under the finger in every refresh of the display, also in one that the sky has no frame for.
    const dragged = ui.moveTime(now);
    if (presentation && !presentation.due(now, moving, still, renderer.awaited)) {
      if (dragged) ui.drawTime(now);
      return;
    }
    const dt = Math.min(0.25, Math.max(0, (now - last) / 1000));
    last = now;
    drawn(dt * 1000, moving);
    updateSky(state.utcMs + dt * state.rate * 1000);
    startup?.abort();
    startup = undefined;
    // While a replacement chunk loads, the last evaluated sky still responds to camera and UI changes.
    const sky = clock.sky;
    if (!sky) return;
    ui.move(now);
    if (!pendingChunk && clock.lookAt !== undefined) {
      look(clock.lookAt);
      clock.lookAt = undefined;
    }
    if (looking !== undefined) {
      const at = direction(catalog, sky, looking);
      if (at) {
        const h = horizontal(renderer.apparent(at, state.options.refraction));
        state.view.azimuth = h.azimuth;
        state.view.elevation = h.elevation;
      }
      looking = undefined;
      request = '';
    }
    station.follow(sky);
    finder.track(sky);
    const cpuStart = import.meta.env.DEV ? performance.now() : 0;
    const options = state.options;
    if (presentation) renderer.spare = presentation.spare;
    renderer.render(sky, state.view, options, dt, now / 1000);
    if (!clock.frames) {
      void follow('first frame', renderer.device.queue.onSubmittedWorkDone());
      // The first of all pictures comes out of the dark.
      if (presentation) renderer.surface.canvas.animate([{ opacity: 0 }, { opacity: 1 }], OPENING);
    }
    const more = renderer.prepare();
    presentation?.submitted(renderer.device.queue.onSubmittedWorkDone(), more);
    updateAssets ??= followSceneAssets(renderer);
    clock.assetsPending = updateAssets(options);
    if (import.meta.env.DEV) measure?.(now, dt, cpuStart);
    ui.update(sky, now);
    labels.draw(sky, renderer, options, state.labels, ui.eye, now, dt);
    // The first frame can precede readiness while the view's data and textures arrive.
    if (
      ++clock.frames >= 3 &&
      !pendingChunk &&
      renderer.compiled &&
      !renderer.stars.pending &&
      !clock.assetsPending &&
      !renderer.fading &&
      !renderer.stars.easing &&
      !document.body.dataset.ready
    ) {
      document.body.dataset.ready = '1';
      performance.mark(READY);
      station.begin();
    }
  };
  schedule();
}
