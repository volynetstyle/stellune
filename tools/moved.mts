// What is left at an address that the site has moved away from: every page sends its reader on, to the same page and the same
// scene, for links to scenes are out in the world; the front page, and whatever is not known, leads to the sky. The service
// worker of the old address would go on showing the copy that it keeps, so the one here takes its place, removes that copy and
// itself, and loads the open pages again.
//
//   pnpm build && node --experimental-strip-types tools/moved.mts https://stellune.pages.dev/ dist      dist/ is replaced
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { routesOf } from '../checks/routes.ts';

const [to = '', out = 'dist'] = process.argv.slice(2);
const home = new URL(to);
if (home.protocol !== 'https:' || !to.endsWith('/')) throw new Error(`Not an address to move to: ${to}`);

const page = (route: string) => {
  const url = `${home.href}${route || 'sky'}/`;
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>Stellune has moved</title>
    <link rel="canonical" href="${url}">
    <script>
      location.replace(${JSON.stringify(url)} + location.search + location.hash);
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

// The pages that the site has, by the build that stands there.
const routes = routesOf(out);
rmSync(out, { recursive: true, force: true });
const write = (file: string, text: string) => {
  mkdirSync(dirname(join(out, file)), { recursive: true });
  writeFileSync(join(out, file), text);
};
for (const route of routes) write(route ? `${route}/index.html` : 'index.html', page(route));
write('404.html', page(''));
write('sw.js', worker);
