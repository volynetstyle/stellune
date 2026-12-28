// The component beside the page it was made from: `node --experimental-strip-types lab/control-center/check.mts`.
// Same picture at rest, room at any width, a hand that works, nothing running at rest, and what a frame costs.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { chromium, type Page } from 'playwright-core';
import sharp from 'sharp';
import { createServer } from 'vite';

const here = import.meta.dirname,
  out = here + '/out';
mkdirSync(out, { recursive: true });
const server = await createServer({ root: here, configFile: here + '/vite.config.ts', logLevel: 'error' });
await server.listen();
const url = 'http://127.0.0.1:5190/';
const browser = await chromium.launch({ channel: 'chrome' });
// The original is not in git: without it there is nothing to compare with.
const original = existsSync(here + '/index.html');
if (!original) console.log('SKIPPED: index.html is not here, so the picture and the cost are not compared with it');
const failures: string[] = [],
  report: Record<string, unknown> = {};
const expect = (ok: boolean, what: string) => {
  console.log((ok ? 'ok    ' : 'FAIL  ') + what);
  if (!ok) failures.push(what);
};
// Something to see through the glass.
const ground = `body { background: conic-gradient(from 30deg at 40% 45%, #1b2a4a, #c9803f, #26262b, #4d8f7a, #1b2a4a) !important; }`;
async function open(path: string, width: number, height: number, motion: 'reduce' | 'no-preference' = 'reduce') {
  const page = await browser.newPage({ viewport: { width, height }, reducedMotion: motion });
  page.on('pageerror', (e) => failures.push(`${path}: ${e.message}`));
  await page.goto(url + path);
  await page.addStyleTag({ content: ground });
  await page.waitForSelector('.tile.media, .cc-media');
  await page.waitForTimeout(400);
  return page;
}

async function same() {
  const [old, now] = await Promise.all([
    open('index.html', 800, 700),
    open('component.html?columns=4', 800, 700),
  ]);
  const compare = async (name: string) => {
    await Promise.all([old.waitForTimeout(500), now.waitForTimeout(500)]);
    const [a, b] = await Promise.all([
      old.screenshot({ path: `${out}/${name}-original.png` }),
      now.screenshot({ path: `${out}/${name}-component.png` }),
    ]);
    const raw = (png: Buffer) => sharp(png).removeAlpha().raw().toBuffer();
    const [p, q] = await Promise.all([raw(a), raw(b)]);
    let most = 0,
      sum = 0,
      over = 0;
    for (let i = 0; i < p.length; i++) {
      const d = Math.abs(p[i]! - q[i]!);
      sum += d;
      if (d > most) most = d;
      if (d > 8) over++;
    }
    const r = { mean: sum / p.length, most, over8: over / p.length };
    report[name] = r;
    expect(r.over8 < 0.002, `${name}: the picture of the original, ${JSON.stringify(r)}`);
  };
  await compare('square');
  await Promise.all([old, now].map((p) => p.getByRole('button', { name: 'Resize La Fuerte' }).press('ArrowRight')));
  await Promise.all([old, now].map((p) => p.evaluate(() => (document.activeElement as HTMLElement).blur())));
  await compare('strip');
  await Promise.all([old, now].map((p) => p.getByRole('button', { name: 'Remove Timer' }).click()));
  await compare('removed');
}

async function room(width: number, height: number, columns: number) {
  const page = await open('component.html', width, height);
  const r = await page.evaluate(() => {
    const units = [...document.querySelectorAll('.cc-unit')].map((u) => u.getBoundingClientRect());
    return {
      columns: new Set(units.map((u) => Math.round(u.left))).size,
      left: Math.min(...units.map((u) => u.left)),
      right: Math.max(...units.map((u) => u.right)),
      scrolls: document.documentElement.scrollWidth > innerWidth,
    };
  });
  await page.screenshot({ path: `${out}/at-${width}.png` });
  const wide = await page.evaluate(() => document.querySelector<HTMLElement>('.cc-stage')!.style.width);
  expect(
    r.left >= 0 && r.right <= width && !r.scrolls && wide === columns * 113 - 12 + 'px',
    `${width} × ${height}: ${wide} for ${columns} columns, ${JSON.stringify(r)}`,
  );
  // Another width, without a new page.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(500);
  const later = await page.evaluate(() => document.querySelector<HTMLElement>('.cc-stage')!.style.width);
  expect(later === 8 * 113 - 12 + 'px', `${width} → 1280: ${later}`);
  await page.close();
}

