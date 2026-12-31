// What is left at an address that the site has moved away from: every page sends its reader on, to the same page and the same
// scene, for links to scenes are out in the world. The service worker of the old address would go on showing the copy that it
// keeps, so the one here takes its place, removes that copy and itself, and loads the open pages again.
//
//   node --experimental-strip-types tools/moved.mts https://stellune.pages.dev/ dist        (STELLUNE_BASE: the old path)
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { routes } from '../src/site/pages.ts';

const [to = '', out = 'dist'] = process.argv.slice(2);
const home = new URL(to);
if (home.protocol !== 'https:' || !to.endsWith('/')) throw new Error(`Not an address to move to: ${to}`);
const base = process.env.STELLUNE_BASE ?? '/';

const page = (route: string) => {
  const url = home.href + (route ? route + '/' : '');
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>Stellune has moved</title>
    <link rel="canonical" href="${url}">
    <script>
      location.replace(${JSON.stringify(home.href)} + location.pathname.slice(${base.length}) + location.search + location.hash);
    </script>
    <noscript><meta http-equiv="refresh" content="0; url=${url}"></noscript>
  </head>
  <body><p>Stellune has moved to <a href="${url}">${home.host}</a>.</p></body>
</html>
`;
};
const worker = `addEventListener('install', () => skipWaiting());
addEventListener('activate', (event) =>
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(names.filter((name) => /^stellune[-.]/.test(name)).map((name) => caches.delete(name)));
      await registration.unregister();
      for (const page of await clients.matchAll({ type: 'window', includeUncontrolled: true }))
        if (page.url.startsWith(registration.scope)) await page.navigate(page.url).catch(() => {});
    })(),
  ),
);
`;

rmSync(out, { recursive: true, force: true });
const write = (file: string, text: string) => {
  mkdirSync(dirname(join(out, file)), { recursive: true });
  writeFileSync(join(out, file), text);
};
for (const route of routes) write(route ? `${route}/index.html` : 'index.html', page(route));
write('404.html', page(''));
write('sw.js', worker);
