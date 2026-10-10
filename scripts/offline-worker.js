/* Core asset list is injected by the build; detailed maps and kernels are cached on demand. */
const VERSION = __STELLUNE_VERSION__;
const ASSETS = __STELLUNE_ASSETS__;
const CACHE = `stellune-offline-${VERSION}`;

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      try {
        // A failed download must never advertise a partially cached version as ready.
        for (const url of ASSETS) {
          const response = await fetch(new Request(url, { cache: 'reload' }));
          if (!response.ok || new URL(response.url).origin !== self.location.origin)
            throw new Error(`Cannot cache ${url}`);
          // Pages canonicalizes .html URLs. Store a clean response so its redirect
          // metadata cannot interfere with a later offline navigation.
          await cache.put(
            url,
            new Response(response.body, {
              status: response.status,
              statusText: response.statusText,
              headers: response.headers,
            }),
          );
        }
      } catch (error) {
        await caches.delete(CACHE);
        throw error;
      }
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Retain the previous bundle for tabs still running its JavaScript.
      const keys = (await caches.keys()).filter((key) => key.startsWith('stellune-offline-'));
      const older = keys.filter((key) => key !== CACHE);
      await Promise.all(older.slice(0, -1).map((key) => caches.delete(key)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'ACTIVATE_UPDATE') self.skipWaiting();
  if (event.data?.type === 'STATUS') {
    event.waitUntil(
      (async () => {
        const cache = await caches.open(CACHE);
        const ready = (await Promise.all(ASSETS.map((url) => cache.match(url)))).every(Boolean);
        event.ports[0]?.postMessage({ ready, version: VERSION, assets: ASSETS.length });
      })(),
    );
  }
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (event.request.mode === 'navigate' && url.pathname === '/') {
    // The local shell starts instantly and never depends on a server timestamp.
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        const requested = url.searchParams.get('lang');
        const language =
          requested === 'uk' || requested === 'en'
            ? requested
            : self.navigator.languages
                ?.find((value) => /^(uk|en)(-|$)/i.test(value))
                ?.slice(0, 2)
                .toLowerCase() || 'en';
        return (await cache.match(`/offline-${language}.html`)) || fetch(event.request);
      })(),
    );
    return;
  }
  const detail = url.pathname.startsWith('/planetary/') || url.pathname.startsWith('/textures/');
  if (!ASSETS.includes(url.pathname) && !url.pathname.startsWith('/assets/') && !detail) return;
  event.respondWith(
    (async () => {
      const current = await caches.open(CACHE);
      const cached = await current.match(url.pathname);
      if (cached) return cached;
      // Old lazy chunks can still be requested by a tab during an update.
      const previous = detail ? undefined : await caches.match(url.pathname);
      if (previous) return previous;
      const response = await fetch(event.request);
      if (detail && response.ok && new URL(response.url).origin === self.location.origin)
        await current.put(url.pathname, response.clone()).catch(() => {});
      return response;
    })(),
  );
});
