// How the pages of the atlas change one into another: in place, by layers that the compositor moves, in whatever order and haste
// the reader asks for them.
//   pnpm build && pnpm check:motion [chrome|engines]
import assert from 'node:assert/strict';
import { chromium, firefox, webkit, type Browser, type Page } from 'playwright-core';
import { chromeOptions } from './browser.mts';
import { serveDist } from './dist-server.ts';
import { named } from './shard.ts';

const server = await serveDist(5185);
const { url } = server;
const errors: string[] = [];

interface Change {
  /** What was animated: the pseudo-element or the element, and the properties of its keyframes. */
  parts: Record<string, string[]>;
  types: string[];
}
declare global {
  /** One document for the whole visit. */
  var visit: string | undefined;
  var changes: Change[];
}
/** Runs in the page: keeps what every view transition animates. */
function watch() {
  globalThis.changes = [];
  const start = document.startViewTransition?.bind(document);
  if (!start) return;
  document.startViewTransition = ((update: never) => {
    const change: Change = { parts: {}, types: [] },
      transition = start(update);
    globalThis.changes.push(change);
    transition.ready.then(
      () => {
        change.types = [...(transition.types ?? [])];
        for (const animation of document.getAnimations()) {
          const effect = animation.effect as KeyframeEffect;
          // A hover is no part of it.
          if (animation instanceof CSSTransition) continue;
          const properties = effect.getKeyframes().flatMap((frame) => Object.keys(frame));
          change.parts[effect.pseudoElement ?? 'element ' + effect.target?.className] = [...new Set(properties)].filter(
            (name) => !['offset', 'computedOffset', 'easing', 'composite'].includes(name),
          );
        }
      },
      () => {},
    );
    return transition;
  }) as typeof document.startViewTransition;
}
async function open(browser: Browser, path: string, options: Parameters<Browser['newPage']>[0] = {}) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block', ...options });
  page.on('pageerror', (error) => errors.push(`${browser.browserType().name()} ${page.url()}: ${error.message}`));
  await page.addInitScript(watch);
  await page.goto(url + path);
  await page.evaluate(() => void (globalThis.visit = 'one'));
  return page;
}
/** Resolves when the page at the address is there and nothing moves. On the way back the address changes before the change of
 *  the pages begins, so the page has to say itself which one it is. */
async function arrived(page: Page, path: string) {
  await page.waitForURL(url + path);
  await page.waitForFunction(
    (path) =>
      new URL(document.querySelector<HTMLLinkElement>('link[rel=canonical]')!.href).pathname === path &&
      !document.documentElement.hasAttribute('data-astro-transition'),
    '/' + path,
  );
  assert.equal(await page.evaluate(() => globalThis.visit), 'one', `${path || 'home'}: loaded anew`);
}
const last = (page: Page) => page.evaluate(() => globalThis.changes.at(-1)!);
const nav = (page: Page, path: string) => page.locator(`#navigation a[href="/${path}"]`);

