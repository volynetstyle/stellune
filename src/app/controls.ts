import { effect, read, set, signal } from 'reflex-quant';
import { horizontal } from '../astro/earth.ts';
import type { Sky } from '../astro/sky.ts';
import { DEG, type Vec3 } from '../astro/vec.ts';
import { placePhysicsOffThread } from '../render/atmosphere.ts';
import { moonDisplayRadius } from '../render/display.ts';
import type { RenderState } from '../render/frame.ts';
import { centrePixelAngle } from '../render/projection.ts';
import { Gesture } from './gesture.ts';
import { LANDSCAPE_NAMES, LANDSCAPES, landscapeNamed, type LandscapeId } from './landscapes.ts';
import { isNow, speedText, Tape, TapeView, within } from './tape.ts';
import { Zone, zoneAt } from './zone.ts';
import { PLACES, placeAt } from './places.ts';
import { $, region, state } from './settings.ts';

/** The picture keeps the rate of motion this long after it, ms. */
const MOTION = 225;
const calm = matchMedia('(prefers-reduced-motion: reduce)');

export class Controls {
  motionUntil = -Infinity;
  private readonly gesture: Gesture;
  private readonly tape: Tape;
  private readonly tapeView: TapeView;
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
  get eye() { return this.adaptation; }
  private placeTimer = 0;
  private placeRequest = 0;

  /** Another time. The eye is at once used to its light, and the labels wait for a sample of it. */
  jumpTime(utcMs: number) {
    state.utcMs = utcMs;
    this.renderer.readapt();
    this.revision++;
    this.adaptation = undefined;
    this.lastReadout = -Infinity;
  }

  /** The time followed a hand: a motion, through which the labels stay by the last sample. */
  private scrubbed() {
    this.renderer.readapt(true);
    this.motionUntil = performance.now() + MOTION;
  }

  constructor(private readonly renderer: RenderState) {
    const land = $<HTMLSelectElement>('land');
    land.onchange = () => {
      state.land = (landscapeNamed(land.value) ?? 'auto');
    };
    const preset = $<HTMLSelectElement>('preset');
    preset.innerHTML = PLACES.map((p, i) => `<option value="${i}">${p.name}</option>`).join('') + '<option value="-1">Custom</option>';
    preset.onchange = () => {
      const p = PLACES[Number(preset.value)];
      if (!p) return;
      state.place.site = { latitude: p.latitude, longitude: p.longitude, height: p.height };
      this.applyPlace(0);
    };
    effect(() => this.syncPlace());
    let place: object | undefined;
    effect(() => {
      const site = place = state.place.site, preset = placeAt(site);
      if (preset) state.zone = new Zone(preset.zone);
      else void zoneAt(site.latitude, site.longitude).then((zone) => { if (place === site) state.zone = zone; });
    });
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
      effect(() => { box.checked = state.options[key]; });
      box.onchange = () => { state.options = { ...state.options, [key]: box.checked }; };
    }
    const labels = $<HTMLInputElement>('showLabels');
    effect(() => { labels.checked = state.labels; });
    labels.onchange = () => (state.labels = labels.checked);