async function hand() {
  const page = await open('component.html', 390, 844, 'no-preference');
  await page.mouse.click(5, 5); // Stops the demonstration, and the edit mode with it.
  await page.waitForTimeout(900);
  const sun = page.locator('[data-tile=sun] .cc-switch');
  await sun.click();
  expect((await sun.getAttribute('aria-pressed')) === 'true', 'a switch turns on');
  expect(!(await page.locator('[data-tile=sun] .cc-minus').isVisible()), 'no edge buttons outside of the edit mode');
  await page.mouse.click(5, 5);
  await page.waitForTimeout(400);
  await sun.click({ force: true });
  expect((await sun.getAttribute('aria-pressed')) === 'true', 'and does not while the tiles are arranged');
  const size = () => page.locator('[data-tile=media]').evaluate((u: HTMLElement) => [u.offsetWidth, u.offsetHeight]);
  const at = (await page.locator('[data-tile=media]').boundingBox())!;
  const x = at.x + at.width - 4,
    y = at.y + at.height - 4;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 90, y - 50, { steps: 8 });
  await page.waitForTimeout(100);
  await page.screenshot({ path: `${out}/held.png` });
  await page.mouse.move(x + at.width, y - at.height / 2, { steps: 8 });
  await page.waitForTimeout(700);
  // Held still: the frames stop although the hand is there.
  expect((await frames(page)) === 0, 'no frames while a tile is held still');
  await page.mouse.up();
  await page.waitForTimeout(1500);
  const [w, h] = await size();
  expect(w === 440 && h === 101, `dragged to a strip: ${w} × ${h}`);
  expect((await frames(page)) === 0, 'no frames at rest');
  await page.locator('[data-tile=media] .cc-minus').click();
  await page.waitForTimeout(900);
  expect((await page.locator('.cc-unit').count()) === 8, 'a tile is removed');
  await page.getByRole('button', { name: 'Restore' }).click();
  await page.waitForTimeout(300);
  expect((await page.locator('.cc-unit').count()) === 9, 'and restored');
}
/** Frames asked for in half a second. */
const frames = (page: Page) =>
  page.evaluate(async () => {
    const real = window.requestAnimationFrame;
    let n = 0;
    window.requestAnimationFrame = (f) => (n++, real.call(window, f));
    const moving = !!document.querySelector('.cc-moving');
    await new Promise((r) => setTimeout(r, 500));
    window.requestAnimationFrame = real;
    return n + Number(moving);
  });

/** The main thread through the same demonstration, there and back, ms per frame. */
async function cost(path: string) {
  const page = await open(path, 800, 700, 'no-preference');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const read = async () =>
    Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
  const before = await read();
  const n = await page.evaluate(async () => {
    let n = 0;
    const end = performance.now() + 5300; // Two gestures with their rests.
    while (performance.now() < end) await new Promise(requestAnimationFrame).then(() => n++);
    return n;
  });
  const after = await read();
  const ms = (k: string) => +(((after[k]! - before[k]!) * 1000) / n).toFixed(3);
  await page.close();
  return { frames: n, task: ms('TaskDuration'), script: ms('ScriptDuration'), style: ms('RecalcStyleDuration'), layout: ms('LayoutDuration') }; // prettier-ignore
}

try {
  await Promise.all([original && same(), hand(), room(320, 640, 4), room(390, 844, 4), room(844, 390, 6), room(1280, 800, 8)]);
  // Alone, and in turns: what is around changes both alike.
  const runs: Record<string, unknown[]> = { original: [], component: [] };
  for (let i = 0; i < 3; i++) {
    if (original) runs.original!.push(await cost('index.html'));
    runs.component!.push(await cost('component.html?columns=4'));
  }
  report.cost = runs;
  if (original) console.table(runs.original);
  console.table(runs.component);
} finally {
  writeFileSync(out + '/report.json', JSON.stringify(report, null, 2));
  await browser.close();
  await server.close();
}
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
