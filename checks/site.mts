// Exercise the built site and its boundary with the WebGPU application.
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import type { RenderState } from '../src/render/frame.ts';
import { ORIGINS } from '../src/services/services.ts';
import { address } from '../tools/build/settings.ts';
import type { Browser } from 'playwright-core';
import { launchChrome, openSky, root, startServer, wakeNav } from './browser.mts';
import { serveDist } from './dist-server.ts';
import { routesOf } from './routes.ts';

const routes = routesOf(root + 'dist');

// Nothing for development ships: no benchmark, timer, readbacks, check hooks or debug views in the scripts (src/app/
// main.ts and src/render/inspect.ts are guarded by import.meta.env.DEV), no comments or dev blocks in the shaders
// (tools/build/production.ts), no source maps or notes among the files.
const shipped = readdirSync(`${root}dist`, { recursive: true, encoding: 'utf8' });
assert.deepEqual(
  shipped.filter((f) => /\.(map|md)$/.test(f)),
  [],
);
for (const file of shipped.filter((f) => /\.(js|css|html)$/.test(f))) {
  const path = root + 'dist/' + file;
  const bytes = readFileSync(path);
  if (bytes.length < 1024) continue;
  for (const [ext, unpack] of [
    ['br', brotliDecompressSync],
    ['gz', gunzipSync],
  ] as const) {
    const compressed = readFileSync(path + '.' + ext);
    assert.ok(compressed.length < bytes.length && unpack(compressed).equals(bytes), file + '.' + ext);
  }
}
const scripts = shipped
  .filter((f) => f.endsWith('.js'))
  .map((f) => readFileSync(`${root}dist/${f}`, 'utf8'))
  .join('\n');
for (const field of ['ensureTargets', 'moonPhotometry', 'resetAdaptation'])
  assert.ok(!scripts.includes(field), `Unshortened internal property ${field}`);
for (const marker of [
  'bench',
  'timestamp-query',
  'timestampWrites',
  'readScene',
  'readColumn',
  'enableTimer',
  'getCompilationInfo',
  'captureReadout',
  'stellune.show',
  'FLAG_GEOMETRY',
  'pf.probe',
  'emissionDelta',
  'emissionProbe',
  'deltaY * -display.glare',
  '#if DEV',
  'Moffat',
])
  assert.ok(!scripts.includes(marker), `${marker} in the production scripts`);

for (const route of routes) {
  const html = readFileSync(`${root}dist/${route ? route + '/' : ''}index.html`, 'utf8');
  assert.ok(html.includes(`<link rel="canonical" href="${address}${route ? route + '/' : ''}"`));
  assert.match(html, /<title>[^<]+<\/title>/);
  const sky = route === 'sky';
  assert.ok(html.includes(`content="connect-src ${["'self'", ...(sky ? ORIGINS : [])].join(' ')}; object-src 'none';`));
  assert.match(html, /<meta property="og:image"/);
  assert.doesNotMatch(html, /<meta name="planetarium"/);
  if (sky) assert.match(html, /<canvas id="sky"/);
  else {
    assert.match(html, /<h1>/);
    assert.doesNotMatch(html, /<canvas|\.seph|stars\.bin/);
  }
}

