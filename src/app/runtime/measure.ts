// One message about a visit when the page is left, and one when the graphics processor stops: src/services/visit.ts says what
// is in them. Most visits send none, so that all the messages of a day stay within what the server may take.
import type { Visit } from '../../services/visit.ts';
import { measured } from '../../site/measured.ts';
import type { Loss } from './loss.ts';

/** One visit of so many is measured. A free plan takes 100,000 messages a day. */
const ONE_OF = 20;
/** The last pictures in motion that are looked at, and the fewest that say something. */
const MOST = 1024,
  FEWEST = 60;

/** The hash in the name of this script. The number of the commit would make a new release of each. */
const RELEASE = /-([\w-]{8})\.js/.exec(import.meta.url)?.[1];

const chosen = measured() && Math.random() * ONE_OF < 1;
const gaps = new Float32Array(chosen ? MOST : 0);
let moved = 0,
  moving = false,
  seen = 0,
  since = document.hidden ? undefined : 0,
  device: GPUDevice | undefined;

/** A picture was drawn, `gap` ms after the one before. */
export function drawn(gap: number, inMotion: boolean) {
  if (!chosen) return;
  // The first of a motion comes after a rest.
  if (inMotion && moving) gaps[moved++ % MOST] = gap;
  moving = inMotion;
}

/** The names of landscapes tell roughly where the observer stands. */
export const placeless = (text: string) => text.replace(/landscapes?[ /][\w.-]+/g, 'landscape');

function common(): Visit {
  const info = device?.adapterInfo as GPUAdapterInfo | undefined,
    canvas = document.querySelector<HTMLCanvasElement>('#sky'),
    page = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  return {
    release: RELEASE,
    vendor: info?.vendor,
    architecture: info?.architecture,
    textures: device?.features.has('texture-compression-bc')
      ? 'bc'
      : device?.features.has('texture-compression-astc')
        ? 'astc'
        : 'none',
    pointer: matchMedia('(pointer: coarse)').matches ? 'coarse' : 'fine',
    network: (navigator as { connection?: { effectiveType?: string } }).connection?.effectiveType,
    installed: navigator.serviceWorker?.controller ? 'yes' : 'no',
    pixels: canvas ? (canvas.width * canvas.height) / 1e6 : 0,
    ratio: devicePixelRatio,
    answered: page?.responseStart,
  };
}
const send = (visit: Visit) => void navigator.sendBeacon?.('/t', JSON.stringify(visit));

/** Every one: they are rare, and each is a sky that went out. */
export function measureLoss({ reason, ready, steps }: Loss, lost: GPUDevice) {
  if (!measured()) return;
  device = lost;
  const last = steps.findLast((step) => step.to === undefined);
  send({ ...common(), kind: 'loss', outcome: reason, detail: placeless(last?.name ?? ''), weight: 1, ready });
}

/** `ready` names the mark of the first complete sky. */
export function measureVisit(ready: string) {
  if (!chosen) return;
  let sent = false;
  document.addEventListener('visibilitychange', () => {
    const now = performance.now();
    if (!document.hidden) {
      since = now;
      return;
    }
    seen += now - (since ?? now);
    since = undefined;
    // A phone may end the page without another word. What comes after it is seen again is not told.
    if (sent || !measured()) return;
    sent = true;
    const at = performance.getEntriesByName(ready)[0]?.startTime,
      failed = document.body.dataset.error,
      times = gaps.slice(0, Math.min(moved, MOST)).sort(),
      part = (p: number) => (times.length < FEWEST ? 0 : times[Math.floor(p * (times.length - 1))]!);
    send({
      ...common(),
      kind: 'visit',
      outcome: at !== undefined ? 'ready' : failed ? 'failed' : 'left',
      detail: failed && placeless(failed),
      weight: ONE_OF,
      ready: at,
      seen: seen / 1000,
      median: part(0.5),
      slow: part(0.95),
      moved,
    });
  });
}
/** The graphics processor that the sky is drawn with. */
export const drawnBy = (gpu: GPUDevice) => void (device = gpu);
