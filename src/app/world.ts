import { effect, read } from 'reflex-quant';
import { Ephemeris, type EphemerisManifest } from '../astro/ephemeris.ts';
import { catalogFrom, type CatalogMeta } from '../astro/catalog.ts';
import { gunzip, readPacked } from '../astro/packed.ts';
import type { Sky } from '../astro/sky.ts';
import { StarSurvey } from '../astro/survey.ts';
import { instant } from '../astro/time.ts';
import { placePhysicsOffThread } from '../render/atmosphere.ts';
import { RenderState } from '../render/frame.ts';
import { createDevice } from '../render/gpu.ts';
import { destroyLandscape, loadLandscape } from '../render/landscape.ts';
import { loadMilkyWay, loadMoonAlbedo } from '../render/scene.ts';
import { dataFile, skyFile } from './data.ts';
import { $, landscapeId, state, status } from './settings.ts';

export type World = Awaited<ReturnType<typeof loadWorld>>;
export async function loadWorld() {
  status.textContent = 'Starting WebGPU…';
  // The renderer fetches the tiles of the first view once it has a sky to draw.
  const survey = StarSurvey.open(skyFile);
  const packedCatalog = skyFile('catalog.bin')
    .then(gunzip)
    .then((bytes) => readPacked<CatalogMeta>(bytes));
  // The clock takes over the starting chunk when it first evaluates the requested date.
  const ephemerisStartup = new AbortController();
  const ephemerisLoad = dataFile('ephemeris/manifest.json')
    .then((bytes) => JSON.parse(new TextDecoder().decode(bytes)) as EphemerisManifest)
    .then((manifest) => {
      const e = new Ephemeris(manifest, (file, signal) => dataFile('ephemeris/' + file, signal, 0));
      e.prepare(instant(state.utcMs, state.dut1).tdbSec, ephemerisStartup.signal).catch(() => {});
      return e;
    });
  // setPlace computes the same atmosphere and refraction tables if the worker fails.
  const placeLoad = placePhysicsOffThread(state.place).catch(() => undefined);
  const render = Promise.all([createDevice(), survey]).then(([device, stars]) =>
    RenderState.create(device, $<HTMLCanvasElement>('sky'), stars),
  );
  try {
    const [renderer, stars, packed, ephemeris, physics] = await Promise.all([render, survey, packedCatalog, ephemerisLoad, placeLoad]);
    const catalog = catalogFrom(stars, skyFile, packed);
    return { renderer, ephemeris, ephemerisStartup, catalog, physics, updateAssets: followSceneAssets(renderer) };
  } catch (error) {
    ephemerisStartup.abort();
    throw error;
  }
}

function followSceneAssets(renderer: RenderState) {
  const { device, frame } = renderer;
  const credit = $('landCredit');
  const landscape = followAsset(
    (id, signal) => loadLandscape(device, id, signal),
    (asset) => {
      renderer.setLandscape(asset);
      credit.textContent = asset.credit;
    },
    destroyLandscape,
    (error) => { status.textContent = error.message; },
  );
  const wantedLandscape = () => (state.options.terrain ? read(landscapeId) : undefined);
  let watchingLandscape = false;
  const milkyWay = followAsset(
    (_, signal) => loadMilkyWay(device, signal),
    (texture) => renderer.setMilkyWay(texture),
    (texture) => texture.destroy(),
  );
  const moon = followAsset(
    (_, signal) => loadMoonAlbedo(device, signal),
    ({ texture, map }) => renderer.setMoonAlbedo(texture, map),
    ({ texture }) => texture.destroy(),
  );
  return (sky: Sky) => {
    if (!watchingLandscape) {
      watchingLandscape = true;
      effect(() => { landscape(wantedLandscape()); });
    }
    const { options } = state;
    const { view, horizonSin } = frame;
    const corner = view.k * Math.atan(Math.hypot(view.width, view.height) * view.pixelAngle / (2 * view.k));
    const seesSky = view.elevation + corner >= Math.asin(Math.max(-1, horizonSin - 0.02));
    // The Moon also lights the atmosphere and terrain outside the field of view.
    const lunarRadius = seesSky ? Math.max(sky.moon.angularRadius, frame.moonRadius) : sky.moon.angularRadius;
    const moonPending = moon(frame.moonApparent[2] + lunarRadius >= horizonSin ? 'moon' : undefined);
    const landscapePending = landscape(wantedLandscape());
    const milkyWayPending = milkyWay(options.milkyWay && options.milkyWayScale > 0 && seesSky && frame.sunApparent[2] <= horizonSin
      ? 'milky way' : undefined);
    return moonPending || landscapePending || milkyWayPending;
  };
}

/** Keeps the last installed asset available while a replacement is in flight. */
function followAsset<T>(
  load: (key: string, signal: AbortSignal) => Promise<T>,
  install: (asset: T) => void,
  destroy: (asset: T) => void,
  report: (error: Error) => void = (error) => console.warn(error.message),
) {
  let wanted: string | undefined, installed: string | undefined, pending: AbortController | undefined;
  return (key: string | undefined) => {
    if (key === wanted) return !!pending;
    wanted = key;
    pending?.abort();
    pending = undefined;
    if (key === undefined || key === installed) return false;
    const request = pending = new AbortController();
    void load(key, request.signal).then((asset) => {
      if (request.signal.aborted) return destroy(asset);
      install(asset);
      installed = key;
    }).catch((error: Error) => {
      if (!request.signal.aborted) report(error);
    }).finally(() => {
      if (pending === request) pending = undefined;
    });
    return true;
  };
}
