// The application: one observer at one place, looking around and through time.
import { Ephemeris, type EphemerisManifest } from '../astro/ephemeris.ts';
import { horizontal, type Site } from '../astro/earth.ts';
import { observeSky, starDirection, type Sky } from '../astro/sky.ts';
import { instant } from '../astro/time.ts';
import type { Vec3 } from '../astro/vec.ts';
import { CLEAR_SKY, type AtmosphereSettings } from '../physics/atmosphere.ts';
import { loadMilkyWay, loadMoonAlbedo, loadStarNames, loadStars, type StarName } from '../render/assets.ts';
import { createDevice } from '../render/gpu.ts';
import { computeInputs, type Inputs } from '../render/inputs.ts';
import { centrePixelAngle, naturalFov, project, unproject, type View } from '../render/projection.ts';
import { Renderer, type Options, type Place } from '../render/renderer.ts';

const DEG = Math.PI / 180;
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
const num = (key: string, fallback: number) => (query.has(key) && Number.isFinite(Number(query.get(key))) ? Number(query.get(key)) : fallback);
const flag = (key: string, fallback: boolean) => (query.has(key) ? query.get(key) !== '0' : fallback);

// ---------------------------------------------------------------- state
const state = {
  utcMs: query.has('t') ? Date.parse(query.get('t')!) : Date.now(),
  rate: num('rate', 1),
  view: { azimuth: num('az', 180) * DEG, elevation: num('el', 20) * DEG, fov: num('fov', 70) * DEG } as View,
  options: {
    terrain: flag('terrain', true), milkyWay: flag('milkyway', true), refraction: flag('refraction', true),
    glare: flag('glare', true), mesopic: flag('mesopic', true), chromatic: flag('chromatic', true), eye: flag('eye', true), compensation: num('ev', 0),
    seeing: 2, darkSkyLimit: 6.5, milkyWayScale: 1, geometry: flag('geometry', false),
  } as Options,
  place: {
    site: { latitude: num('lat', PRESETS[0]!.latitude), longitude: num('lon', PRESETS[0]!.longitude), height: num('h', PRESETS[0]!.height) },
    eyeHeight: 1.7,
    atmosphere: { ...CLEAR_SKY, aerosolDepth: num('aod', CLEAR_SKY.aerosolDepth), ozone: num('ozone', CLEAR_SKY.ozone) } as AtmosphereSettings,
    seed: num('seed', 7),
  } as Place,
  labels: flag('labels', true),
  dut1: num('dut1', 0),
  /** The physical screen and the eye's distance from it; ?fov=natural keeps the FOV at which the screen is a window. */
  viewing: {
    diagonalInches: num('screen', Number(localStorage.getItem('stellune.screen')) || 24),
    eyeDistanceCm: num('distance', Number(localStorage.getItem('stellune.distance')) || 60),
    natural: query.get('fov') === 'natural',
  },
};

/** The vertical FOV at which the image on this screen subtends its true angles at the eye. */
function naturalViewFov(canvas: HTMLCanvasElement) {
  return naturalFov({
    diagonalInches: state.viewing.diagonalInches, eyeDistanceCm: state.viewing.eyeDistanceCm,
    screenWidth: screen.width, screenHeight: screen.height, imageHeight: canvas.clientHeight,
  });
}

// ---------------------------------------------------------------- start
async function start() {
  status.textContent = 'Starting WebGPU…';
  const device = await createDevice();
  const canvas = $<HTMLCanvasElement>('sky');
  const base = import.meta.env.BASE_URL;
  status.textContent = 'Loading the sky…';
  const manifest = (await (await fetch(`${base}data/ephemeris/manifest.json`)).json()) as EphemerisManifest;
  const ephemeris = new Ephemeris(manifest, async (file) => (await fetch(`${base}data/ephemeris/${file}`)).arrayBuffer());
  const [stars, names, milkyWay, moon] = await Promise.all([loadStars(device), loadStarNames(), loadMilkyWay(device), loadMoonAlbedo(device)]);
  const renderer = await Renderer.create(device, canvas, { stars, milkyWay, moonAlbedo: moon.texture });
  // ?bench=<seconds>: time every pass from the start (the per-place work included), then report.
  const benchSeconds = num('bench', 0);
  const bench = benchSeconds > 0 ? { timed: renderer.enableTimer(), frames: [] as number[], cpu: [] as number[], start: 0 } : undefined;
  renderer.setPlace(state.place);
  status.textContent = '';

  const labels = new Labels($<HTMLCanvasElement>('labels'), stars.records, names);
  const ui = new Controls(renderer);
  let previous: { utcMs: number; inputs: Inputs } | undefined;
  let sky: Sky | undefined;
  let last = performance.now();
  let frames = 0;
  let pendingChunk: Promise<unknown> | undefined;
  let lookAt = query.get('look')?.toLowerCase() ?? undefined;
  // For checks and the console: the renderer, the state, and the sky of the last frame.
  (window as unknown as { stellune: unknown }).stellune = { renderer, state, get sky() { return sky; } };

  const frame = (now: number) => {
    requestAnimationFrame(frame);
    const dt = Math.min(0.25, (now - last) / 1000);
    last = now;
    resize(canvas);
    if (state.viewing.natural) state.view.fov = naturalViewFov(canvas);
    const next = state.utcMs + dt * state.rate * 1000;
    // Keep the ephemeris chunk resident; hold time while a new chunk loads.
    const tdb = instant(next, state.dut1).tdbSec;
    try {
      ephemeris.chunk(tdb);
      state.utcMs = next;
    } catch {
      pendingChunk ??= ephemeris.prepare(tdb).catch((e: Error) => { status.textContent = e.message; state.rate = 0; }).finally(() => (pendingChunk = undefined));
      if (!sky) return;
    }
    sky = observeSky(ephemeris, state.place.site, state.utcMs, { dut1: state.dut1 });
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
    const inputs = computeInputs(sky, moon.map, previous);
    previous = { utcMs: state.utcMs, inputs };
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
    labels.draw(sky, renderer, state.labels, ui.adaptedLuminance);
    ui.update(sky);
    if (++frames === 3) document.body.dataset.ready = '1';
  };
  requestAnimationFrame(frame);
}

