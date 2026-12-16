// Phones take the GPU, or the whole page, from a tab in the background. Either way the scene comes back.
import { sceneAddress } from './link.ts';
import { status } from './settings.ts';

/** The page reads it before any script runs (index.html). */
const SCENE = 'stellune-scene';
const LOST = 'stellune-lost';
/** The mark of the first complete sky (src/app/clock.ts). */
export const READY = 'stellune-ready';
/** A device lost again this soon after the sky was ready, or before, will not hold, ms. A slow device loads for longer. */
const AGAIN = 30_000;

const open = () => {
  const address = sceneAddress(true);
  if (address === location.href) location.reload();
  else location.replace(address);
};
const read = (key: string) => {
  try { return sessionStorage.getItem(key); } catch { return null; }
};
const write = (key: string, value: string | null) => {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch { /* Without storage the page opens as its address says. */ }
};

/** Opens the scene again when the GPU device is lost: at once, or when someone looks at it again. */
export function recover(device: GPUDevice) {
  void device.lost.then(() => {
    const before = read(LOST), ready = performance.getEntriesByName(READY)[0]?.startTime ?? Infinity;
    write(LOST, '1');
    if (before && performance.now() - ready < AGAIN) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'Open the sky again';
      button.onclick = open;
      status.replaceChildren('The graphics processor stopped twice. Closing other tabs may help. ', button);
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
