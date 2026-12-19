import { effect, read, set, signal } from 'reflex-quant';
import { horizontal } from '../astro/earth.ts';
import type { Sky } from '../astro/sky.ts';
import { DEG, type Vec3 } from '../astro/vec.ts';
import { placePhysicsOffThread } from '../render/atmosphere.ts';
import { moonDisplayRadius } from '../render/display.ts';
import type { RenderState } from '../render/frame.ts';
import { centrePixelAngle, unproject } from '../render/projection.ts';
import { LANDSCAPE_NAMES, LANDSCAPES, landscapeNamed, type LandscapeId } from './landscapes.ts';
import { $, MIN_FOV, MAX_FOV, STAR_FOV, PRESETS, region, state } from './settings.ts';

/** Radius in pixels from which a star shows the surface made up for it. */
const RECONSTRUCTED = 6;

export class Controls {
  private readonly reconstruction = $('reconstruction');
  motionUntil = -Infinity;
  /** Dev server only: stellune.show records the readout for scenes with no labels or open panel. */
  declare captureReadout?: boolean;
  private readonly settings = $('settings');
  private readonly datetime = $<HTMLInputElement>('datetime');
  private readonly day = $<HTMLInputElement>('day');
  private readonly clock = $('clock');
  private readonly play = $('play');
  private readonly rates = document.querySelectorAll<HTMLButtonElement>('[data-rate]');
  private readonly month = new Intl.DateTimeFormat('en', { timeZone: 'UTC', month: 'short' });
  private readonly second = signal(Math.floor(state.utcMs / 1000));
  private lastReadout = -Infinity;
  private reading = false;
  private sampledVersion = -1;
  private revision = 0;
  private adaptation?: Float32Array;
  /** The last reading of the eye's state (adapt.wgsl); undefined until the first. */
  get eye() {
    return this.adaptation;
  }
  private placeTimer = 0;
  private placeRequest = 0;

  jumpTime(utcMs: number) {
    state.utcMs = utcMs;
    this.renderer.readapt();
    this.revision++;
    this.adaptation = undefined;
  }

