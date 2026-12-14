// Imported only by the development server.
import { inspect } from '../render/inspect.ts';
import { flag, num, state, switches, viewFrom } from './settings.ts';
import type { Controls } from './controls.ts';
import type { Overlays } from './overlays.ts';
import type { World } from './world.ts';
import type { Clock } from './clock.ts';

export function debug({ renderer, catalog }: World, ui: Controls, overlays: Overlays, clock: Clock) {
  const inspected = inspect(renderer);
  const { device, surface: { canvas } } = renderer;
  const benchSeconds = num('bench', 0);
  const bench = benchSeconds > 0
    ? { timed: inspected.enableTimer(), frames: [] as number[], cpu: [] as number[], start: 0 } : undefined;
  /** Checks: another scene in the same page (time, view, switches and look=, as in the URL), with the eye adapted
   *  afresh; resolves a few frames later. The place, the landscape and the GPU resources are kept. */
  const show = (text: string) => {
    // The capture harness also records diagnostics for scenes with no labels or open panel.
    ui.captureReadout = true;
    const q = new URLSearchParams(text);
    const t = Date.parse(q.get('t') ?? '');
    if (Number.isFinite(t)) ui.jumpTime(t);
    state.rate = num('rate', 0, -Infinity, Infinity, q);
    state.view = viewFrom(q);
    state.options = { ...state.options, ...switches(q) };
    state.labels = flag('labels', true, q);
    clock.lookAt = q.get('look') ?? undefined;
    // Adapt again once the new scene is on screen: a narrow field adapts to what the last frame shows.
    const after = (n: number) => new Promise<void>((resolve) => {
      const until = clock.frames + n;
      const wait = () => (clock.frames >= until && clock.sky?.instant.utcMs === state.utcMs &&
        !renderer.stars.pending && !clock.assetsPending ? resolve() : requestAnimationFrame(wait));
      wait();
    });
    return after(2).then(() => { renderer.readapt(); return after(3); });
  };
  // For checks and the console: the renderer with its readbacks, the state, and the sky of the last frame.
  (window as unknown as { stellune: unknown }).stellune = { renderer: inspected, state, show, overlays, catalog, get sky() { return clock.sky; } };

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
        adapter: device.adapterInfo ? `${device.adapterInfo.vendor} ${device.adapterInfo.architecture} ${device.adapterInfo.description}`.trim() : '',
        resolution: [canvas.width, canvas.height],
        timestamps: bench.timed,
        frameInterval: stats(bench.frames),
        cpuRender: stats(bench.cpu),
        passes: renderer.timer?.summary() ?? {},
      });
    }
  };
}
