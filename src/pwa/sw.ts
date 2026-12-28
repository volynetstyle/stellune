// The service worker. It keeps one complete release of the site: every page, script, style and font, each checked
// against its hash, so a page never meets a script of another release. Sky data is kept as it is first read.
// A new release waits until the visitor asks for it or the last tab closes.
//
// tools/build/pwa.ts compiles this file alone and fills in RELEASE. It can import types only.
import type { Release } from './packs.ts';

declare const RELEASE: Release;
interface WorkerEvent extends Event {
  waitUntil(work: Promise<unknown>): void;
}
interface RequestEvent extends WorkerEvent {
  readonly request: Request;
  respondWith(response: Promise<Response>): void;
}
const worker = self as unknown as {
  addEventListener<E extends Event>(type: string, listener: (event: E) => void): void;
  skipWaiting(): Promise<void>;
  clients: { claim(): Promise<void> };
};

const { base, shell, stores } = RELEASE;
const SHELL = /^stellune-shell-/;
const byUrl = { ignoreSearch: true, ignoreVary: true };

/** Every file or none. One that differs from what this release was built with fails the install; the browser tries again later. */
async function install() {
  const names = (await caches.keys()).filter((name) => SHELL.test(name) && name !== RELEASE.cache);
  const old = await Promise.all(names.map((name) => caches.open(name)));
  const cache = await caches.open(RELEASE.cache);
  try {
    await Promise.all(
      Object.entries(shell).map(async ([path, integrity]) => {
        const url = base + path;
        // A hashed name never changes its content.
        if (path.startsWith('assets/'))
          for (const release of old) {
            const kept = await release.match(url, byUrl);
            if (kept) return cache.put(url, kept);
          }
        const response = await fetch(url, { cache: 'no-cache', integrity });
        if (response.status !== 200) throw new Error(`${path}: ${response.status}`);
        await cache.put(url, response);
      }),
    );
  } catch (error) {
    await caches.delete(RELEASE.cache);
    throw error;
  }
}

/** Drops what no page can read. Tabs opened before this release still load the scripts of the one before it. */
async function activate() {
  const names = await caches.keys();
  const before = names.filter((name) => SHELL.test(name) && name !== RELEASE.cache).at(-1);
  const kept = new Set([RELEASE.cache, before, ...stores.map(([, cache]) => cache)]);
  await Promise.all(
    names.filter((name) => name.startsWith('stellune-') && !kept.has(name)).map((name) => caches.delete(name)),
  );
  await worker.clients.claim();
}

async function page(request: Request, path: string): Promise<Response> {
  const route = path.replace(/(^|\/)index\.html$/, '$1');
  const directory = route && !route.endsWith('/') ? route + '/' : route;
  if (shell[directory]) {
    if (directory !== path) return Response.redirect(base + directory + new URL(request.url).search, 302);
    const kept = await (await caches.open(RELEASE.cache)).match(base + directory, byUrl);
    if (kept) return kept;
  }
  return fetch(request).catch(() => Response.redirect(base, 302));
}

async function file(request: Request): Promise<Response> {
  const kept = (await (await caches.open(RELEASE.cache)).match(request, byUrl)) ?? (await caches.match(request, byUrl));
  return kept ?? fetch(request);
}

async function data(event: RequestEvent, name: string): Promise<Response> {
  const { request } = event;
  const cache = await caches.open(name);
  // `reload`: the page has found the copy kept here to be bad (src/asset.ts). The new one takes its place.
  const again = request.cache === 'reload';
  const kept = again ? undefined : await cache.match(request, byUrl);
  if (kept) return kept;
  try {
    // Past the HTTP cache: a copy from before this release would otherwise stay for good.
    const response = await fetch(new Request(request, { cache: again ? 'reload' : 'no-cache' }));
    // A full disk only means the file is read from the network again.
    if (response.status === 200) event.waitUntil(cache.put(request.url, response.clone()).catch(() => {}));
    return response;
  } catch (error) {
    if (request.signal.aborted) throw error;
    return new Response(null, { status: 504, statusText: 'Offline' });
  }
}

worker.addEventListener<WorkerEvent>('install', (event) => event.waitUntil(install()));
worker.addEventListener<WorkerEvent>('activate', (event) => event.waitUntil(activate()));
worker.addEventListener<MessageEvent>('message', (event) => {
  if (event.data === 'activate') void worker.skipWaiting();
});
worker.addEventListener<RequestEvent>('fetch', (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (request.method !== 'GET' || origin !== location.origin || !pathname.startsWith(base)) return;
  const path = pathname.slice(base.length);
  if (request.mode === 'navigate') return event.respondWith(page(request, path));
  const store = stores.find(([prefix]) => path.startsWith(prefix));
  if (!store) {
    // What no release holds (the sitemap, a file added since) goes to the network untouched.
    if (shell[path] || path.startsWith('assets/')) event.respondWith(file(request));
  } else if (request.cache !== 'no-cache' && request.cache !== 'no-store') {
    // A page that asks for a fresh copy keeps it itself (src/pwa/store.ts).
    event.respondWith(data(event, store[1]));
  }
});
