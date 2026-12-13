// The application: one observer at one place, looking around and through time.
import { Ephemeris, type EphemerisManifest } from '../astro/ephemeris.ts';
import { horizontal, type Site } from '../astro/earth.ts';
import { observeSky, type Sky } from '../astro/sky.ts';
import { Overlays } from './overlays.ts';
import { skyFinder } from './finder.ts';
import {
  brightNamed, catalogFrom, direction, isStar, lookup, objectName, objectType, record, resolve, type Catalog, type CatalogMeta,
  type ObjectId,
} from '../astro/catalog.ts';
import { gunzip, readPacked } from '../astro/packed.ts';
import { instant } from '../astro/time.ts';
import { DEG, type Vec3 } from '../astro/vec.ts';
import { CLEAR_SKY, type AtmosphereSettings } from '../physics/atmosphere.ts';
import { dataFile, loadMilkyWay, loadMoonAlbedo, placePhysicsOffThread, skyFile } from '../render/assets.ts';
import { StarSurvey } from '../astro/survey.ts';
import { moonDisplayRadius } from '../render/display.ts';
import { createDevice } from '../render/gpu.ts';
import { loadLandscape, type Landscape } from '../render/landscape.ts';
import { observerFrom } from '../render/observer.ts';
import { LANDSCAPE_NAMES, LANDSCAPES, landscapeFor, landscapeNamed, type LandscapeId } from './landscapes.ts';
import { centrePixelAngle, projection, projectInto, unproject, type View } from '../render/projection.ts';
import { Renderer, type Options, type Place } from '../render/renderer.ts';

const PRESETS: (Site & { name: string })[] = [
  { name: 'Kyiv', latitude: 50.4501, longitude: 30.5234, height: 179 },
  { name: 'Lviv', latitude: 49.8397, longitude: 24.0297, height: 296 },
  { name: 'Greenwich', latitude: 51.4769, longitude: 0, height: 46 },
  { name: 'Teide', latitude: 28.3006, longitude: -16.5106, height: 2390 },
  { name: 'Atacama', latitude: -24.6272, longitude: -70.4042, height: 2635 },
  { name: 'Sydney', latitude: -33.8688, longitude: 151.2093, height: 58 },
  { name: 'Tromsø', latitude: 69.6492, longitude: 18.9553, height: 10 },
  { name: 'Quito', latitude: -0.1807, longitude: -78.4678, height: 2850 },
];

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = $('status');
const query = new URLSearchParams(location.search);
const num = (key: string, fallback: number, min = -Infinity, max = Infinity, q = query) => {
  const raw = q.get(key)?.trim();
  const value = raw ? Number(raw) : NaN;
  return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
};
const flag = (key: string, fallback: boolean, q = query) => (q.has(key) ? q.get(key) !== '0' : fallback);
const requestedTime = query.get('t');
const explore = location.pathname.startsWith(import.meta.env.BASE_URL + 'explore');
const initialTime = requestedTime ? Date.parse(requestedTime) :
  explore ? Date.parse('2026-08-12T21:30:00Z') : Date.now();

// ---------------------------------------------------------------- state
const state = {
  utcMs: Number.isFinite(initialTime) ? initialTime : Date.now(),
  rate: num('rate', explore ? 0 : 1),
  view: { azimuth: num('az', 180) % 360 * DEG, elevation: num('el', 20, -90, 90) * DEG, fov: num('fov', 70, 0.2, 150) * DEG } as View,
  options: {
    terrain: flag('terrain', true), milkyWay: flag('milkyway', true), refraction: flag('refraction', true),
    glare: flag('glare', true), mesopic: flag('mesopic', true), chromatic: flag('chromatic', true), eye: flag('eye', true),
    seeing: 2, darkSkyLimit: 6.5, milkyWayScale: 1, observer: observerFrom(query),
    ...(import.meta.env.DEV ? { geometry: flag('geometry', false) } : {}),
  } as Options,
  place: {
    site: {
      latitude: num('lat', PRESETS[0]!.latitude, -90, 90), longitude: num('lon', PRESETS[0]!.longitude, -180, 180),
      height: num('h', PRESETS[0]!.height, -400, 8000),
    },
    eyeHeight: 1.7,
    atmosphere: {
      ...CLEAR_SKY, aerosolDepth: num('aod', CLEAR_SKY.aerosolDepth, 0, 0.6), ozone: num('ozone', CLEAR_SKY.ozone, 0, 450),
    } as AtmosphereSettings,
  } as Place,
  labels: flag('labels', true),
  /** ?land=<id> fixes the landscape; otherwise it follows the place's region. */
  land: (landscapeNamed(query.get('land')) ?? 'auto') as LandscapeId | 'auto',
  dut1: num('dut1', 0),
  xp: num('xp', 0),
  yp: num('yp', 0),
};