function resize(canvas: HTMLCanvasElement) {
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.round(canvas.clientWidth * ratio), h = Math.round(canvas.clientHeight * ratio);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
    const labels = $<HTMLCanvasElement>('labels');
    labels.width = w;
    labels.height = h;
  }
}

// ---------------------------------------------------------------- labels
class Labels {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly named: StarName[];
  constructor(private readonly canvas: HTMLCanvasElement, private readonly records: Float32Array, names: StarName[]) {
    this.ctx = canvas.getContext('2d')!;
    this.named = names.filter((n) => n.name && n.v < 2.0);
  }
  /** Names fade as the adapted eye stops seeing the objects: stars by 3 cd/m², planets by 300 cd/m². */
  draw(sky: Sky, renderer: Renderer, enabled: boolean, adapted: number) {
    const { ctx, canvas } = this;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!enabled) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    ctx.font = `${11 * ratio}px system-ui, sans-serif`;
    ctx.textBaseline = 'middle';
    const horizon = Math.sin(renderer.refractionTable?.horizonApparent ?? 0);
    const fade = (limit: number) => Math.max(0, Math.min(1, Math.log10(limit / Math.max(adapted, 1e-9))));
    const starAlpha = fade(3) * 0.55, planetAlpha = fade(300) * 0.75;
    const put = (dir: Vec3, text: string, colour: string, offset = 8) => {
      const apparent = renderer.apparent(dir, state.options.refraction);
      if (apparent[2] < horizon || (state.options.terrain && renderer.terrainHides(apparent))) return;
      const p = project(apparent, state.view, canvas.width, canvas.height);
      if (!p || p[0] < 0 || p[1] < 0 || p[0] > canvas.width || p[1] > canvas.height) return;
      ctx.fillStyle = colour;
      ctx.fillText(text, p[0] + offset * ratio, p[1]);
    };
    for (const n of this.named) {
      const o = n.index * 9, r = this.records;
      const dir = starDirection(sky, [r[o]!, r[o + 1]!, r[o + 2]!], [r[o + 3]!, r[o + 4]!, r[o + 5]!], r[o + 6]!);
      if (starAlpha > 0.02) put(dir, n.name, `rgba(190, 200, 220, ${starAlpha})`);
    }
    for (const p of sky.planets) {
      if (planetAlpha > 0.02) put(p.direction, p.name[0]!.toUpperCase() + p.name.slice(1), `rgba(255, 220, 170, ${planetAlpha})`);
    }
    const moonOffset = sky.moon.angularRadius / centrePixelAngle(state.view.fov, canvas.height) / ratio + 8;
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