// The planetarium on the dev server, whose stellune handle reads the GPU state: sampled immediately after the
// first frame at each selected instant. Waiting for a screenshot can mask a transient overexposure.
async function sampleSky(browser: Browser, errors: string[]) {
  const dev = await startServer(5188);
  try {
    const sky = await browser.newPage();
    sky.on('pageerror', (error) => errors.push(sky.url() + ': ' + error.message));
    await openSky(sky, dev.url + '?t=2026-08-12T21:30:00Z&rate=0');
    const [night, dawn, dark] = await sky.evaluate(async () => {
      const { renderer } = (window as unknown as { stellune: { renderer: RenderState } }).stellune;
      const day = document.querySelector<HTMLInputElement>('#day')!;
      const seek = async (seconds: number) => {
        day.valueAsNumber = seconds;
        day.dispatchEvent(new Event('input'));
        await new Promise(requestAnimationFrame);
        const a = await renderer.readAdaptation();
        return { exposure: a[0]!, luminance: a[1]!, scene: a[13]!, x: a[14]!, y: a[15]! };
      };
      return [await seek(0), await seek(36000), await seek(0)] as const;
    });
    assert.ok(night.luminance < 0.1 && dawn.luminance > 1000);
    // sceneExposure may store the scene below the eye's exposure, by a power of two, so the solar centre fits.
    const storage = Math.log2(dawn.exposure / dawn.scene);
    assert.ok(storage >= 0 && Number.isInteger(storage), `scene/eye exposure ratio 2^${storage}`);
    assert.ok(Math.hypot(dawn.x - night.x, dawn.y - night.y) > 0.01);
    assert.deepEqual(dark, night);

    // Both DOM commands and the dev harness write the same settings. Check the reactive controls
    // without relying on an animation frame to reconcile them.
    const controls = await sky.evaluate(() => {
      type State = typeof import('../src/app/state/settings.ts').state;
      const { state } = (window as unknown as { stellune: { state: State } }).stellune;
      const labels = document.querySelector<HTMLInputElement>('#showLabels')!;
      const refraction = document.querySelector<HTMLInputElement>('#refraction')!;
      const rate = document.querySelector<HTMLButtonElement>('[data-rate="60"]')!;
      state.labels = false;
      state.options = { ...state.options, refraction: false };
      state.rate = 60;
      const synced = !labels.checked && !refraction.checked && rate.getAttribute('aria-pressed') === 'true';
      labels.click();
      refraction.click();
      document.querySelector<HTMLButtonElement>('[data-rate="0"]')!.click();
      return { synced, labels: state.labels, refraction: state.options.refraction, rate: state.rate };
    });
    assert.deepEqual(controls, { synced: true, labels: true, refraction: true, rate: 0 });
    await sky.evaluate(() => {
      // Tromsø selects snowfield automatically.
      for (const [id, value] of [
        ['lat', '69.6492'],
        ['lon', '18.9553'],
        ['height', '10'],
      ]) {
        const field = document.querySelector<HTMLInputElement>('#' + id)!;
        field.value = value!;
        field.dispatchEvent(new Event('change'));
      }
      const land = document.querySelector<HTMLSelectElement>('#land')!;
      for (const choice of ['field', 'auto']) {
        land.value = choice;
        land.dispatchEvent(new Event('change'));
      }
    });
    await sky.waitForFunction(
      () => {
        const { renderer } = (window as unknown as { stellune: { renderer: RenderState } }).stellune;
        return renderer.landscapeId === 'snowfield' && renderer.atmosphere.version > 1;
      },
      null,
      { timeout: 90000 },
    );
    assert.equal(await sky.locator('#lat').inputValue(), '69.6492');
    // "Keep the screen on", pressed on, off and on again before the browser has answered: one lock is held, and it is let
    // go of. A refusal turns the switch off.
    const awake = await sky.evaluate(async () => {
      const held = new Set<object>(),
        answers: (() => void)[] = [],
        toggle = document.querySelector<HTMLInputElement>('#awake')!;
      let refused = false;
      navigator.wakeLock.request = () =>
        new Promise((resolve, reject) => {
          const lock = { release: async () => void held.delete(lock) };
          answers.push(() => {
            if (refused) return reject(new DOMException('Low battery', 'NotAllowedError'));
            held.add(lock);
            resolve(lock as unknown as WakeLockSentinel);
          });
        });
      const answer = async () => {
        for (const give of answers.splice(0)) give();
        await new Promise((resolve) => setTimeout(resolve, 20));
      };
      const seen: [boolean, number][] = [];
      const see = () => seen.push([toggle.checked, held.size]);
      for (let i = 0; i < 3; i++) toggle.click();
      await answer();
      see();
      toggle.click();
      await answer();
      see();
      refused = true;
      toggle.click();
      await answer();
      see();
      return seen;
    });
    assert.deepEqual(awake, [
      [true, 1],
      [false, 0],
      [false, 0],
    ]);
    await sky.close();
  } finally {
    await dev.server.close();
  }
}

