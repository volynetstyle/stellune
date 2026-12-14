import { direction, isStar, lookup, record, resolve, type ObjectId } from '../astro/catalog.ts';
import { horizontal } from '../astro/earth.ts';
import { observeSky, type Sky } from '../astro/sky.ts';
import { instant } from '../astro/time.ts';
import type { Vec3 } from '../astro/vec.ts';
import { query, state, status } from './settings.ts';
import type { World } from './world.ts';
import type { Controls } from './controls.ts';
import type { Labels } from './labels.ts';
import type { skyFinder } from './finder.ts';

export interface Clock {
  frames: number;
  sky?: Sky;
  lookAt?: string;
  assetsPending?: boolean;
}

export function startClock(
  { renderer, ephemeris, ephemerisStartup, catalog, updateAssets }: World,
  ui: Controls,
  labels: Labels,
  track: ReturnType<typeof skyFinder>,
  clock: Clock,
  measure?: (now: number, dt: number, start: number) => void,
) {
  const apparent = (dir: Vec3) => renderer.apparent(dir, state.options.refraction);
  const rotation = { dut1: NaN, xp: NaN, yp: NaN };
  let sky: Sky | undefined;
  let last = performance.now();
  let pendingChunk: { file?: string; abort: AbortController; error?: Error } | undefined;
  let failedTime: number | undefined;
  let failedChunk = false;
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

  const frame = (now: number) => {
    requestAnimationFrame(frame);
    const dt = Math.min(0.25, Math.max(0, (now - last) / 1000));
    last = now;
    if (
      document.hidden ||
      !renderer.surface.cssWidth ||
      !renderer.surface.cssHeight
    )
      return;
    if (failedTime !== undefined && failedTime !== state.utcMs) failedTime = undefined;
    const next = state.utcMs + dt * state.rate * 1000;
    const changed =
      !sky ||
      sky.instant.utcMs !== next ||
      sky.site !== state.place.site ||
      rotation.dut1 !== state.dut1 ||
      rotation.xp !== state.xp ||
      rotation.yp !== state.yp;
    if (!changed) {
      pendingChunk?.abort.abort();
      pendingChunk = undefined;
    } else if (failedTime !== state.utcMs) {
      const tdb = instant(next, state.dut1).tdbSec;
      if (!ephemeris.ready(tdb)) {
        const file = ephemeris.fileFor(tdb);
        if (!pendingChunk || pendingChunk.file !== file) {
          pendingChunk?.abort.abort();
          const request = pendingChunk = { file, abort: new AbortController(), error: undefined as Error | undefined };
          void ephemeris.prepare(tdb, request.abort.signal).catch((error: Error) => { request.error = error; });
        } else if (pendingChunk.error) {
          const { error } = pendingChunk;
          pendingChunk = undefined;
          status.textContent = error.message;
          failedChunk = true;
          state.rate = 0;
          if (sky) state.utcMs = sky.instant.utcMs;
          else {
            failedTime = state.utcMs;
            document.body.dataset.error = error.message;
          }
        }
      } else {
        pendingChunk?.abort.abort();
        pendingChunk = undefined;
        if (!sky || failedChunk) status.textContent = '';
        failedTime = undefined;
        failedChunk = false;
        delete document.body.dataset.error;
        state.utcMs = next;
        rotation.dut1 = state.dut1;
        rotation.xp = state.xp;
        rotation.yp = state.yp;
        sky = clock.sky = observeSky(ephemeris, state.place.site, next, rotation);
      }
    }
    if (!ephemerisStartup.signal.aborted) ephemerisStartup.abort();
    // While a replacement chunk loads, the last evaluated sky still responds to camera and UI changes.
    if (!sky) return;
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
    renderer.render(sky, state.view, state.options, dt, now / 1000);
    clock.assetsPending = updateAssets(sky);
    if (import.meta.env.DEV) measure?.(now, dt, cpuStart);
    ui.update(sky, now);
    labels.draw(sky, renderer, state.labels, ui.adaptedLuminance);
    // The first frame can precede readiness while the view's data and textures arrive.
    if (++clock.frames >= 3 && !pendingChunk && !renderer.stars.pending && !clock.assetsPending && !document.body.dataset.ready)
      document.body.dataset.ready = '1';
  };
  requestAnimationFrame(frame);
}
