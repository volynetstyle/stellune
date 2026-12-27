// Phones take the GPU, or the whole page, from a tab in the background. Either way the scene comes back.
import { set } from 'reflex-quant';
import type { Clock } from './clock.ts';
import { sceneAddress } from '../state/link.ts';
import { asks, followed, REMEMBERED, report, type Loss } from './loss.ts';
import { $ } from '../state/settings.ts';
import { lossReport, message, reopen } from '../state/shown.ts';

/** The page reads it before any script runs (index.html). */
const SCENE = 'stellune-scene';
/** The losses of this tab, for the next one (src/app/runtime/loss.ts). */
const LOST = 'stellune-losses';
/** The mark of the first complete sky (src/app/runtime/clock.ts). */
export const READY = 'stellune-ready';

const open = () => {
  const address = sceneAddress(true);
  if (address === location.href) location.reload();
  else location.replace(address);
};
const read = (key: string) => {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string | null) => {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch {
    /* Without storage the page opens as its address says. */
  }
};

/** The losses before this one. */
const past = (): Loss[] => {
  try {
    const losses: unknown = JSON.parse(read(LOST) ?? '[]');
    return Array.isArray(losses) ? (losses as Loss[]) : [];
  } catch {
    return [];
  }
};

/** What the browser tells of the graphics processor and of itself. Older ones do not name the processor. */
function described(device: GPUDevice) {
  const info = device.adapterInfo as GPUAdapterInfo | undefined;
  const names = info ? [info.vendor, info.architecture, info.device, info.description].filter(Boolean) : [];
  return [
    `GPU: ${names.join(', ') || 'not named'}`,
    `features: ${[...device.features].join(', ')}`,
    `browser: ${navigator.userAgent}`,
    `screen: ${screen.width} × ${screen.height} at ${devicePixelRatio}`,
  ];
}

/** Opens the scene again when the GPU device is lost: at once, or when someone looks at it again. */
export function recover(device: GPUDevice, clock: Clock) {
  void device.lost.then(({ reason, message: words }) => {
    const now = performance.now(),
      ready = performance.getEntriesByName(READY)[0]?.startTime,
      { width, height } = $<HTMLCanvasElement>('sky');
    const loss: Loss = {
      at: Date.now(),
      open: now,
      ready: ready === undefined ? undefined : now - ready,
      reason,
      message: words,
      hidden: document.hidden,
      frames: clock.frames,
      width,
      height,
      steps: followed(now),
    };
    const losses = [...past(), loss].slice(-REMEMBERED),
      text = JSON.stringify(losses);
    write(LOST, text);
    // Without storage nothing would end a row of losses.
    if (asks(losses) || read(LOST) !== text) {
      set(message, 'The graphics processor keeps stopping. Closing other tabs may help. ');
      set(lossReport, report(losses, described(device)));
      set(reopen, open);
    } else if (!document.hidden) open();
    else document.addEventListener('visibilitychange', open, { once: true });
  });
}

/** Keeps the scene of a hidden page for the case that the system ends it. A page that is left in the usual way clears it. */
export function keepScene() {
  let leaving = false;
  addEventListener('pagehide', () => {
    leaving = true;
    write(SCENE, null);
  });
  addEventListener('pageshow', () => (leaving = false));
  document.addEventListener('visibilitychange', () => {
    if (!leaving) write(SCENE, document.hidden ? JSON.stringify([location.href, sceneAddress(true)]) : null);
  });
}
