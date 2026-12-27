// Registers the service worker, offers a new release when one is ready, and runs the install buttons. Every page of
// the production site loads it once it is done itself (src/site/ui.ts).
import { resume } from './resume.ts';
import { missing, offline, save } from './store.ts';

const base = import.meta.env.BASE_URL;
const HOUR = 3_600_000;
const { serviceWorker } = navigator;

function offer(waiting: ServiceWorker) {
  document.getElementById('update')?.remove();
  const box = document.createElement('div');
  box.id = 'update';
  box.setAttribute('role', 'status');
  const text = document.createElement('span');
  text.textContent = 'A new version is ready.';
  const button = (name: string, act: () => void) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = name;
    b.onclick = act;
    return b;
  };
  box.append(
    text,
    button('Update', () => {
      // Only the tab that asked reloads. The others keep running on the scripts of the release before.
      serviceWorker.addEventListener(
        'controllerchange',
        () => {
          const address = resume.address();
          if (address === location.href) location.reload();
          else location.replace(address);
        },
        { once: true },
      );
      waiting.postMessage('activate');
    }),
    button('Later', () => box.remove()),
  );
  document.body.append(box);
}

/** The first visit reads its data before the service worker can see it. Keep what the page has read by then. */
function keepFirstVisit() {
  const start = performance.now(),
    paths = new Set<string>();
  const observer = new PerformanceObserver((list) => {
    for (const { name, startTime } of list.getEntries()) {
      const { origin, pathname } = new URL(name);
      if (startTime < start && origin === location.origin && pathname.startsWith(base))
        paths.add(pathname.slice(base.length));
    }
  });
  observer.observe({ type: 'resource', buffered: true });
  // Long enough for the requests under way at the start.
  setTimeout(async () => {
    observer.disconnect();
    try {
      const list = await offline();
      await save(list, await missing(list, paths), AbortSignal.timeout(HOUR));
    } catch {
      /* The next visit reads it again, and keeps it. */
    }
  }, 5000);
}

async function register() {
  if (!serviceWorker.controller) serviceWorker.addEventListener('controllerchange', keepFirstVisit, { once: true });
  const registration = await serviceWorker.register(base + 'sw.js', { scope: base });
  const watch = (next: ServiceWorker | null) => {
    if (!next) return;
    const check = () => {
      // Without a controller this is the first install, not an update.
      if (next.state === 'installed' && serviceWorker.controller) offer(next);
      else if (next.state !== 'installed') document.getElementById('update')?.remove();
    };
    next.addEventListener('statechange', check);
    check();
  };
  watch(registration.waiting ?? registration.installing);
  registration.addEventListener('updatefound', () => watch(registration.installing));
  // An installed app can stay open for days.
  let checked = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || Date.now() - checked < HOUR) return;
    checked = Date.now();
    registration.update().catch(() => {});
  });
}

interface InstallEvent extends Event {
  prompt(): Promise<unknown>;
}
/** Chrome's install event can come before this module has loaded, so the page holds it (index.html). */
const held = globalThis as { stelluneInstall?: InstallEvent };
function installButtons() {
  // The planetarium's panel brings a button of its own, before this module or after it (src/app/ui/panel.tsx).
  const show = () => {
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-install]')) b.hidden = !held.stelluneInstall;
  };
  document.addEventListener('click', async (e) => {
    if (!(e.target as Element).closest('[data-install]')) return;
    const event = held.stelluneInstall;
    // An event prompts once.
    delete held.stelluneInstall;
    await event?.prompt();
    show();
  });
  // After the page's own listener, which holds the event.
  addEventListener('beforeinstallprompt', show);
  addEventListener('appinstalled', () => {
    delete held.stelluneInstall;
    show();
  });
  show();
}

installButtons();
if (serviceWorker) register().catch((error: Error) => console.warn('No offline copy:', error.message));
