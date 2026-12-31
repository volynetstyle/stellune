// The installed app, in two parts, each from a first visit of its own:
//   offline    the manifest, the offline copy with the server stopped, copies on the device that went bad;
//   release    the downloads, and the change of release.
//   pnpm build && pnpm check:pwa [offline|release]        (STELLUNE_BASE for both, to check a site under a path)
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { BrowserContext, Page } from 'playwright-core';
import sharp from 'sharp';
import { preview, type PreviewServer } from 'vite';
import { unpack } from '../src/app/state/compact.ts';
import type { Offline } from '../src/pwa/packs.ts';
import { launchChrome, root, wakeNav } from './browser.mts';
import { named } from './shard.ts';

const dist = root + 'dist/',
  out = root + 'checks/out/',
  port = 5189;
// The site is served from a copy, so that a new release can be put in its place.
const site = root + '.tmp/pwa/';
rmSync(site, { recursive: true, force: true });
cpSync(dist, site, { recursive: true });
mkdirSync(out, { recursive: true });

// ---------------------------------------------------------------- the files
const manifest = JSON.parse(readFileSync(site + 'manifest.webmanifest', 'utf8'));
for (const { src, sizes, type } of [...manifest.icons, ...manifest.screenshots]) {
  const { width, height, format } = await sharp(site + src).metadata();
  assert.equal(`${width}x${height}`, sizes, src);
  assert.equal('image/' + format, type, src);
}
for (const url of [manifest.start_url, ...manifest.shortcuts.map((s: { url: string }) => s.url)])
  assert.ok(existsSync(site + url.replace(/\?.*/, '') + 'index.html'), url);
const offline = JSON.parse(readFileSync(site + 'offline.json', 'utf8')) as Offline;
const listed = Object.values(offline.packs).flatMap((pack) => pack.files);
assert.equal(new Set(listed).size, listed.length, 'A file in two downloads');
for (const path of listed)
  assert.ok(existsSync(site + path) && offline.stores.some(([prefix]) => path.startsWith(prefix)), path);

// ---------------------------------------------------------------- the browser
let server: PreviewServer | undefined;
const start = async () => {
  server = await preview({ root, build: { outDir: site }, preview: { port, strictPort: true, host: '127.0.0.1' } });
};
const stop = async () => {
  // Open connections would keep the old server answering.
  (server!.httpServer as unknown as { closeAllConnections(): void }).closeAllConnections();
  await server!.close();
  server = undefined;
};
const url = `http://127.0.0.1:${port}${process.env.STELLUNE_BASE ?? '/'}`;
const browser = await launchChrome();
const errors: string[] = [];
let context: BrowserContext;
const open = async (path: string) => {
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(page.url() + ': ' + error.message));
  await page.goto(url + path);
  return page;
};
const ready = async (page: Page) => {
  await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, {
    timeout: 180000,
  });
  assert.equal(await page.evaluate(() => document.body.dataset.error), undefined);
};
const controlled = (page: Page) =>
  page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 60000 });
const cacheNames = (page: Page) => page.evaluate(async () => (await caches.keys()).sort());
const count = (page: Page, names: string[]) =>
  page.evaluate(async (names) => {
    let n = 0;
    for (const name of names) if (await caches.has(name)) n += (await (await caches.open(name)).keys()).length;
    return n;
  }, names);
const shellName = /stellune-shell-[0-9a-f]{12}/;
const first = shellName.exec(readFileSync(site + 'sw.js', 'utf8'))![0];
const stores = [...new Set(offline.stores.map(([, name]) => name))];
/** The scene off the network, with a pixel of the sky that is not the page's background. */
const draws = async (page: Page, name: string) => {
  const { channels } = await sharp(await page.screenshot({ path: `${out}pwa-${name}.png` })).stats();
  assert.ok(
    channels.some((c) => c.stdev > 3),
    `${name}: an empty sky`,
  );
};

