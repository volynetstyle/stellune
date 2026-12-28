// Imported only by the development server.
import { batch, peek } from 'reflex-quant';
import { inspect } from '../../render/inspect.ts';
import { flag, jumpTime, num, query, standing, state, switches, viewFrom } from '../state/settings.ts';
import type { Controls } from '../input/controls.ts';
import type { Labels } from '../sky/labels.ts';
import type { Overlays } from '../sky/overlays.ts';
import type { World } from './world.ts';
import type { Clock } from './clock.ts';

export function debug({ renderer, catalog }: World, ui: Controls, overlays: Overlays, labels: Labels, clock: Clock) {
  const inspected = inspect(renderer);
  if (query.get('probe') === 'emission') {
    const gain = num('gain', 1000, 1, 1e6);
    const badge = document.createElement('button');
    badge.style.cssText =
      'position:fixed;top:50%;left:12px;z-index:100;background:#111d;color:white;padding:8px;border:1px solid #777;border-radius:6px';
    badge.title = 'A · Normal     B · Without emission fields     D · Difference';
    document.body.append(badge);
    state.labels = false;
    document.getElementById('labels')!.style.visibility = 'hidden';
    const select = (mode: string) => {
      const emissionProbe = mode === 'A' || mode === 'B' ? mode : 'D';
      state.options = { ...state.options, emissionProbe, emissionGain: gain };
      badge.textContent =
        emissionProbe === 'D'
          ? `D · ΔY emission ×${gain}`
          : emissionProbe === 'B'
            ? 'B · Without emission fields'
            : 'A · Normal';
    };
    select(query.get('mode')?.toUpperCase() ?? 'D');
    badge.onclick = () =>
      select(state.options.emissionProbe === 'A' ? 'B' : state.options.emissionProbe === 'B' ? 'D' : 'A');
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.altKey || e.metaKey || (e.target as HTMLElement).matches('input,select,textarea')) return;
      if (/^[abd]$/i.test(e.key)) select(e.key.toUpperCase());
    });
  }
  const {
    device,
    surface: { canvas },
  } = renderer;
  const benchSeconds = num('bench', 0);
  const bench =
    benchSeconds > 0
      ? { timed: inspected.enableTimer(), frames: [] as number[], cpu: [] as number[], start: 0 }
      : undefined;
  /** Checks: another scene in the same page (time, view, switches and look=, as in the URL), with the eye adapted
   *  afresh; resolves a few frames later. The landscape and the GPU resources are kept, and so are the place and its air
   *  where the text names no other (lat=, lon=, h=, aod=, ozone=). */
  const show = (text: string) => {
    // The capture harness also records diagnostics for scenes with no labels or open panel.
    ui.captureReadout = true;
    const q = new URLSearchParams(text);
    const t = Date.parse(q.get('t') ?? '');
    if (Number.isFinite(t)) jumpTime(t);
    state.rate = num('rate', 0, -Infinity, Infinity, q);
    state.view = viewFrom(q);
    state.options = { ...state.options, ...switches(q) };
    state.labels = flag('labels', true, q);
    const { place } = state,
      { latitude, longitude, height } = place.site,
      { aerosolDepth, ozone } = place.atmosphere;
    const site = {
      latitude: num('lat', latitude, -90, 90, q),
      longitude: num('lon', longitude, -180, 180, q),
      height: num('h', height, -400, 8000, q),
    };
    const air = {
      ...place.atmosphere,
      aerosolDepth: num('aod', aerosolDepth, 0, 0.6, q),
      ozone: num('ozone', ozone, 0, 450, q),
    };
    const travels = site.latitude !== latitude || site.longitude !== longitude || site.height !== height,
      moves = travels || air.aerosolDepth !== aerosolDepth || air.ozone !== ozone;
    if (moves)
      batch(() => {
        if (travels) place.site = site;
        place.atmosphere = air;
      });
    const asked = place.atmosphere;
    const arrived = () => {
      const now = peek(standing);
      return now.site === place.site && now.atmosphere === place.atmosphere;
    };
    const look = () => (clock.lookAt = q.get('look') ?? undefined);
    const there = () => {
      if (place.atmosphere !== asked) throw new Error('The place asked for cannot be had');
      look();
    };
    // Adapt again once the new scene is on screen: a narrow field adapts to what the last frame shows.
    const after = (n: number) =>
      new Promise<void>((resolve) => {
        const until = clock.frames + n;
        const wait = () =>
          clock.frames >= until &&
          clock.sky?.instant.utcMs === state.utcMs &&
          arrived() &&
          !renderer.stars.pending &&
          !clock.assetsPending
            ? resolve()
            : requestAnimationFrame(wait);
        wait();
      });
    // An object is looked for in the sky of its own place.
    if (!moves) look();
    return (moves ? after(0).then(there) : Promise.resolve())
      .then(() => after(2))
      .then(() => {
        renderer.readapt();
        return after(3);
      });
  };
  // For checks and the console: the renderer with its readbacks, the state, and the sky of the last frame.
  (window as unknown as { stellune: unknown }).stellune = {
    renderer: inspected,
    state,
    show,
    overlays,
    /** The names on screen: the text, its box in CSS pixels, and whether it is only fading away. */
    names: () => labels.shown(),
    catalog,
    get sky() {
      return clock.sky;
    },
  };

  return (now: number, dt: number, cpuStart: number) => {
    if (!bench || clock.frames <= 3 || document.body.dataset.bench) return;
    bench.start ||= now;
    bench.frames.push(dt * 1000);
    bench.cpu.push(performance.now() - cpuStart);
    if (now - bench.start > benchSeconds * 1000) {
      const stats = (v: number[]) => {
        const s = [...v].sort((a, b) => a - b);
        return { median: s[Math.floor(s.length / 2)]!, p95: s[Math.floor(s.length * 0.95)]!, count: s.length };
      };
      document.body.dataset.bench = JSON.stringify({
        adapter: device.adapterInfo
          ? `${device.adapterInfo.vendor} ${device.adapterInfo.architecture} ${device.adapterInfo.description}`.trim()
          : '',
        resolution: [canvas.width, canvas.height],
        timestamps: bench.timed,
        frameInterval: stats(bench.frames),
        cpuRender: stats(bench.cpu),
        passes: renderer.timer?.summary() ?? {},
      });
    }
  };
}