  constructor(private readonly renderer: RenderState) {
    const land = $<HTMLSelectElement>('land');
    land.onchange = () => {
      state.land = landscapeNamed(land.value) ?? 'auto';
    };
    const preset = $<HTMLSelectElement>('preset');
    preset.innerHTML =
      PRESETS.map((p, i) => `<option value="${i}">${p.name}</option>`).join('') + '<option value="-1">Custom</option>';
    preset.onchange = () => {
      const p = PRESETS[Number(preset.value)];
      if (!p) return;
      state.place.site = { latitude: p.latitude, longitude: p.longitude, height: p.height };
      this.applyPlace(0);
    };
    effect(() => this.syncPlace());
    for (const id of ['lat', 'lon', 'height']) {
      $<HTMLInputElement>(id).onchange = () => {
        const v = (k: string) => {
          const input = $<HTMLInputElement>(k);
          return Math.max(Number(input.min), Math.min(Number(input.max), Number(input.value)));
        };
        state.place.site = { latitude: v('lat'), longitude: v('lon'), height: v('height') };
        this.applyPlace(0);
      };
    }
    const slider = (id: string, get: () => number, set: (v: number) => void, format: (v: number) => string) => {
      const input = $<HTMLInputElement>(id),
        out = $<HTMLOutputElement>(`${id}Out`);
      input.value = String(get());
      out.textContent = format(get());
      input.oninput = () => {
        set(Number(input.value));
        out.textContent = format(Number(input.value));
      };
    };
    slider(
      'aod',
      () => state.place.atmosphere.aerosolDepth,
      (v) => {
        state.place.atmosphere = { ...state.place.atmosphere, aerosolDepth: v };
        this.applyPlace(250);
      },
      (v) => v.toFixed(2),
    );
    slider(
      'ozone',
      () => state.place.atmosphere.ozone,
      (v) => {
        state.place.atmosphere = { ...state.place.atmosphere, ozone: v };
        this.applyPlace(250);
      },
      (v) => v.toFixed(0),
    );
    for (const key of ['eye', 'terrain', 'milkyWay', 'refraction', 'glare', 'mesopic', 'chromatic'] as const) {
      const box = $<HTMLInputElement>(key);
      effect(() => {
        box.checked = state.options[key];
      });
      box.onchange = () => {
        state.options = { ...state.options, [key]: box.checked };
      };
    }
    const labels = $<HTMLInputElement>('showLabels');
    effect(() => {
      labels.checked = state.labels;
    });
    labels.onchange = () => (state.labels = labels.checked);

    const { datetime, day, settings } = this;
    datetime.onchange = () => {
      const t = Date.parse(`${datetime.value}Z`);
      if (datetime.validity.valid && Number.isFinite(t)) this.jumpTime(t);
    };
    datetime.onblur = () => {
      datetime.value = new Date(state.utcMs).toISOString().slice(0, 19);
    };
    $('now').onclick = () => this.jumpTime(Date.now());
    for (const b of this.rates) b.onclick = () => (state.rate = Number(b.dataset.rate));
    const collapse = $('collapse');
    const scenes = document.querySelector('details')!;
    let focusFrame = 0,
      focusTimer = 0;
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
      if (focus)
        focusFrame = requestAnimationFrame(() => {
          focusTimer = window.setTimeout(() => focus.focus(), 0);
        });
    };
    collapse.onclick = () => toggle();
    scenes.ontoggle = () => {
      if (scenes.open) toggle(false);
    };
    $('place').onclick = () => toggle(true, preset);
    this.clock.onclick = () => toggle(true, datetime);
    $('live').onclick = () => {
      this.jumpTime(Date.now());
      state.rate = 1;
    };
    const play = () => {
      state.rate = state.rate === 0 ? 1 : 0;
    };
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
    day.onchange = () => {
      this.lastReadout = -Infinity;
    };
    window.addEventListener('keydown', (e) => {
      if (document.querySelector('dialog[open]')) return;
      if (e.key === 'Escape') {
        if (!settings.hidden || scenes.open) e.preventDefault();
        toggle(false);
        scenes.open = false;
        return;
      }
      if ((e.target as HTMLElement).matches('input, select')) return;
      if (e.code === 'Space' && !(e.target as HTMLElement).matches('button, summary')) {
        play();
        e.preventDefault();
      }
      if (e.key === 'h' || e.key === 'H') toggle();
      if (e.key === 'l' || e.key === 'L') {
        state.labels = !state.labels;
      }
    });
    effect(() => {
      const rate = state.rate;
      this.play.classList.toggle('playing', rate !== 0);
      this.play.ariaLabel = rate ? 'Pause' : 'Play';
      for (const b of this.rates) b.setAttribute('aria-pressed', String(Number(b.dataset.rate) === rate));
    });
    let minute = NaN;
    effect(() => {
      const second = read(this.second);
      const date = new Date(second * 1000);
      const iso = date.toISOString();
      if (Math.floor(second / 60) !== minute) {
        minute = Math.floor(second / 60);
        this.clock.textContent = `${iso.slice(8, 10)} ${this.month.format(date)} ${iso.slice(0, 4)} · ${iso.slice(11, 16)} UTC`;
      }
      const utc = second - Math.floor(second / 86400) * 86400;
      if (this.day.valueAsNumber !== utc) this.day.valueAsNumber = utc;
      this.day.setAttribute('aria-valuetext', iso.slice(11, 19) + ' UTC');
      if (!this.settings.hidden && document.activeElement !== this.datetime) this.datetime.value = iso.slice(0, 19);
    });
    this.bindPointer($<HTMLCanvasElement>('sky'));
  }

  private syncPlace() {
    const index = PRESETS.findIndex(
      (p) => p.latitude === state.place.site.latitude && p.longitude === state.place.site.longitude,
    );
    $<HTMLSelectElement>('preset').value = String(index);
    $('place').querySelector('span')!.textContent = PRESETS[index]?.name ?? 'Custom';
    $<HTMLInputElement>('lat').value = String(state.place.site.latitude);
    $<HTMLInputElement>('lon').value = String(state.place.site.longitude);
    $<HTMLInputElement>('height').value = String(state.place.site.height);
    const name = (id: LandscapeId) => LANDSCAPE_NAMES[id].split(',')[0];
    const auto = name(read(region));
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
      void placePhysicsOffThread(place)
        .catch(() => undefined)
        .then((physics) => {
          if (request !== this.placeRequest) return;
          this.renderer.setPlace(place, physics);
        });
    }, delay);
  }

  private bindPointer(canvas: HTMLCanvasElement) {
    const hint = $('gesture');
    const key = 'stellune-camera-used';
    try {
      hint.hidden = localStorage.getItem(key) === '1';
    } catch {
      /* Session only. */
    }
    const dismiss = () => {
      if (hint.hidden) return;
      hint.hidden = true;
      try {
        localStorage.setItem(key, '1');
      } catch {
        /* Session only. */
      }
    };

    // Both canvases cover the viewport, with their origin at (0, 0). clientX/Y
    // stay in that coordinate system even when a captured pointer leaves the sky.
    const { surface } = this.renderer;
    const point = (e: PointerEvent | WheelEvent) => ({ x: e.clientX, y: e.clientY });
    const zoom = (factor: number) => {
      // On a star the view goes down to a small part of its disc, and never jumps back when the star leaves it.
      const star = this.renderer.points.starDiscs.central,
        { fov } = state.view;
      const least = star ? Math.min(MIN_FOV * DEG, Math.max(STAR_FOV * DEG, star.angularRadius / 10)) : MIN_FOV * DEG;
      state.view.fov = Math.min(MAX_FOV * DEG, Math.max(Math.min(least, fov), fov * factor));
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
      if (p) anchor = unproject(p.x, p.y, state.view, surface.cssWidth, surface.cssHeight);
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
      this.motionUntil = performance.now() + 225;
      keepUnder(anchor, x, y, surface);
    });
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        dismiss();
        const { x, y } = point(e);
        const dir = unproject(x, y, state.view, surface.cssWidth, surface.cssHeight);
        zoom(Math.exp(e.deltaY * 0.0015));
        this.motionUntil = performance.now() + 225;
        keepUnder(dir, x, y, surface);
      },
      { passive: false },
    );
  }

  update(sky: Sky, now: number) {
    set(this.second, Math.floor(state.utcMs / 1000));
    const { starDiscs } = this.renderer.points;
    const plain = !starDiscs.central || starDiscs.central.r < RECONSTRUCTED;
    if (this.reconstruction.hidden !== plain) this.reconstruction.hidden = plain;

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
    void this.renderer
      .readAdaptation()
      .then((a) => {
        if (revision !== this.revision) return;
        this.sampledVersion = version;
        this.adaptation = a;
        if (diagnostics) this.updateReadout(sky, a);
      })
      .finally(() => {
        this.reading = false;
      });
  }

  private updateReadout(sky: Sky, a: Float32Array) {
    const el = (d: Vec3) =>
      (horizontal(this.renderer.apparent(d, state.options.refraction)).elevation / DEG).toFixed(2) + '°';
    const { canvas, cssHeight } = this.renderer.surface;
    const moonArcmin = ((2 * sky.moon.angularRadius) / DEG) * 60;
    const moonPixels =
      (2 * moonDisplayRadius(sky, state.view.fov, cssHeight)) / centrePixelAngle(state.view.fov, canvas.height);
    const fovText = formatField(state.view.fov / DEG);
    const set = (id: string, text: string) => {
      const field = $(id);
      if (field.textContent !== text) field.textContent = text;
    };
    set('sunAlt', el(sky.sun.direction));
    set('moonAlt', `${el(sky.moon.direction)} · ${(sky.moon.illuminatedFraction * 100).toFixed(1)} % lit`);
    set('disc', `${moonArcmin.toFixed(1)}′ · ${moonPixels.toFixed(moonPixels < 10 ? 1 : 0)} px`);
    set(
      'view',
      `${((state.view.azimuth / DEG + 360) % 360).toFixed(1)}° / ${(state.view.elevation / DEG).toFixed(1)}° · ${fovText}`,
    );
    set('adapted', `${formatLuminance(a[1]!)} (rods ${formatLuminance(a[2]!)})`);
    set('vision', a[3]! >= 0.999 ? 'photopic' : a[3]! <= 0.001 ? 'scotopic' : `mesopic m = ${a[3]!.toFixed(2)}`);
  }
}