async function inChrome() {
  const browser = await chromium.launch(chromeOptions());
  try {
    const page = await open(browser, '');
    // ------------------------------------------------------------ a picture flies, and only layers move
    await nav(page, 'objects/').click();
    await arrived(page, 'objects/');
    assert.equal(await nav(page, 'objects/').getAttribute('aria-current'), 'page');
    await page.locator('.grid a[href="/objects/saturn/"]').click();
    await arrived(page, 'objects/saturn/');
    assert.match(await page.title(), /^Saturn/);
    const { parts } = await last(page);
    for (const part of ['old', 'new', 'group'])
      assert.ok(`::view-transition-${part}(obj-saturn)` in parts, `${part}: ${Object.keys(parts).join()}`);
    assert.ok('::view-transition-group(masthead)' in parts);
    const light = ['opacity', 'translate', 'transform', 'scale', 'rotate', 'mixBlendMode'],
      // The browser's own way to take a box from one place to another.
      box = [...light, 'width', 'height', 'backdropFilter'];
    for (const [part, properties] of Object.entries(parts)) {
      assert.ok(part.startsWith('::view-transition-'), `${part} is drawn anew in every frame`);
      for (const property of properties)
        assert.ok((part.includes('group') ? box : light).includes(property), `${part}: ${property}`);
    }
    // The script of the page works on the page that has come.
    await page.keyboard.press('/');
    assert.ok(await page.locator('dialog').isVisible());
    await page.locator('dialog input').fill('mars');
    await page.keyboard.press('Enter');
    await arrived(page, 'objects/mars/');

    // ------------------------------------------------------------ the picture that is there flies before its own size has come
    await nav(page, 'objects/').click();
    await arrived(page, 'objects/');
    let give = () => {};
    const given = new Promise<void>((done) => (give = done));
    await page.route(/m31(-640)?\.webp/, (route) => given.then(() => route.continue()));
    const picture = page.locator('.grid a[href="/objects/m31/"] img'),
      small = await picture.evaluate((img: HTMLImageElement) => img.currentSrc);
    await picture.click();
    await arrived(page, 'objects/m31/');
    const large = page.locator('.detail figure img'),
      look = () =>
        large.evaluate((img: HTMLImageElement) => ({
          src: img.currentSrc,
          there: img.complete && img.naturalWidth > 0,
          width: img.getBoundingClientRect().width,
        }));
    const before = await look();
    assert.equal(before.src, small);
    assert.ok(before.there);
    give();
    await page.waitForFunction(
      (was) => document.querySelector<HTMLImageElement>('.detail figure img')!.currentSrc !== was,
      small,
    );
    assert.equal((await look()).width, before.width);
    await page.unroute(/m31(-640)?\.webp/);
    await page.goBack();
    await arrived(page, 'objects/');
    await page.goBack();
    await arrived(page, 'objects/mars/');

    // ------------------------------------------------------------ back to where one was
    await page.goBack();
    await arrived(page, 'objects/saturn/');
    await nav(page, 'calendar/').click();
    await arrived(page, 'calendar/');
    await page.evaluate(() => scrollTo(0, 400));
    await page.locator('footer a[href="/stars/"]').click();
    await arrived(page, 'stars/');
    assert.equal(await page.evaluate(() => scrollY), 0);
    await page.goBack();
    await arrived(page, 'calendar/');
    assert.ok((await page.evaluate(() => scrollY)) > 300, 'the place on the page is lost');
    await page.goForward();
    await arrived(page, 'stars/');

    // ------------------------------------------------------------ in haste
    // Each click comes in the middle of the change before it, and is meant for the page that is under it.
    const count = await page.evaluate(() => globalThis.changes.length);
    for (const path of ['learn/', 'objects/', 'calendar/', 'learn/']) {
      await nav(page, path).click();
      await page.waitForURL(url + path);
    }
    await arrived(page, 'learn/');
    assert.equal(await page.locator('h1').innerText(), 'Learn');
    assert.ok((await page.evaluate(() => globalThis.changes.length)) >= count + 4);
    // Several before the first has answered: the last one counts.
    await page.evaluate(() => {
      for (const path of ['/objects/', '/calendar/', '/'])
        document.querySelector<HTMLElement>(`#navigation a[href="${path}"]`)!.click();
    });
    await arrived(page, '');
    assert.equal(await page.locator('.home').count(), 1);

    // ------------------------------------------------------------ the objects of the home page
    await page.locator('.choices [data-object="jupiter"]').click();
    await page.waitForFunction(() => document.querySelector('.orbit')?.getAttribute('data-object') === 'jupiter');
    const turned = await last(page);
    assert.deepEqual(turned.types, ['carousel']);
    await page.waitForFunction(() => !document.getAnimations().some((a) => !(a instanceof CSSTransition)));
    // A choice that is still on its way when the page is left changes nothing after it.
    await page.evaluate(() => {
      document.querySelector<HTMLElement>('.choices [data-object="mars"]')!.click();
      document.querySelector<HTMLElement>('#navigation a[href="/learn/"]')!.click();
    });
    await arrived(page, 'learn/');
    // Who comes back finds the object chosen last, and who comes from the page of one finds that.
    await page.locator('a.brand').click();
    await arrived(page, '');
    assert.equal(await page.locator('.orbit').getAttribute('data-object'), 'mars');
    assert.equal(await page.locator('.choices [aria-current=true]').getAttribute('data-object'), 'mars');
    await page.locator('dialog a[href="/objects/neptune/"]').evaluate((a: HTMLElement) => a.click());
    await arrived(page, 'objects/neptune/');
    await page.locator('a.brand').click();
    await arrived(page, '');
    assert.equal(await page.locator('.orbit').getAttribute('data-object'), 'neptune');
    assert.ok('::view-transition-old(obj-neptune)' in (await last(page)).parts);
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => document.querySelector('.orbit')?.getAttribute('data-object') === 'moon');

    // ------------------------------------------------------------ red light
    await page.locator('#night').click();
    await nav(page, 'objects/').click();
    await arrived(page, 'objects/');
    assert.ok(await page.evaluate(() => document.documentElement.classList.contains('red')));
    assert.equal(await page.locator('#night').getAttribute('aria-pressed'), 'true');
    // What is taken out of the page by its name is not behind its red filter.
    for (const part of Object.keys((await last(page)).parts)) assert.match(part, /\((root|\*)\)$/);
    await page.locator('#night').click();

    // ------------------------------------------------------------ another release
    await page.route('**/about/', async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        body: (await response.text()).replace(/(<script type="module" src=")([^"]+)/, '$1$2?next'),
      });
    });
    await page.locator('footer a[href="/about/"]').click();
    await page.waitForURL(url + 'about/');
    await page.waitForFunction(() => globalThis.visit === undefined);
    await page.close();

    // ------------------------------------------------------------ still
    const still = await open(browser, 'objects/', { reducedMotion: 'reduce' });
    await still.locator('.grid a[href="/objects/moon/"]').click();
    await arrived(still, 'objects/moon/');
    for (const change of await still.evaluate(() => globalThis.changes)) assert.deepEqual(change.parts, {});
    await still.close();
    console.log('Chrome: one document, layers only, haste, the way back, red light, another release, reduced motion');
  } finally {
    await browser.close();
  }
}

async function elsewhere() {
  for (const engine of [webkit, firefox]) {
    const browser = await engine.launch();
    try {
      const page = await open(browser, '');
      for (const path of ['objects/', 'learn/', 'calendar/']) {
        await nav(page, path).click();
        await arrived(page, path);
      }
      await page.goBack();
      await arrived(page, 'learn/');
      for (const path of ['objects/', 'calendar/', '']) await nav(page, path).click();
      await arrived(page, '');
      await page.locator('.choices [data-object="saturn"]').click();
      await page.waitForFunction(() => document.querySelector('.orbit')?.getAttribute('data-object') === 'saturn');
      await page.locator('.caption').click();
      await arrived(page, 'objects/saturn/');
      const own = await page.evaluate(() => 'startViewTransition' in document);
      console.log(`${engine.name()} ${browser.version()}: OK, ${own ? 'with' : 'without'} view transitions of its own`);
    } finally {
      await browser.close();
    }
  }
}

try {
  const parts = { chrome: inChrome, engines: elsewhere };
  for (const name of named) assert.ok(name in parts, `Unknown part "${name}"`);
  for (const [name, part] of Object.entries(parts)) if (!named.length || named.includes(name)) await part();
  assert.deepEqual(errors, []);
} finally {
  await server.close();
}
