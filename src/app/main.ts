// The application: one observer at one place, looking around and through time.
import { Ephemeris, type EphemerisManifest } from '../astro/ephemeris.ts';
import { horizontal, type Site } from '../astro/earth.ts';
import { observeSky, type Sky } from '../astro/sky.ts';
import { namedDirection, skyFinder } from './finder.ts';
import { instant } from '../astro/time.ts';
import { DEG, type Vec3 } from '../astro/vec.ts';
import { CLEAR_SKY, type AtmosphereSettings } from '../physics/atmosphere.ts';
import { loadMilkyWay, loadMoonAlbedo, loadStarNames, loadStars, type StarName } from '../render/assets.ts';
import { moonDisplayRadius } from '../render/display.ts';
import { createDevice } from '../render/gpu.ts';
import { loadLandscape, type Landscape } from '../render/landscape.ts';
import { LANDSCAPE_NAMES, LANDSCAPES, landscapeFor, landscapeNamed, type LandscapeId } from './landscapes.ts';
import { computeInputs, type Inputs } from '../render/inputs.ts';
import { centrePixelAngle, project, unproject, type View } from '../render/projection.ts';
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
    seeing: 2, darkSkyLimit: 6.5, milkyWayScale: 1, geometry: flag('geometry', false),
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
  const device = await createDevice();
  const canvas = $<HTMLCanvasElement>('sky');
  const base = import.meta.env.BASE_URL;
  status.textContent = 'Loading the sky…';
  const manifest = (await (await fetch(`${base}data/ephemeris/manifest.json`)).json()) as EphemerisManifest;
  const ephemeris = new Ephemeris(manifest, async (file) => (await fetch(`${base}data/ephemeris/${file}`)).arrayBuffer());
  const [stars, names, milkyWay, moon, landscape] = await Promise.all([
    loadStars(device), loadStarNames(), loadMilkyWay(device), loadMoonAlbedo(device), loadLandscape(device, landscapeId()),
  ]);
  const renderer = await Renderer.create(device, canvas, { stars, milkyWay, moonAlbedo: moon.texture, landscape });
  // ?bench=<seconds>: time every pass from the start (the per-place work included), then report.
  const benchSeconds = num('bench', 0);
  const bench = benchSeconds > 0 ? { timed: renderer.enableTimer(), frames: [] as number[], cpu: [] as number[], start: 0 } : undefined;
  renderer.setPlace(state.place);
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

  const labels = new Labels($<HTMLCanvasElement>('labels'), stars.records, names);
  const ui = new Controls(renderer, syncLandscape);
  const track = skyFinder(names, stars.records);
  const apparent = (dir: Vec3) => renderer.apparent(dir, state.options.refraction);
  let inputs: Inputs | undefined;
  let rotation: { dut1: number; xp: number; yp: number } | undefined;
  let sky: Sky | undefined;
  let last = performance.now();
  let frames = 0;
  let pendingChunk: Promise<unknown> | undefined;
  let failedTime: number | undefined;
  let lookAt = query.get('look')?.toLowerCase() ?? undefined;
  /** Checks: another scene in the same page (time, view, switches and look=, as in the URL), with the eye adapted
   *  afresh; resolves a few frames later. The place, the landscape and the GPU resources are kept. */
  const show = (text: string) => {
    const q = new URLSearchParams(text);
    const t = Date.parse(q.get('t') ?? '');
    if (Number.isFinite(t)) state.utcMs = t;
    state.rate = num('rate', 0, -Infinity, Infinity, q);
    state.view = { azimuth: (num('az', 180, -Infinity, Infinity, q) % 360) * DEG, elevation: num('el', 20, -90, 90, q) * DEG, fov: num('fov', 70, 0.2, 150, q) * DEG };
    const o = state.options;
    o.terrain = flag('terrain', true, q); o.milkyWay = flag('milkyway', true, q); o.refraction = flag('refraction', true, q);
    o.glare = flag('glare', true, q); o.mesopic = flag('mesopic', true, q); o.chromatic = flag('chromatic', true, q);
    o.eye = flag('eye', true, q); o.geometry = flag('geometry', false, q);
    state.labels = flag('labels', true, q);
    lookAt = q.get('look')?.toLowerCase() ?? undefined;
    // Adapt again once the new scene is on screen: a narrow field adapts to what the last frame shows.
    const after = (n: number) => new Promise<void>((resolve) => {
      const until = frames + n;
      const wait = () => (frames >= until ? resolve() : requestAnimationFrame(wait));
      wait();
    });
    return after(2).then(() => { renderer.readapt(); return after(3); });
  };
  // For checks and the console: the renderer, the state, and the sky of the last frame.
  (window as unknown as { stellune: unknown }).stellune = { renderer, state, show, get sky() { return sky; } };

  const frame = (now: number) => {
    requestAnimationFrame(frame);
    const dt = Math.min(0.25, Math.max(0, (now - last) / 1000));
    last = now;
    if (pendingChunk || failedTime === state.utcMs) return;
    const next = state.utcMs + dt * state.rate * 1000;
    if (!sky || !inputs || sky.instant.utcMs !== next || sky.site !== state.place.site ||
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
      delete document.body.dataset.error;
      status.textContent = '';
      state.utcMs = next;
      rotation = { dut1: state.dut1, xp: state.xp, yp: state.yp };
      sky = observeSky(ephemeris, state.place.site, next, rotation);
      inputs = computeInputs(sky, moon.map, inputs);
    }
    if (lookAt) {
      // ?look=sun|moon|<planet>: centre the view on a body once (for checks and links).
      const body = lookAt === 'sun' ? sky.sun : lookAt === 'moon' ? sky.moon : sky.planets.find((p) => p.name === lookAt);
      if (body) {
        const h = horizontal(renderer.apparent(body.direction, state.options.refraction));
        state.view.azimuth = h.azimuth;
        state.view.elevation = h.elevation;
      }
      lookAt = undefined;
    }
    track(sky, state.view, apparent);
    const cpuStart = performance.now();
    renderer.render(sky, inputs, state.view, state.options, dt, now / 1000);
    if (bench && frames > 3) {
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
    labels.draw(sky, renderer, canvas, state.labels, ui.adaptedLuminance);
    ui.update(sky);
    if (++frames === 3) document.body.dataset.ready = '1';
  };
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------- labels
class Labels {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly named: StarName[];
  /** What the labels were last drawn for: they are drawn again only when any of it changes. */
  private drawn = {
    sky: undefined as Sky | undefined, table: undefined as unknown, azimuth: 0, elevation: 0, fov: 0, width: 0, height: 0,
    starAlpha: 0, planetAlpha: 0, terrain: false, refraction: false, landscape: '',
  };
  constructor(private readonly canvas: HTMLCanvasElement, private readonly records: Float32Array, names: StarName[]) {
    this.ctx = canvas.getContext('2d')!;
    this.named = names.filter((n) => n.name && n.v < 2.0);
  }
  /** Names fade as the adapted eye stops seeing the objects: stars by 3 cd/m², planets by 300 cd/m². */
  draw(sky: Sky, renderer: Renderer, image: HTMLCanvasElement, enabled: boolean, adapted: number) {
    const { ctx, canvas } = this;
    if (canvas.hidden !== !enabled) canvas.hidden = !enabled;
    if (!enabled) { this.drawn.sky = undefined; return; }
    const fade = (limit: number) => Math.max(0, Math.min(1, Math.log10(limit / Math.max(adapted, 1e-9))));
    const starAlpha = fade(3) * 0.55, planetAlpha = fade(300) * 0.75;
    const { view, options } = state, d = this.drawn;
    if (d.sky === sky && d.table === renderer.refractionTable && d.azimuth === view.azimuth && d.elevation === view.elevation && d.fov === view.fov && d.width === image.width
      && d.height === image.height && d.starAlpha === starAlpha && d.planetAlpha === planetAlpha && d.terrain === options.terrain
      && d.refraction === options.refraction && d.landscape === renderer.landscapeId) return;
    this.drawn = {
      sky, table: renderer.refractionTable, azimuth: view.azimuth, elevation: view.elevation, fov: view.fov, width: image.width, height: image.height, starAlpha, planetAlpha,
      terrain: options.terrain, refraction: options.refraction, landscape: renderer.landscapeId,
    };
    if (canvas.width !== image.width) canvas.width = image.width;
    if (canvas.height !== image.height) canvas.height = image.height;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const ratio = canvas.width / Math.max(1, canvas.clientWidth);
    ctx.font = `${11 * ratio}px system-ui, sans-serif`;
    ctx.textBaseline = 'middle';
    const horizon = Math.sin(renderer.refractionTable?.horizonApparent ?? 0);
    const put = (dir: Vec3, text: string, colour: string, offset = 8) => {
      const apparent = renderer.apparent(dir, state.options.refraction);
      if (apparent[2] < horizon || (state.options.terrain && renderer.terrainHides(apparent))) return;
      const p = project(apparent, state.view, canvas.width, canvas.height);
      if (!p || p[0] < 0 || p[1] < 0 || p[0] > canvas.width || p[1] > canvas.height) return;
      ctx.fillStyle = colour;
      ctx.fillText(text, p[0] + offset * ratio, p[1]);
    };
    if (starAlpha > 0.02) for (const n of this.named) {
      const dir = namedDirection(sky, this.records, n.index);
      put(dir, n.name, `rgba(190, 200, 220, ${starAlpha})`);
    }
    if (planetAlpha > 0.02) for (const p of sky.planets) {
      put(p.direction, p.name[0]!.toUpperCase() + p.name.slice(1), `rgba(255, 220, 170, ${planetAlpha})`);
    }
    const moonOffset = moonDisplayRadius(sky, state.view.fov, image.clientHeight) / centrePixelAngle(state.view.fov, canvas.height) / ratio + 8;
    put(sky.moon.direction, 'Moon', 'rgba(220, 225, 235, 0.75)', moonOffset);
  }
}

// ---------------------------------------------------------------- controls
class Controls {
  private readonly readout = $('readout');
  private lastReadout = 0;
  private adaptation?: Float32Array;
  get adaptedLuminance() { return this.adaptation?.[1] ?? 1e4; }
  private placeTimer = 0;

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

    const datetime = $<HTMLInputElement>('datetime');
    datetime.onchange = () => {
      const t = Date.parse(`${datetime.value}Z`);
      if (datetime.validity.valid && Number.isFinite(t)) state.utcMs = t;
    };
    $('now').onclick = () => (state.utcMs = Date.now());
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-rate]')) b.onclick = () => (state.rate = Number(b.dataset.rate));
    const settings = $('settings'), collapse = $('collapse');
    const scenes = document.querySelector('details')!;
    const toggle = (open = settings.hidden) => {
      if (open) scenes.open = false;
      settings.hidden = !open;
      collapse.setAttribute('aria-expanded', String(open));
    };
    collapse.onclick = () => toggle();
    scenes.ontoggle = () => { if (scenes.open) toggle(false); };
    $('place').onclick = () => { toggle(true); preset.focus(); };
    $('clock').onclick = () => { toggle(true); datetime.focus(); };
    $('live').onclick = () => { state.utcMs = Date.now(); state.rate = 1; };
    const play = () => { state.rate = state.rate === 0 ? 1 : 0; };
    $('play').onclick = play;
    const day = $<HTMLInputElement>('day');
    const stepDay = (delta: number) => {
      const next = state.utcMs + delta * 86400000;
      if (next >= Date.UTC(1900, 0, 1) && next < Date.UTC(2100, 0, 1)) state.utcMs = next;
    };
    $('previous').onclick = () => stepDay(-1);
    $('next').onclick = () => stepDay(1);
    day.oninput = () => {
      state.rate = 0;
      state.utcMs = Math.floor(state.utcMs / 86400000) * 86400000 + day.valueAsNumber * 1000;
    };
    window.addEventListener('keydown', (e) => {
      if (document.querySelector('dialog[open]')) return;
      if (e.key === 'Escape') { toggle(false); scenes.open = false; }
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
    const auto = LANDSCAPE_NAMES[landscapeFor(state.place.site.latitude, state.place.site.longitude)];
    const land = $<HTMLSelectElement>('land');
    land.innerHTML = `<option value="auto">Landscape: by region (${auto})</option>` +
      LANDSCAPES.map((id) => `<option value="${id}">Landscape: ${LANDSCAPE_NAMES[id]}</option>`).join('');
    land.value = state.land;
  }
  private applyPlace(delay: number) {
    clearTimeout(this.placeTimer);
    this.placeTimer = window.setTimeout(() => { this.renderer.setPlace(state.place); this.syncLandscape(); }, delay);
  }

  private bindPointer(canvas: HTMLCanvasElement) {
    let drag: { x: number; y: number; dir: Vec3 } | undefined;
    const point = (e: PointerEvent | WheelEvent) => [
      e.offsetX * canvas.width / Math.max(1, canvas.clientWidth),
      e.offsetY * canvas.height / Math.max(1, canvas.clientHeight),
    ] as const;
    canvas.addEventListener('pointerdown', (e) => {
      const [x, y] = point(e);
      drag = { x, y, dir: unproject(x, y, state.view, canvas.width, canvas.height) };
      canvas.setPointerCapture(e.pointerId);
      canvas.classList.add('dragging');
    });
    canvas.addEventListener('pointerup', (e) => { drag = undefined; canvas.releasePointerCapture(e.pointerId); canvas.classList.remove('dragging'); });
    canvas.addEventListener('pointermove', (e) => {
      if (!drag) return;
      // Grab the sky: keep the direction under the pointer where it was picked.
      const [x, y] = point(e);
      keepUnder(drag.dir, x, y, canvas);
    });
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const [x, y] = point(e);
      const dir = unproject(x, y, state.view, canvas.width, canvas.height);
      state.view.fov = Math.min(150 * DEG, Math.max(0.2 * DEG, state.view.fov * Math.exp(e.deltaY * 0.0015)));
      keepUnder(dir, x, y, canvas);
    }, { passive: false });
  }

  update(sky: Sky) {
    const now = performance.now();
    if (now - this.lastReadout < 250) return;
    this.lastReadout = now;
    void this.renderer.readAdaptation().then((a) => (this.adaptation = a));
    const date = new Date(state.utcMs);
    const iso = date.toISOString();
    $('clock').textContent = iso.slice(8, 10) + ' ' + date.toLocaleString('en', { timeZone: 'UTC', month: 'short' }) + ' ' + iso.slice(0, 4) + ' · ' + iso.slice(11, 16) + ' UTC';
    $('play').classList.toggle('playing', state.rate !== 0);
    const day = $<HTMLInputElement>('day');
    if (!day.matches(':active')) day.valueAsNumber = date.getUTCHours() * 3600 + date.getUTCMinutes() * 60 + date.getUTCSeconds();
    day.setAttribute('aria-valuetext', iso.slice(11, 19) + ' UTC');
    const input = $<HTMLInputElement>('datetime');
    if (document.activeElement !== input) input.value = date.toISOString().slice(0, 19);
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-rate]')) b.classList.toggle('active', Number(b.dataset.rate) === state.rate);
    const el = (d: Vec3) => (horizontal(this.renderer.apparent(d, state.options.refraction)).elevation / DEG).toFixed(2) + '°';
    const a = this.adaptation;
    // The Moon's angle is a property of the sky; its size in pixels is the camera's sampling of it.
    const canvas = $<HTMLCanvasElement>('sky');
    const moonArcmin = (2 * sky.moon.angularRadius) / DEG * 60;
    const moonPixels = (2 * moonDisplayRadius(sky, state.view.fov, canvas.clientHeight)) / centrePixelAngle(state.view.fov, canvas.height);
    const fovText = `${(state.view.fov / DEG).toFixed(state.view.fov < 5 * DEG ? 2 : 1)}°`;
    const rows: [string, string][] = [
      ['Sun', el(sky.sun.direction)],
      ['Moon', `${el(sky.moon.direction)} · ${(sky.moon.illuminatedFraction * 100).toFixed(1)} % lit`],
      ['Disc', `${moonArcmin.toFixed(1)}′ · ${moonPixels < 10 ? moonPixels.toFixed(1) : moonPixels.toFixed(0)} px`],
      ['View', `${((state.view.azimuth / DEG + 360) % 360).toFixed(1)}° / ${(state.view.elevation / DEG).toFixed(1)}° · ${fovText}`],
    ];
    if (a) {
      rows.push(['Adapted', `${formatLuminance(a[1]!)} (rods ${formatLuminance(a[2]!)})`]);
      rows.push(['Vision', a[3]! >= 0.999 ? 'photopic' : a[3]! <= 0.001 ? 'scotopic' : `mesopic m = ${a[3]!.toFixed(2)}`]);
    }
    this.readout.innerHTML = rows.map(([k, v]) => `<span>${k}</span><b>${v}</b>`).join('');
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