const scene = 't=2026-08-12T21:30:00Z&az=180&el=35&fov=100&rate=0';
/** The first visit: data read before the service worker took over is kept as well. `seen`: its picture is looked at. */
const firstVisit = async ({ seen }: { seen: boolean }) => {
  context = await browser.newContext({
    viewport: { width: 960, height: 560 },
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const script = seen ? undefined : await context.addInitScript(() => skipFrames(true));
  const visit = await open('sky/?' + scene);
  await ready(visit);
  await controlled(visit);
  await visit.waitForFunction(
    async () => {
      const names = (await caches.keys()).filter((name) => /^stellune-(?!shell-)/.test(name));
      const urls = (await Promise.all(names.map(async (name) => (await caches.open(name)).keys())))
        .flat()
        .map((r) => r.url)
        .join();
      return [
        'sky/hyg.json',
        'sky/gaia.json',
        'catalog.bin',
        'ephemeris/manifest.json',
        '.seph',
        'sky/hyg/L0/',
        'sky/gaia/L1/',
        'landscapes/grandbarachois.json',
        'landscapes/grandbarachois.avif',
        'milkyway.avif',
        'starlight-hyg.avif',
        'starlight-gaia.avif',
      ].every((name) => urls.includes(name));
    },
    null,
    { timeout: 60000, polling: 500 },
  );
  await visit.waitForTimeout(3000);
  assert.equal((await cacheNames(visit)).filter((name) => shellName.test(name)).join(), first);
  await script?.dispose();
  return visit;
};

const offlineCopy = async () => {
  await (await firstVisit({ seen: false })).close();

  await stop();
  await assert.rejects(fetch(url));
  const away = await open('sky/?' + scene);
  await ready(away);
  await draws(away, 'offline');
  // Pages never opened, an address without its slash, and one that does not exist.
  for (const [path, at] of [
    ['', ''],
    ['objects/saturn/', 'objects/saturn/'],
    ['learn/twilight', 'learn/twilight/'],
    ['no/such/page/', ''],
  ] as const) {
    await away.goto(url + path);
    assert.equal(away.url(), url + at);
    assert.ok(await away.locator('h1').isVisible());
  }
  await away.close();
  console.log('Offline after one visit: the scene, every page, an unknown address');

  // ---------------------------------------------------------------- a copy that went bad
  await start();
  const spoiling = await open('learn/twilight/');
  await controlled(spoiling);
  /** The files among those kept that `sum` finds to be as shipped. */
  const intact = async (page: Page, paths: string[]) => {
    const sums = await page.evaluate(
      (paths) =>
        Promise.all(
          paths.map(async (path) => {
            const kept = await (await caches.match(path, { ignoreVary: true }))!.arrayBuffer();
            return [...new Uint8Array(await crypto.subtle.digest('SHA-256', kept))]
              .map((b) => b.toString(16).padStart(2, '0'))
              .join('');
          }),
        ),
      paths.map((path) => url + path),
    );
    return paths.filter(
      (path, i) =>
        createHash('sha256')
          .update(readFileSync(site + path))
          .digest('hex') === sums[i],
    );
  };
  // One bit in the middle of everything the scene has read, whatever kind of data it is: the lengths stay right.
  const spoilt = await spoiling.evaluate(async (base) => {
    const paths: string[] = [];
    for (const name of (await caches.keys()).filter((n) => /^stellune-(?!shell-)/.test(n))) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) {
        // Pictures of the site's pages, which are no data of the sky.
        if (request.url.startsWith(base + 'atlas/')) continue;
        const bytes = new Uint8Array(await (await cache.match(request))!.arrayBuffer());
        bytes[bytes.length >> 1]! ^= 1;
        await cache.put(request.url, new Response(bytes));
        paths.push(request.url.slice(base.length));
      }
    }
    return paths;
  }, url);
  for (const name of ['sky/gaia.json', 'catalog.bin', 'manifest.json', '.seph', '/hyg/L0/', '.avif', 'milkyway'])
    assert.ok(
      spoilt.some((path) => path.includes(name)),
      `${name} was not kept`,
    );
  assert.deepEqual(await intact(spoiling, spoilt), []);
  await spoiling.close();
  const mended = await open('sky/?' + scene);
  await ready(mended);
  await draws(mended, 'mended');
  // The same view as on the first visit, so it needs each of them. They are kept after they are read.
  for (let i = 0; (await intact(mended, spoilt)).length < spoilt.length; i++) {
    assert.ok(i < 120, 'Bad copies are still kept');
    await mended.waitForTimeout(500);
  }
  await context.close();
  console.log(`${spoilt.length} bad copies on the device found and replaced`);
};

