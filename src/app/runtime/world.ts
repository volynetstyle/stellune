import { computed, effect, peek, read, set } from 'reflex-quant';
import { parseJson } from '../../asset.ts';
import { Ephemeris, type EphemerisManifest } from '../../astro/ephemeris.ts';
import { catalogFrom, type CatalogMeta } from '../../astro/catalog.ts';
import { gunzip, readPacked } from '../../astro/packed.ts';
import { compileScene } from '../../astro/scene.ts';
import { StarSurvey } from '../../astro/survey.ts';
import { instant } from '../../astro/time.ts';
import { readAsset } from '../../network.ts';
import { placePhysicsOffThread } from '../../render/atmosphere.ts';
import { RenderState } from '../../render/frame.ts';
import { milkyWayVisible, type Options } from '../../render/state.ts';
import { createDevice } from '../../render/gpu.ts';
import { destroyLandscape, loadLandscape } from '../../render/landscape.ts';
import { loadMilkyWay, loadMoonAlbedo } from '../../render/scene.ts';
import { root } from '../../roots.ts';
import { follow } from './loss.ts';
import { $, landscapeId, standing, state } from '../state/settings.ts';
import { landscapeCredit, message } from '../state/shown.ts';

export type World = Awaited<ReturnType<typeof loadWorld>>;
export async function loadWorld() {
  set(message, 'Starting WebGPU…');
  const place = peek(standing);
  // The renderer fetches the tiles of the first view once it has a sky to draw.
  const survey = StarSurvey.open(readAsset);
  const packedCatalog = readAsset(root('data/sky/catalog.bin'))
    .then(gunzip)
    .then((bytes) => readPacked<CatalogMeta>(bytes));
  // The clock takes over the starting chunk when it first evaluates the requested date.
  const ephemerisStartup = new AbortController();
  const ephemerisLoad = readAsset(root('data/ephemeris/manifest.json'))
    .then(parseJson<EphemerisManifest>)
    .then((manifest) => {
      const e = new Ephemeris(manifest, (chunk, signal) => readAsset(chunk, signal, 0));
      e.prepare(instant(state.utcMs, state.dut1).tdbSec, ephemerisStartup.signal).catch(() => {});
      return e;
    });
  // preparePlace computes the same atmosphere and refraction tables if the worker fails.
  const placeLoad = placePhysicsOffThread(place).catch(() => undefined);
  const render = Promise.all([createDevice(), survey]).then(([device, stars]) =>
    follow('shaders', RenderState.create(device, $<HTMLCanvasElement>('sky'), stars, compileScene())),
  );
  try {
    const [renderer, stars, packed, ephemeris, physics] = await Promise.all([
      render,
      survey,
      packedCatalog,
      ephemerisLoad,
      placeLoad,
    ]);
    const catalog = catalogFrom(stars, readAsset, packed);
    return { renderer, ephemeris, ephemerisStartup, catalog, place, physics };
  } catch (error) {
    ephemerisStartup.abort();
    throw error;
  }
}

/** Start after the first submission, so the visible star tiles are requested first. */
export function followSceneAssets(renderer: RenderState) {
  const { device, frame } = renderer;
  const wantedLandscape = computed(() => (state.options.terrain ? read(landscapeId) : undefined));
  let landscapePending = false;
  effect(() => {
    const id = read(wantedLandscape);
    if (id === undefined || id === renderer.landscapeId) return;
    const request = new AbortController();
    landscapePending = true;
    void follow('landscape ' + id, loadLandscape(device, id, request.signal))
      .then((asset) => {
        if (request.signal.aborted) return destroyLandscape(asset);
        renderer.setLandscape(asset);
        set(landscapeCredit, asset.credit);
      })
      .catch((error: Error) => {
        if (!request.signal.aborted) set(message, error.message);
      })
      .finally(() => {
        if (!request.signal.aborted) landscapePending = false;
      });
    return () => {
      request.abort();
      landscapePending = false;
    };
  });

  const milkyWay = loadWhenVisible(async (signal) => {
    const texture = await follow('Milky Way', loadMilkyWay(device, signal));
    if (signal.aborted) return texture.destroy();
    renderer.setMilkyWay(texture);
  });
  const moon = loadWhenVisible(async (signal) => {
    const { texture, map } = await follow('map of the Moon', loadMoonAlbedo(device, signal));
    if (signal.aborted) return texture.destroy();
    renderer.setMoonAlbedo(texture, map);
  });
  return (options: Options) => {
    const { view, horizonSin } = frame;
    const seesSky = view.highestSin >= horizonSin - 0.02;
    // The Moon also lights the atmosphere and terrain outside the field of view.
    const physicalRadius = frame.lighting.moon.angularRadius;
    const lunarRadius = seesSky ? Math.max(physicalRadius, frame.moonRadius) : physicalRadius;
    const moonPending = moon(frame.moonApparent[2] + lunarRadius >= horizonSin);
    const milkyWayPending = milkyWay(milkyWayVisible(frame, options));
    return moonPending || landscapePending || milkyWayPending;
  };
}

/** Once a texture arrives it stays resident. A failed request can be retried on the next appearance. */
function loadWhenVisible(load: (signal: AbortSignal) => Promise<void>) {
  let installed = false,
    wanted = false,
    request: AbortController | undefined;
  return (visible: boolean) => {
    if (installed || visible === wanted) return request !== undefined;
    wanted = visible;
    if (!visible) {
      request?.abort();
      request = undefined;
      return false;
    }
    const loading = (request = new AbortController());
    void load(loading.signal).then(
      () => {
        if (request !== loading) return;
        installed = true;
        request = undefined;
      },
      (error: Error) => {
        if (request !== loading) return;
        request = undefined;
        console.warn(error.message);
      },
    );
    return true;
  };
}