    const { datetime, day, settings } = this;
    datetime.onchange = () => {
      const t = Date.parse(`${datetime.value}Z`);
      if (datetime.validity.valid && Number.isFinite(t)) this.jumpTime(within(state.zone.utc(t)));
    };
    const write = () => { datetime.value = new Date(state.zone.local(state.utcMs)).toISOString().slice(0, 19); };
    datetime.onblur = write;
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
        if (settings.hidden) write();
      }
      settings.hidden = !open;
      collapse.setAttribute('aria-expanded', String(open));
      // Let the newly revealed grid item lay out before focus scrolls to it.
      if (focus) focusFrame = requestAnimationFrame(() => {
        focusTimer = window.setTimeout(() => focus.focus(), 0);
      });
    };
    collapse.onclick = () => toggle();
    const sessions = $('sessions');
    const expanded = () => sessions.setAttribute('aria-expanded', String(scenes.open));
    expanded();
    sessions.onclick = () => { scenes.open = !scenes.open; };
    scenes.ontoggle = () => {
      expanded();
      if (scenes.open) toggle(false);
    };
    $('place').onclick = () => toggle(true, preset);
    this.clock.onclick = () => toggle(true, datetime);
    $('live').onclick = () => { this.jumpTime(Date.now()); state.rate = 1; };
    const play = () => { state.rate = state.rate === 0 ? 1 : 0; };
    this.play.onclick = play;
    const stepDay = (delta: number) => {
      // The same time on the wall, also over a change of summer time.
      const next = state.zone.utc(state.zone.local(state.utcMs) + delta * 86400000);
      if (next === within(next)) this.jumpTime(next);
    };
    $('previous').onclick = () => stepDay(-1);
    $('next').onclick = () => stepDay(1);
    day.oninput = () => {
      state.rate = 0;
      const midnight = Math.floor(state.zone.local(state.utcMs) / 86400000) * 86400000;
      state.utcMs = within(state.zone.utc(midnight + day.valueAsNumber * 1000));
      this.scrubbed();
    };
    // The keys go through midnight as the tape does: five minutes, an hour.
    day.onkeydown = (e) => {
      const steps: Record<string, number> = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5, PageDown: -60, PageUp: 60 };
      const step = steps[e.key];
      if (!step || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      this.tape.nudge(step);
      this.scrubbed();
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
      if (e.key === 'l' || e.key === 'L') { state.labels = !state.labels; }
    });
    effect(() => {
      const rate = state.rate;
      this.play.classList.toggle('playing', rate !== 0);
      // A speed is worth knowing while the sky runs by itself (style.css).
      const speed = speedText(rate);
      this.play.toggleAttribute('data-speed', !!speed);
      if (speed) this.play.dataset.speed = speed;
      this.play.ariaLabel = rate ? 'Pause' : 'Play';
      this.play.title = speed && `Time runs at ${speed}`;
      for (const b of this.rates) b.setAttribute('aria-pressed', String(Number(b.dataset.rate) === rate));
    });
    // Each second of the sky, and each change of its speed. Time at rest is not now for long.
    effect(() => {
      const live = isNow(read(this.second) * 1000, state.rate, Date.now());
      $('live').toggleAttribute('data-live', live);
      $('live').title = live ? 'The sky now' : 'Back to the sky now';
    });
    let minute = NaN, offset = '';
    effect(() => {
      const { zone } = state, utc = read(this.second) * 1000;
      const second = Math.floor(zone.local(utc) / 1000);
      const label = zone.label(utc);
      if (label !== offset) {
        offset = label;
        $('zone').textContent = label;
        this.clock.title = `Edit date and time · ${label}`;
      }
      const date = new Date(second * 1000);
      const iso = date.toISOString();
      if (Math.floor(second / 60) !== minute) {
        minute = Math.floor(second / 60);
        const year = document.createElement('span'), text = document.createElement('span');
        year.textContent = ` ${iso.slice(0, 4)}`;
        text.append(`${iso.slice(8, 10)} ${this.month.format(date)}`, year, ` · ${iso.slice(11, 16)}`);
        this.clock.replaceChildren(text);
        // The year is news only when it is another one, or is being set (style.css).
        this.clock.classList.toggle('dated', date.getUTCFullYear() !== new Date().getUTCFullYear());
      }
      const time = second - Math.floor(second / 86400) * 86400;
      if (this.day.valueAsNumber !== time) this.day.valueAsNumber = time;
      this.day.setAttribute('aria-valuetext', iso.slice(11, 19));
      if (!this.settings.hidden && document.activeElement !== this.datetime) this.datetime.value = iso.slice(0, 19);
    });
    this.gesture = new Gesture(state, renderer.surface, () => calm.matches);
    this.bindPointer($<HTMLCanvasElement>('sky'));
    this.tape = new Tape(state, () => calm.matches);
    this.tapeView = new TapeView($('tape').querySelector('canvas')!);
    this.bindTape($('tape'));
  }

  private syncPlace() {
    const index = PLACES.findIndex(p => p.latitude === state.place.site.latitude && p.longitude === state.place.site.longitude);
    $<HTMLSelectElement>('preset').value = String(index);
    $('place').querySelector('span')!.textContent = PLACES[index]?.name ?? 'Custom';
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
      void placePhysicsOffThread(place).catch(() => undefined).then((physics) => {
        if (request !== this.placeRequest) return;
        this.renderer.setPlace(place, physics);
      });
    }, delay);
  }

  private bindTape(tape: HTMLElement) {
    const sample = (e: PointerEvent) => ({ x: e.clientX, y: e.clientY, time: e.timeStamp });
    const moving = () => { this.motionUntil = performance.now() + MOTION; };
    // A finger enters as it touches and leaves as it lifts; a drag that goes outside is still inside.
    let over = false, focused = false;
    const hold = () => this.tapeView.hold(over || focused);
    tape.addEventListener('pointerenter', () => { over = true; hold(); });
    tape.addEventListener('pointerleave', () => { over = false; hold(); });
    this.day.addEventListener('focus', () => { focused = this.day.matches(':focus-visible'); hold(); });
    this.day.addEventListener('blur', () => { focused = false; hold(); });
    tape.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !this.tape.press(e.pointerId, sample(e), e.pointerType === 'touch')) return;
      tape.setPointerCapture(e.pointerId);
    });
    tape.addEventListener('pointermove', (e) => {
      const all = e.getCoalescedEvents?.() ?? [];
      if (this.tape.move(e.pointerId, (all.length ? all : [e]).map(sample))) moving();
    });
    tape.addEventListener('pointerup', (e) => {
      this.tape.release(e.pointerId, e.timeStamp);
      if (this.tape.active) moving();
    });
    for (const type of ['pointercancel', 'lostpointercapture'] as const)
      tape.addEventListener(type, (e) => this.tape.release(e.pointerId, e.timeStamp, true));
    tape.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (e.ctrlKey) return;
      const pixels = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      this.tape.nudge(pixels * (e.deltaMode ? 100 / 3 : 1) / 5);
      this.scrubbed();
    }, { passive: false });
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
    const sample = (e: PointerEvent) => ({ x: e.clientX, y: e.clientY, time: e.timeStamp });
    const { gesture } = this;
    const moving = () => { this.motionUntil = performance.now() + MOTION; };
    canvas.addEventListener('pointerdown', (e) => {
      // A touch that stops the sky chooses nothing in it (src/app/finder.ts).
      if (gesture.gliding) e.preventDefault();
      if (e.button !== 0 || !gesture.press(e.pointerId, sample(e), e.pointerType === 'touch')) return;
      canvas.setPointerCapture(e.pointerId);
      dismiss();
    });
    canvas.addEventListener('pointerup', (e) => {
      gesture.release(e.pointerId, e.timeStamp);
      if (gesture.active) moving();
    });
    for (const type of ['pointercancel', 'lostpointercapture'] as const)
      canvas.addEventListener(type, (e) => gesture.release(e.pointerId, e.timeStamp, true));
    canvas.addEventListener('pointermove', (e) => {
      // Browsers send one event a frame. The samples between tell the speed (they need a secure context).
      const all = e.getCoalescedEvents?.() ?? [];
      if (gesture.move(e.pointerId, (all.length ? all : [e]).map(sample))) moving();
    });
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      dismiss();
      // The delta is read before its unit: then Firefox gives pixels as well.
      const { deltaY } = e;
      gesture.wheel(e.clientX, e.clientY, deltaY, e.deltaMode, e.timeStamp);
      moving();
    }, { passive: false });
  }

  /** Set the time to where the finger on the tape has it in the frame of `now`. */
  moveTime(now: number) {
    const before = state.utcMs;
    this.tape.step(now);
    if (state.utcMs !== before) this.scrubbed();
  }

  /** Turn the view to where the fingers and the wheel have it in the frame of `now`. */
  move(now: number) {
    this.gesture.step(now);
    if (this.gesture.active) this.motionUntil = now + MOTION;
  }

  update(sky: Sky, now: number) {
    set(this.second, Math.floor(state.utcMs / 1000));
    const { azimuth, elevation, fov } = state.view;
    this.tapeView.draw(state.utcMs, state.zone, { azimuth: azimuth / DEG, elevation: elevation / DEG, fov: fov / DEG }, state.place.site);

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
    }, (error: Error) => {
      // The next sample is due in a moment, or the device is lost (src/app/recover.ts).
      console.warn(error.message);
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