/** Degrees, or the milliarcseconds of a star's disc. */
function formatField(degrees: number) {
  if (degrees < 0.002) return `${(degrees * 3.6e6).toPrecision(3)} mas`;
  return `${degrees.toFixed(degrees < 0.1 ? 4 : degrees < 5 ? 2 : 1)}°`;
}

function formatLuminance(l: number) {
  if (l >= 100) return `${l.toFixed(0)} cd/m²`;
  if (l >= 0.01) return `${l.toPrecision(3)} cd/m²`;
  return `${l.toExponential(2)} cd/m²`;
}

/** Turn the view so that a direction appears at a pixel (two fixed-point steps are exact to sub-pixel). */
function keepUnder(dir: Vec3, x: number, y: number, surface: { cssWidth: number; cssHeight: number }) {
  for (let i = 0; i < 3; i++) {
    const now = unproject(x, y, state.view, surface.cssWidth, surface.cssHeight);
    const a = horizontal(dir),
      b = horizontal(now);
    let dAz = a.azimuth - b.azimuth;
    if (dAz > Math.PI) dAz -= 2 * Math.PI;
    if (dAz < -Math.PI) dAz += 2 * Math.PI;
    state.view.azimuth = (state.view.azimuth + dAz + 2 * Math.PI) % (2 * Math.PI);
    state.view.elevation = Math.max(
      -89.9 * DEG,
      Math.min(89.9 * DEG, state.view.elevation + a.elevation - b.elevation),
    );
  }
}