const landscapeId = () => (state.land === 'auto' ? landscapeFor(state.place.site.latitude, state.place.site.longitude) : state.land);

// ---------------------------------------------------------------- start
async function start() {
  status.textContent = 'Starting WebGPU…';
  const base = import.meta.env.BASE_URL;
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
      const e = new Ephemeris(manifest, async (file) => (await fetch(`${base}data/ephemeris/${file}`)).arrayBuffer());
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
    Promise.all([loadMilkyWay(gpu), loadMoonAlbedo(gpu), loadLandscape(gpu, landscapeId())]));
  // Every request is awaited below, so a failure before then is reported once, there.
  for (const p of [survey, packedCatalog, ephemerisLoad, textures]) p.catch(() => {});
  const device = await gpu;
  const canvas = $<HTMLCanvasElement>('sky');
  const [stars, packed, [milkyWay, moon, landscape]] = await Promise.all([survey, packedCatalog, textures]);
  const ephemeris = await ephemerisLoad;
  const catalog = catalogFrom(stars, skyFile, packed);
  const renderer = await Renderer.create(device, canvas, { survey: stars, milkyWay, moonAlbedo: moon.texture, moonMap: moon.map, landscape });
  // Dev server only, for the checks and the console (production builds leave all of it out): the readbacks and the
  // pass timer (src/render/inspect.ts), ?bench=<seconds> (time every pass from the start, the per-place work included,
  // then report) and stellune.show below.
  const inspected = import.meta.env.DEV ? (await import('../render/inspect.ts')).inspect(renderer) : undefined;
  const benchSeconds = import.meta.env.DEV ? num('bench', 0) : 0;
  const bench = import.meta.env.DEV && benchSeconds > 0
    ? { timed: inspected!.enableTimer(), frames: [] as number[], cpu: [] as number[], start: 0 } : undefined;
  renderer.setPlace(state.place, await placeLoad);
  status.textContent = '';

  // Another landscape when the place or the choice changes: only the one wanted when it arrives is kept.
  let wanted = landscape.id;
  const credit = (l: Landscape) => ($('landCredit').textContent = l.credit);
  credit(landscape);
  const syncLandscape = () => {
    const id = landscapeId();
    if (id === wanted) return;
    wanted = id;
    loadLandscape(device, id).then((l) => {
      if (wanted !== id) { l.destroy(); return; }
      renderer.setLandscape(l);
      credit(l);
    }).catch((error: Error) => (status.textContent = error.message));
  };

  const overlays = new Overlays(catalog);
  const labels = new Labels(catalog, overlays, $<HTMLCanvasElement>('labels'), brightNamed(catalog, 2));
  const ui = new Controls(renderer, syncLandscape);
  const track = skyFinder(catalog, overlays, renderer, state);
  const apparent = (dir: Vec3) => renderer.apparent(dir, state.options.refraction);
  let rotation: { dut1: number; xp: number; yp: number } | undefined;
  let sky: Sky | undefined;
  let last = performance.now();
  let frames = 0;
  let pendingChunk: Promise<unknown> | undefined;
  let failedTime: number | undefined;
  let lookAt = query.get('look') ?? undefined;
  if (import.meta.env.DEV) {
  /** Checks: another scene in the same page (time, view, switches and look=, as in the URL), with the eye adapted
   *  afresh; resolves a few frames later. The place, the landscape and the GPU resources are kept. */
  const show = (text: string) => {
    // The capture harness also records diagnostics for scenes with no labels or open panel.
    ui.captureReadout = true;
    const q = new URLSearchParams(text);
    const t = Date.parse(q.get('t') ?? '');
    if (Number.isFinite(t)) ui.jumpTime(t);
    state.rate = num('rate', 0, -Infinity, Infinity, q);
    state.view = { azimuth: (num('az', 180, -Infinity, Infinity, q) % 360) * DEG, elevation: num('el', 20, -90, 90, q) * DEG, fov: num('fov', 70, 0.2, 150, q) * DEG };
    const o = state.options;
    o.terrain = flag('terrain', true, q); o.milkyWay = flag('milkyway', true, q); o.refraction = flag('refraction', true, q);
    o.glare = flag('glare', true, q); o.mesopic = flag('mesopic', true, q); o.chromatic = flag('chromatic', true, q);
    o.eye = flag('eye', true, q); o.geometry = flag('geometry', false, q); o.observer = observerFrom(q);
    state.labels = flag('labels', true, q);
    lookAt = q.get('look') ?? undefined;
    // Adapt again once the new scene is on screen: a narrow field adapts to what the last frame shows.
    const after = (n: number) => new Promise<void>((resolve) => {
      const until = frames + n;
      const wait = () => (frames >= until && !renderer.stars.pending ? resolve() : requestAnimationFrame(wait));
      wait();
    });
    return after(2).then(() => { renderer.readapt(); return after(3); });
  };
  // For checks and the console: the renderer with its readbacks, the state, and the sky of the last frame.
  (window as unknown as { stellune: unknown }).stellune = { renderer: inspected, state, show, overlays, catalog, get sky() { return sky; } };
  }
  /** ?look=<any designation>: centre the view on the object once. What is loaded answers at once, the rest later. */
  let looking: ObjectId | undefined, request = '';
  const look = (text: string) => {
    request = text;
    // A star is placed by its record: at once if its tile is resident, otherwise once it is fetched.
    const id = lookup(catalog, text)[0];
    looking = id !== undefined && (!isStar(catalog, id) || record(catalog, id)) ? id : undefined;
    if (looking === undefined) void resolve(catalog, text).then((o) => { if (request === text) looking = o; });
  };

  const frame = (now: number) => {
    requestAnimationFrame(frame);
    const dt = Math.min(0.25, Math.max(0, (now - last) / 1000));
    last = now;
    if (document.hidden || !renderer.surface.cssWidth || !renderer.surface.cssHeight || pendingChunk || failedTime === state.utcMs) return;
    const next = state.utcMs + dt * state.rate * 1000;
    if (!sky || sky.instant.utcMs !== next || sky.site !== state.place.site ||
        rotation?.dut1 !== state.dut1 || rotation.xp !== state.xp || rotation.yp !== state.yp) {
      const tdb = instant(next, state.dut1).tdbSec;
      // A manual date change may cross several decades. Never evaluate the new date with the old chunk.
      if (!ephemeris.ready(tdb)) {
        const requested = state.utcMs;
        pendingChunk = ephemeris.prepare(tdb).catch((error: Error) => {
          if (state.utcMs !== requested) return;
          status.textContent = error.message;
          state.rate = 0;
          if (sky) state.utcMs = sky.instant.utcMs;
          else {
            failedTime = requested;
            document.body.dataset.error = error.message;
          }
        }).finally(() => (pendingChunk = undefined));
        return;
      }
      failedTime = undefined;
      if (document.body.dataset.error) delete document.body.dataset.error;
      if (status.firstChild) status.textContent = '';
      state.utcMs = next;
      rotation = { dut1: state.dut1, xp: state.xp, yp: state.yp };
      sky = observeSky(ephemeris, state.place.site, next, rotation);
    }
    if (lookAt !== undefined) {
      look(lookAt);
      lookAt = undefined;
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
    if (import.meta.env.DEV && bench && frames > 3) {
      bench.start ||= now;
      bench.frames.push(dt * 1000);
      bench.cpu.push(performance.now() - cpuStart);
      if (now - bench.start > benchSeconds * 1000 && !document.body.dataset.bench) {
        const stats = (v: number[]) => {
          const s = [...v].sort((a, b) => a - b);
          return { median: s[Math.floor(s.length / 2)]!, p95: s[Math.floor(s.length * 0.95)]!, count: s.length };
        };
        document.body.dataset.bench = JSON.stringify({
          adapter: device.adapterInfo ? `${device.adapterInfo.vendor} ${device.adapterInfo.architecture} ${device.adapterInfo.description}`.trim() : '',
          resolution: [canvas.width, canvas.height],
          timestamps: bench.timed,
          frameInterval: stats(bench.frames),
          cpuRender: stats(bench.cpu),
          passes: renderer.timer?.summary() ?? {},
        });
      }
    }
    ui.update(sky, now);
    labels.draw(sky, renderer, state.labels, ui.adaptedLuminance);
    // Ready once the stars of the first view have arrived.
    if (++frames >= 3 && !renderer.stars.pending && !document.body.dataset.ready) document.body.dataset.ready = '1';
  };
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------- labels
/** How visible a name is to an eye adapted to `adapted` cd/m², fading out as it reaches `limit`. */
const fade = (limit: number, adapted: number) => Math.max(0, Math.min(1, Math.log10(limit / Math.max(adapted, 1e-9))));

class Labels {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly named: ObjectId[];
  /** The labels' names, for the catalogue revision they were read at. */
  private readonly names = new Map<ObjectId, string>();
  private namesRevision = -1;
  /** The named stars' apparent directions (3 per star, NaN while unknown) and what they were computed for. */
  private apparent = new Float64Array(0);
  private apparentFor: { sky?: Sky; table?: unknown; refraction?: boolean; survey: number } = { survey: -1 };
  private readonly at: Vec3 = [0, 0, 0];
  private readonly xy: [number, number] = [0, 0];
  /** What the labels were last drawn for: they are drawn again only when any of it changes. */
  private drawn = {
    sky: undefined as Sky | undefined, table: undefined as unknown, azimuth: 0, elevation: 0, fov: 0, width: 0, height: 0,
    cssWidth: 0, cssHeight: 0, revision: -1, starAlpha: 0, planetAlpha: 0, terrain: false, refraction: false, landscape: '',
  };
  constructor(private readonly catalog: Catalog, private readonly overlays: Overlays, private readonly canvas: HTMLCanvasElement, named: ObjectId[]) {
    this.ctx = canvas.getContext('2d')!;
    this.named = named;
  }
  /** The named stars' apparent directions: they change with the sky, the refraction and the resident tiles only. */
  private placed(sky: Sky, renderer: Renderer) {
    const f = this.apparentFor, table = renderer.refractionTable, refraction = state.options.refraction;
    const survey = this.catalog.survey.revision;
    if (f.sky === sky && f.table === table && f.refraction === refraction && f.survey === survey) return this.apparent;
    if (this.apparent.length !== 3 * this.named.length) this.apparent = new Float64Array(3 * this.named.length);
    for (let i = 0; i < this.named.length; i++) {
      const at = direction(this.catalog, sky, this.named[i]!);
      const a = at ? renderer.apparent(at, refraction) : undefined;
      for (let j = 0; j < 3; j++) this.apparent[3 * i + j] = a ? a[j]! : NaN;
    }
    this.apparentFor = { sky, table, refraction, survey };
    return this.apparent;
  }
  /** Names fade as the adapted eye stops seeing the objects: stars by 3 cd/m², planets by 300 cd/m². */
  draw(sky: Sky, renderer: Renderer, enabled: boolean, adapted: number) {
    const { ctx, canvas } = this;
    const { canvas: image, cssWidth, cssHeight } = renderer.surface;
    const visible = enabled || !!this.overlays.enabled.size || this.overlays.selected !== undefined;
    if (canvas.hidden === visible) canvas.hidden = !visible;
    if (!visible) { this.drawn.sky = undefined; return; }
    const revision = this.overlays.revision;
    const starAlpha = enabled ? fade(3, adapted) * 0.55 : -1, planetAlpha = enabled ? fade(300, adapted) * 0.75 : -1;
    const { view, options } = state, d = this.drawn;
    // At normal clock rates the sky moves by a fraction of a pixel per second.
    // Bound the drift by 16.5 arcseconds/s (diurnal rotation plus lunar motion).
    const drift = d.sky ? Math.abs(sky.instant.utcMs - d.sky.instant.utcMs) * (16.5 * DEG / 3600000) : Infinity;
    if (d.revision === revision && d.sky?.site === sky.site && drift < 0.25 * centrePixelAngle(view.fov, image.height)
      && d.cssWidth === cssWidth && d.cssHeight === cssHeight
      && d.table === renderer.refractionTable && d.azimuth === view.azimuth && d.elevation === view.elevation && d.fov === view.fov && d.width === image.width
      && d.height === image.height && d.starAlpha === starAlpha && d.planetAlpha === planetAlpha && d.terrain === options.terrain
      && d.refraction === options.refraction && d.landscape === renderer.landscapeId) return;
    const resize = canvas.width !== image.width || canvas.height !== image.height;
    this.drawn = {
      sky, revision, table: renderer.refractionTable, azimuth: view.azimuth, elevation: view.elevation, fov: view.fov, width: image.width, height: image.height, cssWidth, cssHeight, starAlpha, planetAlpha,
      terrain: options.terrain, refraction: options.refraction, landscape: renderer.landscapeId,
    };
    if (canvas.width !== image.width) canvas.width = image.width;
    if (canvas.height !== image.height) canvas.height = image.height;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const ratio = canvas.width / cssWidth;
    // Setting a DOM canvas font resolves CSS. Do it only for a new scale
    // or after changing the backing size (which resets the context).
    if (resize || d.cssWidth !== cssWidth) {
      ctx.font = `${11 * ratio}px system-ui, sans-serif`;
      ctx.textBaseline = 'middle';
      ctx.direction = 'ltr';
    }
    this.overlays.draw(ctx,sky,renderer,view,options,ratio);
    if (!enabled) return;
    const horizon = Math.sin(renderer.refractionTable?.horizonApparent ?? 0);
    const camera = projection(state.view, canvas.width, canvas.height), p = this.xy;
    /** Draws a name beside an apparent direction. */
    const place = (apparent: Vec3, text: string, colour: string, offset = 8) => {
      if (apparent[2] < horizon || (state.options.terrain && renderer.terrainHides(apparent))) return;
      if (!projectInto(p, camera, apparent) || p[0] < 0 || p[1] < 0 || p[0] > canvas.width || p[1] > canvas.height) return;
      ctx.fillStyle = colour;
      ctx.fillText(text, p[0] + offset * ratio, p[1]);
    };
    const put = (dir: Vec3, text: string, colour: string, offset = 8) => place(renderer.apparent(dir, state.options.refraction), text, colour, offset);
    const c = this.catalog;
    if (this.namesRevision !== c.revision) {
      this.names.clear();
      this.namesRevision = c.revision;
    }
    const name = (o: ObjectId) => {
      let text = this.names.get(o);
      if (text === undefined) this.names.set(o, (text = objectName(c, o)));
      return text;
    };
    if (starAlpha > 0.02) {
      const placed = this.placed(sky, renderer), at = this.at, colour = `rgba(190, 200, 220, ${starAlpha})`;
      for (let i = 0; i < this.named.length; i++) {
        const o = this.named[i]!;
        if (this.overlays.selected === o || Number.isNaN(placed[3 * i])) continue;
        at[0] = placed[3 * i]!, at[1] = placed[3 * i + 1]!, at[2] = placed[3 * i + 2]!;
        place(at, name(o), colour);
      }
    }
    if (planetAlpha > 0.02) {
      const colour = `rgba(255, 220, 170, ${planetAlpha})`;
      for (const o of this.overlays.bodies) if (objectType(c, o) === 'Planet') put(direction(c, sky, o)!, name(o), colour);
    }
    const moonOffset = moonDisplayRadius(sky, state.view.fov, cssHeight) / centrePixelAngle(state.view.fov, canvas.height) / ratio + 8;
    put(sky.moon.direction, 'Moon', 'rgba(220, 225, 235, 0.75)', moonOffset);
  }
}

// ---------------------------------------------------------------- controls
class Controls {
  /** Dev server only: stellune.show records the readout for scenes with no labels or open panel. */
  declare captureReadout?: boolean;
  private readonly settings = $('settings');
  private readonly datetime = $<HTMLInputElement>('datetime');
  private readonly day = $<HTMLInputElement>('day');
  private readonly clock = $('clock');
  private readonly play = $('play');
  private readonly rates = document.querySelectorAll<HTMLButtonElement>('[data-rate]');
  private readonly month = new Intl.DateTimeFormat('en', { timeZone: 'UTC', month: 'short' });
  private lastSecond = NaN;
  private lastRate = NaN;
  private lastReadout = -Infinity;
  private reading = false;
  private sampledVersion = -1;
  private revision = 0;
  private adaptation?: Float32Array;
  get adaptedLuminance() { return this.adaptation?.[1] ?? 1e4; }
  private placeTimer = 0;
  private placeRequest = 0;

  jumpTime(utcMs: number) {
    state.utcMs = utcMs;
    this.renderer.readapt();
    this.revision++;
    this.adaptation = undefined;
  }

  constructor(private readonly renderer: Renderer, private readonly syncLandscape: () => void) {
    const land = $<HTMLSelectElement>('land');
    land.onchange = () => {
      state.land = (landscapeNamed(land.value) ?? 'auto');
      this.syncPlace();
      syncLandscape();
    };
    const preset = $<HTMLSelectElement>('preset');
    preset.innerHTML = PRESETS.map((p, i) => `<option value="${i}">${p.name}</option>`).join('') + '<option value="-1">Custom</option>';
    preset.onchange = () => {
      const p = PRESETS[Number(preset.value)];
      if (!p) return;
      state.place.site = { latitude: p.latitude, longitude: p.longitude, height: p.height };
      this.syncPlace();
      this.applyPlace(0);
    };
    this.syncPlace();
    for (const id of ['lat', 'lon', 'height']) {
      $<HTMLInputElement>(id).onchange = () => {
        const v = (k: string) => {
          const input = $<HTMLInputElement>(k);
          return Math.max(Number(input.min), Math.min(Number(input.max), Number(input.value)));
        };
        state.place.site = { latitude: v('lat'), longitude: v('lon'), height: v('height') };
        this.syncPlace();
        this.applyPlace(0);
      };
    }
    const slider = (id: string, get: () => number, set: (v: number) => void, format: (v: number) => string) => {
      const input = $<HTMLInputElement>(id), out = $<HTMLOutputElement>(`${id}Out`);
      input.value = String(get());
      out.textContent = format(get());
      input.oninput = () => { set(Number(input.value)); out.textContent = format(Number(input.value)); };
    };
    slider('aod', () => state.place.atmosphere.aerosolDepth, (v) => {
      state.place.atmosphere = { ...state.place.atmosphere, aerosolDepth: v };
      this.applyPlace(250);
    }, (v) => v.toFixed(2));
    slider('ozone', () => state.place.atmosphere.ozone, (v) => {
      state.place.atmosphere = { ...state.place.atmosphere, ozone: v };
      this.applyPlace(250);
    }, (v) => v.toFixed(0));
    for (const key of ['eye', 'terrain', 'milkyWay', 'refraction', 'glare', 'mesopic', 'chromatic'] as const) {
      const box = $<HTMLInputElement>(key);
      box.checked = state.options[key];
      box.onchange = () => (state.options[key] = box.checked);
    }
    const labels = $<HTMLInputElement>('showLabels');
    labels.checked = state.labels;
    labels.onchange = () => (state.labels = labels.checked);

    const { datetime, day, settings } = this;
    datetime.onchange = () => {
      const t = Date.parse(`${datetime.value}Z`);
      if (datetime.validity.valid && Number.isFinite(t)) this.jumpTime(t);
    };
    datetime.onblur = () => { this.lastSecond = NaN; };
    $('now').onclick = () => this.jumpTime(Date.now());
    for (const b of this.rates) b.onclick = () => (state.rate = Number(b.dataset.rate));
    const collapse = $('collapse');
    const scenes = document.querySelector('details')!;
    let focusFrame = 0, focusTimer = 0;
    const toggle = (open = settings.hidden, focus?: HTMLElement) => {
      cancelAnimationFrame(focusFrame);
      clearTimeout(focusTimer);
      if (open) {
        scenes.open = false;
        this.lastReadout = -Infinity;
        if (settings.hidden) datetime.value = new Date(state.utcMs).toISOString().slice(0, 19);
      }
      settings.hidden = !open;
      collapse.setAttribute('aria-expanded', String(open));
      // Let the newly revealed grid item lay out before focus scrolls to it.
      if (focus) focusFrame = requestAnimationFrame(() => {
        focusTimer = window.setTimeout(() => focus.focus(), 0);
      });
    };
    collapse.onclick = () => toggle();
    scenes.ontoggle = () => { if (scenes.open) toggle(false); };
    $('place').onclick = () => toggle(true, preset);
    this.clock.onclick = () => toggle(true, datetime);
    $('live').onclick = () => { this.jumpTime(Date.now()); state.rate = 1; };
    const play = () => { state.rate = state.rate === 0 ? 1 : 0; };
    this.play.onclick = play;
    const stepDay = (delta: number) => {
      const next = state.utcMs + delta * 86400000;
      if (next >= Date.UTC(1900, 0, 1) && next < Date.UTC(2100, 0, 1)) this.jumpTime(next);
    };
    $('previous').onclick = () => stepDay(-1);
    $('next').onclick = () => stepDay(1);
    day.oninput = () => {
      state.rate = 0;
      this.jumpTime(Math.floor(state.utcMs / 86400000) * 86400000 + day.valueAsNumber * 1000);
    };
    // Keep readback at 4 Hz during a drag, then sample the committed time promptly.
    day.onchange = () => { this.lastReadout = -Infinity; };
    window.addEventListener('keydown', (e) => {
      if (document.querySelector('dialog[open]')) return;
      if (e.key === 'Escape') {
        if (!settings.hidden || scenes.open) e.preventDefault();
        toggle(false);
        scenes.open = false;
        return;
      }
      if ((e.target as HTMLElement).matches('input, select')) return;
      if (e.code === 'Space' && !(e.target as HTMLElement).matches('button, summary')) { play(); e.preventDefault(); }
      if (e.key === 'h' || e.key === 'H') toggle();
      if (e.key === 'l' || e.key === 'L') { state.labels = !state.labels; labels.checked = state.labels; }
    });
    this.bindPointer($<HTMLCanvasElement>('sky'));
  }

  private syncPlace() {
    const index = PRESETS.findIndex(p => p.latitude === state.place.site.latitude && p.longitude === state.place.site.longitude);
    $<HTMLSelectElement>('preset').value = String(index);
    $('place').querySelector('span')!.textContent = PRESETS[index]?.name ?? 'Custom';
    $<HTMLInputElement>('lat').value = String(state.place.site.latitude);
    $<HTMLInputElement>('lon').value = String(state.place.site.longitude);
    $<HTMLInputElement>('height').value = String(state.place.site.height);
    const name = (id: LandscapeId) => LANDSCAPE_NAMES[id].split(',')[0];
    const auto = name(landscapeFor(state.place.site.latitude, state.place.site.longitude));
    const land = $<HTMLSelectElement>('land');
    if (!land.options.length) {
      land.add(new Option('', 'auto'));
      for (const id of LANDSCAPES) land.add(new Option(`Landscape: ${name(id)}`, id));
    }
    land.options[0]!.text = `Landscape: auto · ${auto}`;
    land.value = state.land;
  }
  private applyPlace(delay: number) {
    clearTimeout(this.placeTimer);
    const request = ++this.placeRequest;
    this.placeTimer = window.setTimeout(() => {
      // A snapshot: the physics comes from a worker, and is applied only if nothing changed meanwhile.
      const place = { ...state.place, site: { ...state.place.site }, atmosphere: { ...state.place.atmosphere } };
      void placePhysicsOffThread(place).catch(() => undefined).then((physics) => {
        if (request !== this.placeRequest) return;
        this.renderer.setPlace(place, physics);
        this.syncLandscape();
      });
    }, delay);
  }

  private bindPointer(canvas: HTMLCanvasElement) {
    const hint = $('gesture');
    const key = 'stellune-camera-used';
    try { hint.hidden = localStorage.getItem(key) === '1'; } catch { /* Session only. */ }
    const dismiss = () => {
      if (hint.hidden) return;
      hint.hidden = true;
      try { localStorage.setItem(key, '1'); } catch { /* Session only. */ }
    };

    // Both canvases cover the viewport, with their origin at (0, 0). clientX/Y
    // stay in that coordinate system even when a captured pointer leaves the sky.
    const { surface } = this.renderer;
    const point = (e: PointerEvent | WheelEvent) => ({
      x: e.clientX * canvas.width / surface.cssWidth,
      y: e.clientY * canvas.height / surface.cssHeight,
    });
    const zoom = (factor: number) => {
      state.view.fov = Math.min(150 * DEG, Math.max(0.2 * DEG, state.view.fov * factor));
    };
    const fingers = new Map<number, { x: number; y: number }>();
    const gesture = () => {
      const [a, b] = fingers.values();
      if (!a || !b) return;
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
    };
    let anchor: Vec3;
    let distance = 0;
    const grab = () => {
      const pinch = gesture();
      const p = pinch ?? fingers.values().next().value;
      if (p) anchor = unproject(p.x, p.y, state.view, canvas.width, canvas.height);
      distance = pinch?.distance ?? 0;
    };
    canvas.addEventListener('pointerdown', (e) => {
      if (fingers.size >= 2 || e.button !== 0) return;
      fingers.set(e.pointerId, point(e));
      canvas.setPointerCapture(e.pointerId);
      grab();
      dismiss();
    });
    canvas.addEventListener('lostpointercapture', (e) => {
      if (fingers.delete(e.pointerId)) grab();
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!fingers.has(e.pointerId)) return;
      const p = point(e);
      fingers.set(e.pointerId, p);
      const pinch = gesture();
      if (pinch) {
        zoom(distance / pinch.distance);
        distance = pinch.distance;
      }
      const { x, y } = pinch ?? p;
      keepUnder(anchor, x, y, canvas);
    });
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      dismiss();
      const { x, y } = point(e);
      const dir = unproject(x, y, state.view, canvas.width, canvas.height);
      zoom(Math.exp(e.deltaY * 0.0015));
      keepUnder(dir, x, y, canvas);
    }, { passive: false });
  }

  update(sky: Sky, now: number) {
    if (this.lastRate !== state.rate) {
      this.lastRate = state.rate;
      this.play.classList.toggle('playing', state.rate !== 0);
      this.play.ariaLabel = state.rate ? 'Pause' : 'Play';
      for (const b of this.rates) b.setAttribute('aria-pressed', String(Number(b.dataset.rate) === state.rate));
    }
    const second = Math.floor(state.utcMs / 1000);
    if (second !== this.lastSecond) {
      const date = new Date(state.utcMs);
      const iso = date.toISOString();
      if (Math.floor(second / 60) !== Math.floor(this.lastSecond / 60)) {
        this.clock.textContent = `${iso.slice(8, 10)} ${this.month.format(date)} ${iso.slice(0, 4)} · ${iso.slice(11, 16)} UTC`;
      }
      this.lastSecond = second;
      const utc = second - Math.floor(second / 86400) * 86400;
      if (this.day.valueAsNumber !== utc) this.day.valueAsNumber = utc;
      this.day.setAttribute('aria-valuetext', iso.slice(11, 19) + ' UTC');
      if (!this.settings.hidden && document.activeElement !== this.datetime) this.datetime.value = iso.slice(0, 19);
    }

    // Labels use the same meter as the diagnostics. Never queue readbacks
    // behind a busy GPU, or let an old sample overwrite a later seek.
    const diagnostics = (import.meta.env.DEV && !!this.captureReadout) || !this.settings.hidden;
    if ((!state.labels && !diagnostics) || this.reading || now - this.lastReadout < 250) return;
    this.lastReadout = now;
    const version = this.renderer.meterVersion;
    if (this.sampledVersion === version && this.adaptation) {
      if (diagnostics) this.updateReadout(sky, this.adaptation);
      return;
    }
    this.reading = true;
    const revision = this.revision;
    void this.renderer.readAdaptation().then(a => {
      if (revision !== this.revision) return;
      this.sampledVersion = version;
      this.adaptation = a;
      if (diagnostics) this.updateReadout(sky, a);
    }).finally(() => { this.reading = false; });
  }

  private updateReadout(sky: Sky, a: Float32Array) {
    const el = (d: Vec3) => (horizontal(this.renderer.apparent(d, state.options.refraction)).elevation / DEG).toFixed(2) + '°';
    const { canvas, cssHeight } = this.renderer.surface;
    const moonArcmin = (2 * sky.moon.angularRadius) / DEG * 60;
    const moonPixels = (2 * moonDisplayRadius(sky, state.view.fov, cssHeight)) / centrePixelAngle(state.view.fov, canvas.height);
    const fovText = `${(state.view.fov / DEG).toFixed(state.view.fov < 5 * DEG ? 2 : 1)}°`;
    const set = (id: string, text: string) => {
      const field = $(id);
      if (field.textContent !== text) field.textContent = text;
    };
    set('sunAlt', el(sky.sun.direction));
    set('moonAlt', `${el(sky.moon.direction)} · ${(sky.moon.illuminatedFraction * 100).toFixed(1)} % lit`);
    set('disc', `${moonArcmin.toFixed(1)}′ · ${moonPixels.toFixed(moonPixels < 10 ? 1 : 0)} px`);
    set('view', `${((state.view.azimuth / DEG + 360) % 360).toFixed(1)}° / ${(state.view.elevation / DEG).toFixed(1)}° · ${fovText}`);
    set('adapted', `${formatLuminance(a[1]!)} (rods ${formatLuminance(a[2]!)})`);
    set('vision', a[3]! >= 0.999 ? 'photopic' : a[3]! <= 0.001 ? 'scotopic' : `mesopic m = ${a[3]!.toFixed(2)}`);
  }
}

function formatLuminance(l: number) {
  if (l >= 100) return `${l.toFixed(0)} cd/m²`;
  if (l >= 0.01) return `${l.toPrecision(3)} cd/m²`;
  return `${l.toExponential(2)} cd/m²`;
}

/** Turn the view so that a direction appears at a pixel (two fixed-point steps are exact to sub-pixel). */
function keepUnder(dir: Vec3, x: number, y: number, canvas: HTMLCanvasElement) {
  for (let i = 0; i < 3; i++) {
    const now = unproject(x, y, state.view, canvas.width, canvas.height);
    const a = horizontal(dir), b = horizontal(now);
    let dAz = a.azimuth - b.azimuth;
    if (dAz > Math.PI) dAz -= 2 * Math.PI;
    if (dAz < -Math.PI) dAz += 2 * Math.PI;
    state.view.azimuth = (state.view.azimuth + dAz + 2 * Math.PI) % (2 * Math.PI);
    state.view.elevation = Math.max(-89.9 * DEG, Math.min(89.9 * DEG, state.view.elevation + a.elevation - b.elevation));
  }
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