  constructor(private readonly renderer: Renderer) {
    const preset = $<HTMLSelectElement>('preset');
    preset.innerHTML = PRESETS.map((p, i) => `<option value="${i}">${p.name}</option>`).join('') + '<option value="-1">Custom</option>';
    const match = PRESETS.findIndex((p) => p.latitude === state.place.site.latitude && p.longitude === state.place.site.longitude);
    preset.value = String(match);
    preset.onchange = () => {
      const p = PRESETS[Number(preset.value)];
      if (!p) return;
      state.place.site = { latitude: p.latitude, longitude: p.longitude, height: p.height };
      this.syncPlace();
      this.applyPlace(0);
    };
    this.syncPlace();
    for (const id of ['lat', 'lon', 'height', 'seed']) {
      $<HTMLInputElement>(id).onchange = () => {
        const v = (k: string) => Number($<HTMLInputElement>(k).value);
        state.place.site = { latitude: Math.max(-90, Math.min(90, v('lat'))), longitude: v('lon'), height: v('height') };
        state.place.seed = Math.round(v('seed'));
        preset.value = '-1';
        this.applyPlace(0);
      };
    }
    const slider = (id: string, get: () => number, set: (v: number) => void, format: (v: number) => string) => {
      const input = $<HTMLInputElement>(id), out = $<HTMLOutputElement>(`${id}Out`);
      input.value = String(get());
      out.textContent = format(get());
      input.oninput = () => { set(Number(input.value)); out.textContent = format(Number(input.value)); };
    };
    slider('ev', () => state.options.compensation, (v) => (state.options.compensation = v), (v) => `${v > 0 ? '+' : ''}${v.toFixed(2)} EV`);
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
    const diagonal = $<HTMLInputElement>('screenDiagonal'), distance = $<HTMLInputElement>('eyeDistance');
    diagonal.value = String(state.viewing.diagonalInches);
    distance.value = String(state.viewing.eyeDistanceCm);
    const viewing = () => {
      if (Number(diagonal.value) > 0) state.viewing.diagonalInches = Number(diagonal.value);
      if (Number(distance.value) > 0) state.viewing.eyeDistanceCm = Number(distance.value);
      localStorage.setItem('stellune.screen', String(state.viewing.diagonalInches));
      localStorage.setItem('stellune.distance', String(state.viewing.eyeDistanceCm));
    };
    diagonal.onchange = distance.onchange = viewing;
    $('natural').onclick = () => { viewing(); state.viewing.natural = true; };
    const labels = $<HTMLInputElement>('showLabels');
    labels.checked = state.labels;
    labels.onchange = () => (state.labels = labels.checked);

    const datetime = $<HTMLInputElement>('datetime');
    datetime.onchange = () => {
      const t = Date.parse(`${datetime.value}Z`);
      if (Number.isFinite(t)) state.utcMs = t;
    };
    $('now').onclick = () => (state.utcMs = Date.now());
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-rate]')) b.onclick = () => (state.rate = Number(b.dataset.rate));
    const panel = $('panel'), collapse = $('collapse');
    const toggle = () => {
      const collapsed = panel.classList.toggle('collapsed');
      collapse.textContent = collapsed ? '+' : '–';
      collapse.setAttribute('aria-expanded', String(!collapsed));
    };
    collapse.onclick = toggle;
    window.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return;
      if (e.code === 'Space') { state.rate = state.rate === 0 ? 1 : 0; e.preventDefault(); }
      if (e.key === 'h' || e.key === 'H') toggle();
      if (e.key === 'l' || e.key === 'L') { state.labels = !state.labels; labels.checked = state.labels; }
    });
    this.bindPointer($<HTMLCanvasElement>('sky'));
  }

  private syncPlace() {
    $<HTMLInputElement>('lat').value = String(state.place.site.latitude);
    $<HTMLInputElement>('lon').value = String(state.place.site.longitude);
    $<HTMLInputElement>('height').value = String(state.place.site.height);
    $<HTMLInputElement>('seed').value = String(state.place.seed);
  }
  private applyPlace(delay: number) {
    clearTimeout(this.placeTimer);
    this.placeTimer = window.setTimeout(() => this.renderer.setPlace(state.place), delay);
  }

  private bindPointer(canvas: HTMLCanvasElement) {
    let drag: { x: number; y: number; dir: Vec3 } | undefined;
    const ratio = () => Math.min(window.devicePixelRatio || 1, 2);
    const point = (e: PointerEvent | WheelEvent) => [e.offsetX * ratio(), e.offsetY * ratio()] as const;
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
      state.viewing.natural = false;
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
    const input = $<HTMLInputElement>('datetime');
    if (document.activeElement !== input) input.value = date.toISOString().slice(0, 19);
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-rate]')) b.classList.toggle('active', Number(b.dataset.rate) === state.rate);
    const el = (d: Vec3) => (horizontal(this.renderer.apparent(d, state.options.refraction)).elevation / DEG).toFixed(2) + '°';
    const a = this.adaptation;
    // The Moon's angle is a property of the sky; its size in pixels is the camera's sampling of it.
    const canvas = $<HTMLCanvasElement>('sky');
    const moonArcmin = (2 * sky.moon.angularRadius) / DEG * 60;
    const moonPixels = (2 * sky.moon.angularRadius) / centrePixelAngle(state.view.fov, canvas.height);
    const fovText = `${(state.view.fov / DEG).toFixed(state.view.fov < 5 * DEG ? 2 : 1)}°${state.viewing.natural ? ' natural' : ''}`;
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
});
