import { effect, read } from 'reflex-quant';
import { Ephemeris, type EphemerisManifest } from '../astro/ephemeris.ts';
import { catalogFrom, type CatalogMeta } from '../astro/catalog.ts';
import { gunzip, readPacked } from '../astro/packed.ts';
import { instant } from '../astro/time.ts';
import { dataFile, skyFile } from './data.ts';
import { loadMilkyWay, loadMoonAlbedo } from '../render/scene.ts';
import { placePhysicsOffThread } from '../render/atmosphere.ts';
import { StarSurvey } from '../astro/survey.ts';
import { createDevice } from '../render/gpu.ts';
import { destroyLandscape, loadLandscape, type Landscape } from '../render/landscape.ts';
import { RenderState } from '../render/frame.ts';
import { $, landscapeId, state, status } from './settings.ts';

export type World = Awaited<ReturnType<typeof loadWorld>>;
export async function loadWorld() {
  status.textContent = 'Starting WebGPU…';
  // The data that needs no GPU is requested while the device starts (the page preloads most of it). The survey's
  // brightest level (V < 6, 12 tiles) is loaded before the first frame, for the star labels; the rest arrives as
  // views need it.
  const survey = StarSurvey.open(skyFile).then(async (s) => (await Promise.all(s.levels[0]!.tiles.map((t) => s.fetch(t))), s));
  // What every object is and is called (tools/build-catalog.mts), read while the device starts.
  const packedCatalog = skyFile('catalog.bin').then(gunzip).then((bytes) => readPacked<CatalogMeta>(bytes));
  // The ephemeris chunk of the starting time is fetched as soon as the manifest names it; the first frame waits for
  // it, and reports its error.
  const ephemerisLoad = dataFile('ephemeris/manifest.json')
    .then((bytes) => JSON.parse(new TextDecoder().decode(bytes)) as EphemerisManifest)
    .then((manifest) => {
      const e = new Ephemeris(manifest, (file) => dataFile('ephemeris/' + file));
      e.prepare(instant(state.utcMs, state.dut1).tdbSec).catch(() => {});
      return e;
    });
  // The place's atmosphere column and refraction table are computed in a worker meanwhile (setPlace computes them
  // itself if the worker fails).
  const placeLoad = placePhysicsOffThread(state.place).catch(() => undefined);
  // The textures are fetched and decoded while the device starts, and uploaded once it has; without WebGPU at all
  // nothing is fetched for them.
  const gpu = createDevice();
  gpu.then(() => (status.textContent = 'Loading the sky…'), () => {});
  const textures = (navigator.gpu ? Promise.resolve() : gpu).then(() =>
    Promise.all([loadMilkyWay(gpu), loadMoonAlbedo(gpu), loadLandscape(gpu, read(landscapeId))]));
  // Every request is awaited below, so a failure before then is reported once, there.
  for (const p of [survey, packedCatalog, ephemerisLoad, textures]) p.catch(() => {});
  const device = await gpu;
  const canvas = $<HTMLCanvasElement>('sky');
  const [stars, packed, [milkyWay, moon, landscape]] = await Promise.all([survey, packedCatalog, textures]);
  const ephemeris = await ephemerisLoad;
  const catalog = catalogFrom(stars, skyFile, packed);
  const renderer = await RenderState.create(device, canvas, { survey: stars, milkyWay, moonAlbedo: moon.texture, moonMap: moon.map, landscape });
  followLandscape(renderer, landscape);
  return { renderer, ephemeris, catalog, physics: await placeLoad };
}

// Each change retires the previous request, including A → B → A while both decoders are busy.
function followLandscape(renderer: RenderState, initial: Landscape) {
  const credit = $('landCredit');
  credit.textContent = initial.credit;
  effect(() => {
    const id = read(landscapeId);
    if (id === renderer.landscapeId) return;
    let active = true;
    loadLandscape(renderer.device, id).then((landscape) => {
      if (!active) return destroyLandscape(landscape);
      renderer.setLandscape(landscape);
      credit.textContent = landscape.credit;
    }).catch((error: Error) => {
      if (active) status.textContent = error.message;
    });
    return () => { active = false; };
  });
}
