import { Presentation } from './presentation.ts';
import { READY } from './recover.ts';
import { Stillness } from './stillness.ts';
import { direction, isStar, lookup, record, resolve, type ObjectId } from '../astro/catalog.ts';
import { horizontal } from '../astro/earth.ts';
import { observeSkyAt, type Sky } from '../astro/sky.ts';
import { instant } from '../astro/time.ts';
import type { Vec3 } from '../astro/vec.ts';
import { query, state, status } from './settings.ts';
import { followSceneAssets, type World } from './world.ts';
import type { Controls } from './controls.ts';
import type { Labels } from './labels.ts';
import type { skyFinder } from './finder.ts';

export interface Clock {
  frames: number;
  sky?: Sky;
  lookAt?: string;
  assetsPending?: boolean;
}

/** The resolution of motion that this device keeps up with (src/app/presentation.ts). */
function motionLevel(): ConstructorParameters<typeof Presentation> {
  const key = 'stellune-motion';
  let kept: string | null = null;
  try { kept = localStorage.getItem(key); } catch { /* Session only. */ }
  return [kept === null ? undefined : Number(kept), (level) => {
    if (String(level) === kept) return;
    kept = String(level);
    try { localStorage.setItem(key, kept); } catch { /* Session only. */ }
  }];
}

export function startClock(
  { renderer, ephemeris, ephemerisStartup, catalog }: World,
  ui: Controls,
  labels: Labels,
  track: ReturnType<typeof skyFinder>,
  clock: Clock,
  measure?: (now: number, dt: number, start: number) => void,
) {
  const apparent = (dir: Vec3) => renderer.apparent(dir, state.options.refraction);
  const rotation = { dut1: NaN, xp: NaN, yp: NaN };
  const mode = query.get('presentation');
  const presentation = (import.meta.env.DEV ? mode === 'adaptive' : mode !== 'native') ? new Presentation(...motionLevel()) : undefined;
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
    looking = id !== undefined && (!isStar(catalog, id) || record(catalog, id)) ? id : undefined;
    if (looking === undefined)
      void resolve(catalog, text).then((o) => {
        if (request === text) looking = o;
      });
  };

  const updateSky = (next: number) => {
    const sky = clock.sky, site = state.place.site;
    const { dut1, xp, yp } = state;
    if (sky?.instant.utcMs === next && sky.site === site && rotation.dut1 === dut1 && rotation.xp === xp && rotation.yp === yp) {
      pendingChunk?.abort.abort();
      pendingChunk = undefined;
      return;
    }
    if (failedTime === state.utcMs) return;
    failedTime = undefined;

    const t = instant(next, dut1);
    const chunk = ephemeris.ready(t.tdbSec);
    if (chunk) {
      pendingChunk?.abort.abort();
      pendingChunk = undefined;
      if (!sky || (chunkError !== undefined && status.textContent === chunkError)) status.textContent = '';
      if (chunkError !== undefined) delete document.body.dataset.error;
      chunkError = undefined;
      state.utcMs = next;
      rotation.dut1 = dut1;
      rotation.xp = xp;
      rotation.yp = yp;
      clock.sky = observeSkyAt(chunk, site, t, rotation);
      return;
    }

    const file = ephemeris.fileFor(t.tdbSec);
    if (!pendingChunk || pendingChunk.file !== file) {
      pendingChunk?.abort.abort();
      const request: NonNullable<typeof pendingChunk> = { file, abort: new AbortController() };
      pendingChunk = request;
      void ephemeris.prepare(t.tdbSec, request.abort.signal).catch((error: Error) => { request.error = error; });
      return;
    }
    if (!pendingChunk.error) return;
    chunkError = pendingChunk.error.message;
    pendingChunk = undefined;
    status.textContent = chunkError;
    state.rate = 0;
    if (sky) state.utcMs = sky.instant.utcMs;
    else {
      failedTime = state.utcMs;
      document.body.dataset.error = chunkError;
    }
  };

  let timer = 0, callback = 0;
  /** The next animation callback, after `delay` ms in which the browser may rest as well. */
  const schedule = (delay = 0) => {
    clearTimeout(timer);
    if (delay) timer = window.setTimeout(() => schedule(), delay);
    else callback ||= requestAnimationFrame(frame);
  };

  const frame = (now: number) => {
    callback = 0;
    if (renderer.lost) return;
    const moving = now < ui.motionUntil;
    const still = stillness?.until(now, moving, state.rate) ?? 0;
    // A refresh early, so that the picture does not outstay its time.
    schedule(still > 100 ? still - 17 : 0);
    if (document.hidden || !renderer.surface.cssWidth || !renderer.surface.cssHeight) {
      last = now;
      return;
    }
    if (presentation && !presentation.due(now, moving, still, devicePixelRatio)) return;
    const dt = Math.min(0.25, Math.max(0, (now - last) / 1000));
    last = now;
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
    track(sky, state.view, apparent);
    const cpuStart = import.meta.env.DEV ? performance.now() : 0;
    const options = state.options;
    renderer.render(sky, state.view, options, dt, now / 1000, presentation?.scale);
    presentation?.submitted(renderer.device.queue.onSubmittedWorkDone());
    updateAssets ??= followSceneAssets(renderer);
    clock.assetsPending = updateAssets(options);
    if (import.meta.env.DEV) measure?.(now, dt, cpuStart);
    ui.update(sky, now);
    labels.draw(sky, renderer, options, state.labels, ui.adaptedLuminance);
    // The first frame can precede readiness while the view's data and textures arrive.
    if (++clock.frames >= 3 && !pendingChunk && !renderer.stars.pending && !clock.assetsPending && !document.body.dataset.ready) {
      document.body.dataset.ready = '1';
      performance.mark(READY);
    }
  };
  schedule();
}
