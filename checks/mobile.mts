// The planetarium on a phone: touch, a dense display, a lost GPU, a page ended in the background, and engines without
// WebGPU. Frame times are not judged here (README, "Phones").
//   node --experimental-strip-types checks/mobile.mts
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { firefox, webkit, devices, type Page } from 'playwright-core';
import sharp from 'sharp';
import type { RenderState } from '../src/render/frame.ts';
import { benign, launchChrome, root, startServer } from './browser.mts';

interface Scope {
  stellune: { renderer: RenderState; state: { view: { azimuth: number; elevation: number; fov: number }; rate: number } };
  frames: { at: number; width: number }[];
}
const out = root + 'checks/out/';
mkdirSync(out, { recursive: true });
const { server, url } = await startServer(5190);
const browser = await launchChrome();
const errors: string[] = [];
// The CPU renderer gets a smaller screen: what is checked is the sequence, not the rate.
const [W, H] = process.env.STELLUNE_GPU === 'swiftshader' ? [240, 420] : [390, 844], full = 3 * W;
const phone = { viewport: { width: W, height: H }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };
const middle = { x: 0, y: Math.round(H / 4), width: W, height: Math.round(H / 3) };
const ready = async (page: Page) => {
  await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, { timeout: 180_000 });
  assert.equal(await page.evaluate(() => document.body.dataset.error), undefined);
};
const watch = (page: Page) => {
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !benign(m.text()) && !m.text().includes('Device was destroyed')) errors.push(m.text()); });
  return page;
};
const view = (page: Page) => page.evaluate(() => {
  const { view, rate } = (window as unknown as Scope).stellune.state;
  return { ...view, rate };
});