const browser = await launchChrome();
const devErrors: string[] = [];
await sampleSky(browser, devErrors);
assert.deepEqual(devErrors, []);
const server = await serveDist(5186);
const { url } = server;
const out = root + 'checks/out';
mkdirSync(out, { recursive: true });
try {
  for (const path of routes) {
    const response = await fetch(url + path + '?ref=test');
    assert.equal(response.status, 200);
    assert.equal(response.url, url + (path ? path + '/' : '') + '?ref=test');
    await response.body?.cancel();
  }
  const page = await browser.newPage();
  const errors: string[] = [];
  const requests: string[] = [];
  page.on('pageerror', (error) => errors.push(page.url() + ': ' + error.message));
  page.on('response', (r) => {
    // Only a deployment puts the way of the space station into the site, and without it the sky is whole (src/app/objects/overhead.ts).
    if (r.status() >= 400 && !r.url().endsWith('/data/station.bin')) errors.push(r.url());
  });
  /** The hosts that scripts have connected to: the policy leaves out pictures, such as those of the object card. */
  const connected = new Set<string>();
  page.on('request', (r) => {
    requests.push(r.url());
    if (r.resourceType() === 'fetch') connected.add(new URL(r.url()).hostname);
  });

  await page.goto(url);
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    await page.screenshot({ path: `${out}/home-${width}.png` });
  }
  await page.locator('.choices [data-object="saturn"]').click();
  // The carousel decodes the picture and changes inside a view transition.
  await page.waitForFunction(
    (href) => document.querySelector<HTMLAnchorElement>('.caption')?.href === href,
    url + 'objects/saturn/',
  );
  await page.locator('.caption').click();
  await page.waitForURL('**/objects/saturn/');
  await page.locator('#search').click();
  await page.locator('dialog input').fill('M31');
  await page.keyboard.press('Enter');
  await page.waitForURL('**/objects/m31/');
  await page.locator('#night').click();
  await page.reload();
  assert.equal(await page.locator('#night').getAttribute('aria-pressed'), 'true');
  await page.locator('#night').click();
  assert.ok(!requests.some((r) => /\/data\/|\/textures\/|\/main-.*\.js/.test(r)));
  const offline = await browser.newPage({ javaScriptEnabled: false });
  await offline.goto(url + 'objects/moon/');
  assert.equal(await offline.locator('h1').innerText(), 'Moon');
  assert.ok(await offline.locator('article .primary').isVisible());
  await offline.close();
  // The planetarium is a document of its own, and the browser changes to it and back from it by a transition. A page whose styles
  // come after its body has begun, and its scripts after that, is shown between the two. It is entered by the transition as well,
  // and nothing is reported.
  const slow = await browser.newPage();
  slow.on('pageerror', (error) => errors.push('slow, ' + slow.url() + ': ' + error.message));
  await slow.addInitScript(() => {
    // A graphics processor in software holds the browser for ten seconds and more, and the transition with it.
    Object.defineProperty(navigator, 'gpu', { value: undefined });
    addEventListener('pagereveal', (e) => {
      Object.assign(window, { entered: e.viewTransition ? 'by a transition' : 'at once' });
    });
  });
  for (const [files, wait] of [
    ['**/*.css', 30],
    ['**/*.js', 300],
  ] as const)
    await slow.route(files, async (route) => {
      await new Promise((done) => setTimeout(done, wait));
      await route.continue();
    });
  await slow.goto(url + 'about/');
  for (const [link, to] of [
    ['footer a[href="/sky/"]', url + 'sky/'],
    ['a.brand', url],
  ] as const) {
    await slow.locator(link).click();
    await slow.waitForURL(to);
    // The page may be loaded before its first frame.
    await slow.waitForFunction(() => 'entered' in window);
    assert.equal(await slow.evaluate(() => (window as unknown as { entered: string }).entered), 'by a transition', to);
  }
  await slow.close();
  // A page connects only where its policy lets it, whatever runs in it.
  const strict = await browser.newPage({ bypassCSP: false });
  await strict.goto(url + 'about/');
  assert.equal(
    await strict.evaluate(async () => {
      const refused = new Promise((resolve) =>
        addEventListener('securitypolicyviolation', (e) => resolve(e.effectiveDirective), { once: true }),
      );
      await fetch('/manifest.webmanifest');
      await fetch('https://api.open-meteo.com/').catch(() => {});
      return refused;
    }),
    'connect-src',
  );
  await strict.close();
  console.log('Static HTML, navigation and client isolation OK', routes.length, 'routes');

  await page.goto(url + '?t=2026-08-28T22:00:00Z&look=moon&rate=0&terrain=0&land=field');
  await page.waitForURL('**/sky/?*');
  await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, {
    timeout: 180000,
  });
  assert.equal(await page.evaluate(() => document.body.dataset.error), undefined);
  // Left alone, the sky has nothing over it but the time.
  await page.mouse.move(400, 400);
  await page.locator('#panel[data-quiet]').waitFor();
  await wakeNav(page);
  await page.waitForFunction(() => !document.querySelector('#panel[data-quiet]'));
  await page.locator('#collapse').click();
  assert.ok(await page.locator('#settings').isVisible());
  await page.keyboard.press('Escape');
  await page.locator('#next').click();
  await page.waitForFunction(() => document.querySelector('#clock .when')?.textContent?.startsWith('30 Aug 2026'));
  await page.locator('#day').fill('43200');
  await page.waitForFunction(() => document.querySelector('#clock .time')?.textContent?.includes('12:00'));
  await wakeNav(page);
  await page.locator('#search').click();
  // The rows are filled as the dialog opens, though the search index is built only after the first frame.
  assert.equal(await page.locator('dialog .results > div > button').first().textContent(), 'SunTrack · Star');
  await page.locator('dialog input').fill('Sirius');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('#target h2')?.textContent === 'Sirius');
  await page.locator('#target > button').click();
  await page.locator('#day').fill('79200');
  await page.waitForFunction(() => document.querySelector('#clock .time')?.textContent?.includes('22:00'));
  await wakeNav(page);
  await page.locator('a.brand').click();
  await page.waitForURL(url);
  await page.locator('#menu').click();
  await page.locator('nav a[href="/sky/"]').click();
  await page.waitForURL('**/sky/');
  await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, {
    timeout: 180000,
  });
  assert.equal(await page.evaluate(() => document.body.dataset.error), undefined);
  // A production page exposes nothing for checks: the GPU state is sampled on the dev server below.
  assert.equal(await page.evaluate(() => 'stellune' in window), false);
  assert.ok(await page.locator('#gesture').isVisible());
  await page.mouse.move(180, 320);
  await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('#sky')!;
    new MutationObserver(() => {
      canvas.dataset.resized = '1';
    }).observe(canvas, { attributes: true, attributeFilter: ['width'] });
  });
  await page.mouse.wheel(0, -100);
  await page.locator('#gesture').waitFor({ state: 'hidden' });
  await page.waitForTimeout(500);
  // Motion does not coarsen the picture.
  assert.ok(
    await page.evaluate(
      () =>
        document.querySelector('canvas')!.width === innerWidth && !document.querySelector('canvas')!.dataset.resized,
    ),
  );
  await page.locator('#clock').click();
  await page.waitForFunction(() => document.activeElement?.id === 'datetime');
  for (const [width, height] of [
    [320, 568],
    [844, 390],
    [1280, 720],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForFunction((w) => document.querySelector('canvas')?.width === w, width);
    const fits = await page.evaluate(() => {
      const settings = document.querySelector('#settings')!;
      const bar = document.querySelector('.timeline')!;
      return (
        settings.scrollWidth <= settings.clientWidth &&
        bar.scrollWidth <= bar.clientWidth &&
        settings.getBoundingClientRect().bottom <= bar.getBoundingClientRect().top &&
        bar.getBoundingClientRect().bottom <= innerHeight
      );
    });
    assert.ok(fits, `settings and timeline fit ${width} × ${height}`);
  }
  await page.keyboard.press('Escape');
  await wakeNav(page);
  await page.locator('#night').click();
  await page.screenshot({ path: out + '/sky-red.png' });

  // A short link (tests/compact.test.ts has what it stands for): its time and place, and the planets of its decade alone,
  // asked for before any script is there.
  const shared = await browser.newPage(),
    decades: string[] = [];
  shared.on('pageerror', (error) => errors.push(shared.url() + ': ' + error.message));
  shared.on('request', (r) => decades.push(...(/de440s-\d+/.exec(r.url()) ?? [])));
  await shared.goto(url + 'sky/?s=JJo5LQAAARLWhygoogFKadDvQAAAiFFazGcrjX9KVBFjfo');
  await shared.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, {
    timeout: 180000,
  });
  assert.equal(await shared.evaluate(() => document.body.dataset.error), undefined);
  assert.deepEqual([...new Set(decades)], ['de440s-1990']);
  assert.equal(await shared.locator('#lat').inputValue(), '-33.86');
  assert.equal(await shared.locator('#land').inputValue(), 'field');
  await shared.close();

  assert.deepEqual(errors, []);
  // The checks lift the policy for the tables they keep (checks/kept.ts), so it is held against what was asked for.
  assert.deepEqual([...connected], ['127.0.0.1']);
  console.log('Legacy scene URL, settings, clock, star search and red mode OK; nothing for development shipped');
} finally {
  await browser.close();
  await server.close();
}