const change = async () => {
  // ---------------------------------------------------------------- the downloads
  const page = await firstVisit({ seen: true });
  await wakeNav(page);
  await page.locator('#collapse').click();
  const row = page.locator('[data-pack=wide]'),
    button = row.locator('button');
  await row.waitFor({ state: 'visible' });
  await row.scrollIntoViewIfNeeded();
  // The sky behind the panel has been drawn. A page waits by its frames unless it is told otherwise.
  await page.evaluate(() => holdFrames(true));
  const polling = 100;
  // Stopping keeps what has arrived. A local server could finish before the click, so each file takes a little longer.
  await page.evaluate(() => {
    const read = window.fetch;
    window.fetch = async (...request) => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return read(...request);
    };
  });
  await button.click();
  await page.waitForFunction(
    () => document.querySelector<HTMLProgressElement>('[data-pack=wide] progress')!.value > 100,
    null,
    { polling: 20 },
  );
  await button.click();
  await page.waitForFunction(() => document.querySelector('[data-pack=wide] button')!.textContent === 'Save', null, {
    polling,
  });
  const partial = await count(page, stores),
    { files } = offline.packs.wide;
  assert.ok(partial > 100 && partial < files.length, `${partial} of ${files.length} files after stopping`);
  await button.click();
  await page.waitForFunction(() => document.querySelector('[data-pack=wide] button')!.textContent === 'Remove', null, {
    timeout: 120000,
    polling,
  });
  await page.screenshot({ path: out + 'pwa-panel.png' });
  // What is kept is what was shipped, under the names the service worker reads.
  const digests = await page.evaluate(
    async (paths) =>
      Promise.all(
        paths.map(async (path) => {
          const bytes = await (await caches.match(path, { ignoreVary: true }))!.arrayBuffer();
          return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
            .map((b) => b.toString(16).padStart(2, '0'))
            .join('');
        }),
      ),
    files.map((path) => url + path),
  );
  files.forEach((path, i) =>
    assert.equal(
      digests[i],
      createHash('sha256')
        .update(readFileSync(site + path))
        .digest('hex'),
      path,
    ),
  );

  // A link to the scene reproduces it.
  await page.locator('#share').click();
  await page.waitForFunction(() => document.querySelector('#share')!.textContent === 'Link copied', null, { polling });
  const link = new URL(await page.evaluate(() => navigator.clipboard.readText())),
    shared = unpack(link.searchParams);
  assert.deepEqual([...link.searchParams.keys()], ['s'], 'a shared link is short');
  assert.equal(shared.get('t'), '2026-08-12T21:30:00.000Z');
  for (const [key, value] of [
    ['az', '180'],
    ['el', '35'],
    ['fov', '100'],
    ['rate', '0'],
    ['lat', '50.4501'],
    ['terrain', '1'],
  ])
    assert.equal(shared.get(key!), value, key);
  await page.close();

  await stop();
  // A hemisphere, a landscape and an ephemeris of the next decade that no visit has read.
  const south = await open('sky/?t=2034-01-20T14:00:00Z&lat=-24.6272&lon=-70.4042&h=2635&az=180&el=40&fov=120&rate=0');
  await ready(south);
  await draws(south, 'south');
  await south.close();
  // A decade that is not saved says so instead of waiting.
  const past = await open('sky/?t=1925-01-20T22:00:00Z&rate=0');
  await past.waitForFunction(() => /1920/.test(document.body.dataset.error ?? ''), null, { timeout: 60000 });
  await past.close();
  errors.length = 0;
  console.log(`Offline after a download: ${files.length} files, another hemisphere and decade`);

  // ---------------------------------------------------------------- a new release
  await start();
  const worker = readFileSync(site + 'sw.js', 'utf8'),
    second = first.replace(/.{4}$/, 'beef'),
    third = first.replace(/.{4}$/, 'dead');
  const beside = await open('objects/'),
    running = await open('sky/?' + scene);
  await ready(running);
  const update = () =>
    running.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      await registration!.update().catch(() => {});
      const next = registration!.installing;
      if (next) await new Promise<void>((done) => next.addEventListener('statechange', () => done(), { once: true }));
      return next?.state;
    });
  // A page that does not match its hash: the release is refused whole, and the one in use stays.
  const about = readFileSync(site + 'about/index.html', 'utf8');
  writeFileSync(site + 'about/index.html', about.replace('</article>', '<p>changed</p></article>'));
  writeFileSync(site + 'sw.js', worker.replaceAll(first, third));
  assert.equal(await update(), 'redundant');
  assert.ok(!(await cacheNames(running)).includes(third));
  assert.equal(await running.locator('#update').count(), 0);

  writeFileSync(site + 'about/index.html', about);
  writeFileSync(site + 'sw.js', worker.replaceAll(first, second));
  assert.equal(await update(), 'installed');
  await running.locator('#update').waitFor();
  await beside.locator('#update').waitFor();
  await running.screenshot({ path: out + 'pwa-update.png' });
  // The scene on screen comes back after the update, not the one the page was opened with.
  await running.locator('#next').click();
  await running.locator('#update button').first().click();
  await running.waitForURL((address) => !!unpack(address.searchParams).get('t')?.startsWith('2026-08-13'));
  await ready(running);
  assert.match((await running.locator('#clock .when').textContent()) ?? '', /^14 Aug 2026Friday00:30/);
  assert.equal(await running.locator('#update').count(), 0);
  // The other tab was not reloaded, lost its notice, and can still read the release it runs on.
  assert.equal(beside.url(), url + 'objects/');
  await beside.waitForFunction(() => !document.querySelector('#update'));
  assert.deepEqual(
    (await cacheNames(running)).filter((name) => shellName.test(name)),
    [first, second].sort(),
  );
  assert.equal(await count(running, stores), await count(beside, stores));
  assert.ok((await count(running, stores)) >= files.length, 'The downloads survive a release with the same data');
  console.log('A damaged release is refused; a whole one waits, keeps the scene and leaves other tabs alone');

  // Removing a download.
  await wakeNav(running);
  await running.locator('#collapse').click();
  await running.locator('[data-pack=wide] button', { hasText: 'Remove' }).click();
  await running.waitForFunction(() => document.querySelector('[data-pack=wide] button')!.textContent === 'Save');
  const after = await running.evaluate(
    async (paths) =>
      (await Promise.all(paths.map((path) => caches.match(path, { ignoreVary: true })))).filter(Boolean).length,
    files.map((path) => url + path),
  );
  // The panel's own refresh can race a tile the sky asks for again.
  assert.ok(after < 20, `${after} files left`);
  await context.close();
};

try {
  const parts = { offline: offlineCopy, release: change };
  for (const name of named) assert.ok(name in parts, `Unknown part "${name}"`);
  for (const [name, part] of Object.entries(parts)) {
    if (named.length && !named.includes(name)) continue;
    await start();
    await part();
    if (server) await stop();
    assert.deepEqual(errors, []);
  }
  console.log('ok');
} finally {
  await browser.close();
  if (server) await stop();
  rmSync(site, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