try {
  const context = await browser.newContext(phone);
  const page = watch(await context.newPage());
  const day = 't=2026-06-21T09:30:00Z&az=180&el=10&fov=70&rate=0&land=field&presentation=adaptive';
  await page.goto(`${url}?${day}`);
  await ready(page);
  await page.evaluate(() => {
    const scope = window as unknown as Scope, { renderer } = scope.stellune, draw = renderer.render;
    scope.frames = [];
    renderer.render = function (...args) {
      draw.apply(renderer, args);
      scope.frames.push({ at: performance.now(), width: renderer.surface.canvas.width });
    };
  });

  // ---------------------------------------------------------------- touch
  const cdp = await context.newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', ...points: [number, number][]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  const before = await view(page);
  await touch('touchStart', [W / 2, H / 2]);
  for (let i = 1; i <= 20; i++) await touch('touchMove', [W / 2 + 4 * i, H / 2 + 2 * i]);
  const during = await page.evaluate(async () => {
    // The last event of the drag is on screen within the next frame.
    await new Promise((resolve) => setTimeout(resolve, 100));
    return (window as unknown as Scope).frames.at(-1)!.width;
  });
  await touch('touchEnd');
  const after = await view(page);
  assert.ok(after.azimuth < before.azimuth - 0.05 && after.elevation > before.elevation, 'The sky follows the finger');
  assert.ok(during < full && during >= full / 2, `${during} px wide in motion`);
  await touch('touchStart', [W / 2 - 45, H / 2], [W / 2 + 45, H / 2]);
  for (let i = 1; i <= 10; i++) await touch('touchMove', [W / 2 - 45 - 5 * i, H / 2], [W / 2 + 45 + 5 * i, H / 2]);
  await touch('touchEnd');
  const zoomed = await view(page);
  assert.ok(Math.abs(zoomed.fov / after.fov - 90 / 190) < 0.02, `A pinch from 90 to 190 px: ${zoomed.fov / after.fov}`);
  await page.waitForFunction((full) => (window as unknown as Scope).frames.at(-1)!.width === full, full, { timeout: 60_000 });
  console.log('Touch turns and zooms the sky, coarser in motion and at full resolution after');

  // ---------------------------------------------------------------- a still sky
  const rate = (ms: number) => page.evaluate(async (ms) => {
    const { frames } = window as unknown as Scope, from = frames.length;
    await new Promise((resolve) => setTimeout(resolve, ms));
    return ((frames.length - from) * 1000) / ms;
  }, ms);
  await page.waitForTimeout(11_000);
  const still = await rate(3000);
  assert.ok(still > 0 && still <= 4.5, `${still} frames a second with nothing to see change`);
  const picture = await page.screenshot({ clip: middle });
  // A touch wakes it: the next frame does not wait for the still picture's time.
  const woke = await page.evaluate(async () => {
    const { frames } = window as unknown as Scope, count = frames.length, start = performance.now();
    document.getElementById('sky')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 2 }));
    while (frames.length === count) await new Promise((resolve) => requestAnimationFrame(resolve));
    return frames[count]!.at - start;
  });
  console.log(`A still day sky: ${still.toFixed(1)} frames a second, ${woke.toFixed(0)} ms to the next after a touch`);
  // The same picture as with every frame drawn, but for the dither of one step.
  const scene = await page.evaluate(() => {
    const { view } = (window as unknown as Scope).stellune.state, deg = 180 / Math.PI;
    return `az=${view.azimuth * deg}&el=${view.elevation * deg}&fov=${view.fov * deg}`;
  });
  const native = watch(await context.newPage());
  await native.goto(`${url}?${day.replace(/az=.*?fov=70/, scene).replace('adaptive', 'native')}`);
  await ready(native);
  await native.waitForTimeout(2000);
  const reference = await native.screenshot({ clip: middle });
  const [a, b] = await Promise.all([picture, reference].map((png) => sharp(png).removeAlpha().raw().toBuffer()));
  let worst = 0;
  for (let i = 0; i < a!.length; i++) worst = Math.max(worst, Math.abs(a![i]! - b![i]!));
  assert.ok(worst <= 2, `${worst} steps between the still picture and the live one`);
  await native.close();

  // ---------------------------------------------------------------- the GPU is taken away
  const held = await view(page);
  const reopened = page.waitForEvent('load');
  await page.evaluate(() => (window as unknown as Scope).stellune.renderer.device.destroy());
  await reopened;
  await ready(page);
  const again = await view(page);
  for (const key of ['azimuth', 'elevation', 'fov'] as const)
    assert.ok(Math.abs(again[key] - held[key]) < 1e-3 * held.fov, `${key} after the GPU was lost`);
  // Twice in a row it stops and asks.
  await page.evaluate(() => (window as unknown as Scope).stellune.renderer.device.destroy());
  await page.locator('#status button').waitFor();
  await page.screenshot({ path: out + 'mobile-lost.png' });
  await Promise.all([page.waitForEvent('load'), page.locator('#status button').click()]);
  await ready(page);
  console.log('A lost GPU brings the scene back; a second loss asks first');

  // ---------------------------------------------------------------- the page is ended in the background
  const place = page.url();
  await page.evaluate(() => {
    (window as unknown as Scope).stellune.state.view.azimuth = 1;
    Object.defineProperty(document, 'hidden', { get: () => true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const kept = await page.evaluate(() => sessionStorage.getItem('stellune-scene') ?? '');
  assert.ok(kept);
  // Leaving in the usual way forgets it, so put it back as if the system had ended the page without a word.
  await page.goto(url.replace('sky/', 'about/'));
  assert.equal(await page.evaluate(() => sessionStorage.getItem('stellune-scene')), null);
  await page.evaluate((kept: string) => sessionStorage.setItem('stellune-scene', kept), kept);
  await page.goto(place);
  await ready(page);
  assert.ok(Math.abs((await view(page)).azimuth - 1) < 1e-3, 'The scene of the ended page');
  assert.equal(await page.evaluate(() => sessionStorage.getItem('stellune-scene')), null);
  await context.close();
  console.log('A page ended in the background goes on where it was');
  assert.equal(errors.length, 0, errors.join('\n'));
} finally {
  await browser.close();
}

// ---------------------------------------------------------------- other engines
try {
  for (const [engine, name, device, words] of [
    [webkit, 'iphone', devices['iPhone 15']!, /Safari.*26/],
    [webkit, 'ipad', devices['iPad Mini']!, /Safari.*26/],
    [firefox, 'firefox', { viewport: { width: 390, height: 844 }, hasTouch: true }, /Firefox|driver/],
  ] as const) {
    const other = await engine.launch();
    const context = await other.newContext(device);
    // The message is for an engine without WebGPU; a build that has it would draw.
    await context.addInitScript(() => {
      const { gpu } = navigator;
      if (gpu) gpu.requestAdapter = async () => null;
    });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
    await page.goto(url);
    await page.waitForFunction(() => document.body.dataset.error, null, { timeout: 60_000 });
    assert.match(await page.evaluate(() => document.body.dataset.error!), words);
    await page.screenshot({ path: `${out}mobile-${name}.png` });
    await page.locator('#status a').click();
    await page.waitForURL(/objects/);
    const { width } = device.viewport!;
    for (const path of ['', 'explore/', 'objects/', 'objects/saturn/', 'objects/jupiter/', 'learn/', 'about/']) {
      await page.goto(url.replace('sky/', path));
      const wide = await page.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(wide <= width, `${name}: ${path || 'home'} is ${wide} px wide on ${width}`);
    }
    await other.close();
    console.log(`${name}: the pages fit, and the sky says what it needs`);
  }
  assert.equal(errors.length, 0, errors.join('\n'));
  console.log('ok');
} finally {
  await server.close();
}
process.exit(0);
