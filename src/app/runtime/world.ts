import { latest } from 'quant-dom';
import { computed, peek, read, set, signal } from 'reflex-quant';
import { parseJson } from '../../asset.ts';
import { PLANETS } from '../../astro/bodies.ts';
import { Ephemeris, type EphemerisManifest } from '../../astro/ephemeris.ts';
import { catalogFrom, type CatalogMeta } from '../../astro/catalog.ts';
import { gunzip, readPacked } from '../../astro/packed.ts';
import { compileScene } from '../../astro/scene.ts';
import { Archive, type ArchivePage } from '../../astro/archive.ts';
import { StarSurvey } from '../../astro/survey.ts';
import { instant } from '../../astro/time.ts';
import { readAsset } from '../../network.ts';
import { PLANET_MAPS } from '../../physics/planetMapData.ts';
import { placePhysicsOffThread } from '../../render/atmosphere.ts';
import { RenderState } from '../../render/frame.ts';
import { loadPlanetMap, mapShows } from '../../render/planetMaps.ts';
import { milkyWayVisible, type Options } from '../../render/state.ts';
import { createDevice } from '../../render/gpu.ts';
import { decode } from '../../render/decode.ts';
import { destroyLandscape, loadLandscape } from '../../render/landscape.ts';
import { destroyStarlight, loadMilkyWay, loadMoonAlbedo } from '../../render/scene.ts';
import { root } from '../../roots.ts';
import { archiveOpen, meetArchive, pageShelf, readRange } from '../../services/archive.ts';
import type { Clock } from './clock.ts';
import { anyAir, keptAir } from './keptAir.ts';
import { follow } from './loss.ts';
import { recover } from './recover.ts';
import { $, landscapeId, standing, state } from '../state/settings.ts';
import { landscapeCredit, message } from '../state/shown.ts';

/** Gaia DR4 where our own files end. Its pages are unpacked off this thread. */
const gaia = () =>
  new Archive(
    readAsset,
    readRange,
    (pages, rows, first, known, signal) =>
      decode<ArchivePage>({ kind: 'page of Gaia', pages, rows, first, known }, signal, pages),
    pageShelf,
    meetArchive,
  );

export type World = Awaited<ReturnType<typeof loadWorld>>;
export async function loadWorld(clock: Clock) {
  set(message, 'Starting WebGPU…');
  const place = peek(standing);
  // The renderer fetches the tiles of the first view once it has a sky to draw.
  const survey = StarSurvey.open(readAsset, undefined, archiveOpen() ? gaia() : undefined);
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
  // The atmosphere computes the same if the worker fails.
  const physics = placePhysicsOffThread(place).catch(() => undefined);
  const kept = anyAir(),
    canvas = $<HTMLCanvasElement>('sky');
  const device = createDevice().then((device) => {
    // Before the GPU has work: it may be lost over the tables.
    clock.answers = device.queue.onSubmittedWorkDone();
    recover(device, clock);
    const begun = RenderState.begin(device, canvas, state.view.fov, kept);
    void follow('shaders', begun.pipelines);
    return { device, begun, store: keptAir(device) };
  });
  // The tables of the place wait for nothing but their own programs and physics.
  const tables = follow(
    'tables of the place',
    device.then(async ({ begun, store }) => (await begun.atmosphere).check(place, await physics, { follow, store })),
  );
  const render = Promise.all([device, survey]).then(([{ device, begun }, stars]) =>
    RenderState.create(device, canvas, stars, compileScene(), begun),
  );
  try {
    const [{ store }, renderer, stars, packed, ephemeris, made] = await Promise.all([
      device,
      render,
      survey,
      packedCatalog,
      ephemerisLoad,
      tables,
    ]);
    const catalog = catalogFrom(stars, readAsset, packed);
    return { renderer, store, ephemeris, ephemerisStartup, catalog, air: renderer.received(made) };
  } catch (error) {
    ephemerisStartup.abort();
    throw error;
  }
}

/** Start after the first submission, so the visible star tiles are requested first. */
export function followSceneAssets(renderer: RenderState) {
  const { device, frame } = renderer;
  // The other switches of the options do not start its loading anew.
  const wanted = computed(() => (state.options.terrain ? read(landscapeId) : undefined));
  const landscape = latest(
    (signal) => {
      const id = read(wanted);
      if (id === undefined || id === renderer.landscapeId) return;
      return follow('landscape ' + id, loadLandscape(device, id, signal, renderer.pace));
    },
    (asset) => {
      renderer.setLandscape(asset);
      set(landscapeCredit, asset.credit);
    },
    { late: destroyLandscape, fail: (error) => set(message, error.message) },
  );
  const milkyWay = loadWhenVisible(
    (signal) => follow('Milky Way', loadMilkyWay(device, signal, renderer.pace)),
    (light) => renderer.setMilkyWay(light),
    destroyStarlight,
  );
  const moon = loadWhenVisible(
    (signal) => follow('map of the Moon', loadMoonAlbedo(device, signal, renderer.pace)),
    ({ texture, map }) => renderer.setMoonAlbedo(texture, map),
    ({ texture }) => texture.destroy(),
  );
  const planets = PLANETS.map(({ name }) =>
    PLANET_MAPS[name]
      ? loadWhenVisible(
          (signal) =>
            follow(
              'map of ' + name,
              Promise.all([
                loadPlanetMap(device, name, signal, renderer.pace),
                follow('programs of the mapped planets', renderer.points.maps.compile()),
              ]).then(([asset]) => asset),
            ),
          (asset) => renderer.setPlanetMap(name, asset),
          ({ texture }) => texture.destroy(),
        )
      : undefined,
  );
  /** The planets seen as discs. Tells whether the map of one is on its way. */
  const discsPending = ({ planetMaps }: Options) => {
    const { sky } = frame.lighting;
    let pending = false;
    if (sky && planetMaps !== false)
      for (let i = 0; i < planets.length; i++) {
        const p = sky.planets[i]!;
        const seen = mapShows(p, frame.view) && p.direction[2] >= frame.horizonSin - 0.012;
        if (planets[i]?.(seen)) pending = true;
      }
    return pending;
  };
  return (options: Options) => {
    const { view, horizonSin } = frame;
    const seesSky = view.highestSin >= horizonSin - 0.02;
    // The Moon also lights the atmosphere and terrain outside the field of view.
    const physicalRadius = frame.lighting.moon.angularRadius;
    const lunarRadius = seesSky ? Math.max(physicalRadius, frame.moonDrawn.angularRadius) : physicalRadius;
    const moonPending = moon(frame.moonApparent[2] + lunarRadius >= horizonSin);
    const milkyWayPending = milkyWay(milkyWayVisible(frame, options));
    const planetPending = discsPending(options);
    return moonPending || landscape() || milkyWayPending || planetPending;
  };
}

/** Once a texture arrives it stays resident. What has been asked for comes, also if nothing of it is in view by then: when
 *  time is thrown about, a night is shorter than the way of a map, and each would begin it anew. A failed request can be
 *  retried on the next appearance. */
function loadWhenVisible<T>(
  load: (signal: AbortSignal) => Promise<T>,
  take: (asset: T) => void,
  late: (asset: T) => void,
) {
  const wanted = signal(false);
  let installed = false;
  const loading = latest(
    (signal) => (read(wanted) && !installed ? load(signal) : undefined),
    (asset) => {
      installed = true;
      take(asset);
    },
    { late, fail: (error) => console.warn(error.message) },
  );
  return (visible: boolean) => {
    set(wanted, visible || loading());
    return visible && loading();
  };
}
