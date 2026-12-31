// What someone sees between two states of the interface, on a phone: every change leads somewhere, comes back the same
// way, and goes there without a jump. The names over the sky are chosen as their objects are, and fill a closer view.
// The card says of real skies what is so in them.
//   node --experimental-strip-types checks/panels.mts [ways|words|phone|desk]
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import type { Page } from 'playwright-core';
import { benign, drawAgain, launchChrome, openSky, root, startServer, wakeNav } from './browser.mts';
import { named } from './shard.ts';

type Box = [left: number, top: number, right: number, bottom: number];
interface Name {
  target: number;
  text: string;
  box: Box;
  star: boolean;
}
interface Scope {
  stellune: {
    state: {
      view: { azimuth: number; elevation: number; fov: number };
      place: { atmosphere: { aerosolDepth: number } };
    };
    show(query: string): Promise<void>;
    names(): Name[];
    overlays: { hits: { x: number; y: number }[]; selected?: number };
    renderer: { atmosphere: { version: number }; horizonSin(refraction: boolean): number };
    sky: { planets: { name: string; direction: [number, number, number] }[] };
  };
  seen: Moment[];
  recording: boolean;
}
/** What is on screen in one frame. */
interface Moment {
  at: number;
  azimuth: number;
  elevation: number;
  bar: { top: number; bottom: number; opacity: number; moves: boolean };
  card?: { top: number; bottom: number };
  /** Whether the card is laid out, seen or not yet. */
  there: boolean;
}
const out = root + 'checks/out/';
mkdirSync(out, { recursive: true });
const { server, url } = await startServer(5196);
const errors: string[] = [];
/** What does not hold. The way goes on: what comes after it is told in the same run. */
const claim = (holds: boolean, words: string) => {
  if (holds) return;
  console.error('✗ ' + words);
  errors.push(words);
};
const equal = (seen: unknown, wanted: unknown, words: string) =>
  claim(
    JSON.stringify(seen) === JSON.stringify(wanted),
    `${words}: ${JSON.stringify(seen)}, not ${JSON.stringify(wanted)}`,
  );
const [W, H] = [360, 640];
const NIGHT = 't=2026-08-12T21:50:00Z&lat=45&lon=0&rate=0&land=field&labels=1';

const watch = (page: Page) => {
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !benign(m.text())) errors.push(m.text());
  });
  return page;
};
const frames = (page: Page, count = 3) =>
  page.evaluate(async (count) => {
    for (let i = 0; i < count; i++) await new Promise(requestAnimationFrame);
  }, count);
const names = (page: Page) => page.evaluate(() => (window as unknown as Scope).stellune.names());
/** Until nothing moves: no animation, and the view as it was three frames before. */
const rest = (page: Page) =>
  page.evaluate(async () => {
    const { state } = (window as unknown as Scope).stellune,
      where = () => JSON.stringify(state.view);
    for (let same = 0, last = ''; same < 4;) {
      await new Promise(requestAnimationFrame);
      const now = where();
      same =
        now === last && !document.getAnimations().some((a) => a.playState === 'running' || a.pending) ? same + 1 : 0;
      last = now;
    }
  });
/** What every frame shows while something is done, until all is at rest again. */
async function record(page: Page, act: () => Promise<unknown>): Promise<Moment[]> {
  await page.evaluate(() => {
    const scope = window as unknown as Scope,
      bar = document.querySelector<HTMLElement>('.timeline')!,
      card = document.getElementById('target')!;
    scope.seen = [];
    scope.recording = true;
    const see = (at: number) => {
      if (!scope.recording) return;
      const { azimuth, elevation } = scope.stellune.state.view,
        b = bar.getBoundingClientRect(),
        c = card.getBoundingClientRect(),
        style = getComputedStyle(bar);
      scope.seen.push({
        at,
        azimuth,
        elevation,
        bar: {
          top: b.top,
          bottom: b.bottom,
          opacity: style.visibility === 'hidden' ? 0 : Number(style.opacity),
          moves: bar.getAnimations().some((a) => (a as CSSTransition).transitionProperty === 'translate'),
        },
        there: c.height > 0,
        card: c.height && Number(getComputedStyle(card).opacity) > 0.01 ? { top: c.top, bottom: c.bottom } : undefined,
      });
      requestAnimationFrame(see);
    };
    requestAnimationFrame(see);
  });
  await act();
  await rest(page);
  return page.evaluate(() => {
    const scope = window as unknown as Scope;
    scope.recording = false;
    return scope.seen;
  });
}
/** The time in which a frame may bring as much as it likes of a way, ms: on a CPU some take longer than the whole way. */
const LONG = 60;
/** A way has no jump: no frame of a usual length brings more than half of it, and none goes back. Where only long frames
 *  show it, `moves` tells that the page was on its way in them. */
function smooth(what: string, seen: Moment[], place: (m: Moment) => number, moves?: (m: Moment) => boolean) {
  const from = place(seen[0]!),
    way = place(seen.at(-1)!) - from;
  if (Math.abs(way) <= 1e-6) return claim(false, `${what}: nothing has moved`);
  const parts = seen.map((m) => (place(m) - from) / way),
    told = () => seen.map((m, i) => `${parts[i]!.toFixed(2)} at ${(m.at - seen[0]!.at).toFixed(0)}`).join(', ');
  if (moves) claim(seen.some(moves), `${what} does not move, it is moved: ${told()}`);
  for (let i = 1; i < parts.length; i++) {
    const step = parts[i]! - parts[i - 1]!;
    claim(step > -0.02, `${what} goes back in frame ${i}: ${told()}`);
    claim(step < 0.5 || seen[i]!.at - seen[i - 1]!.at > LONG, `${what} jumps in frame ${i}: ${told()}`);
  }
}
const card = (page: Page) =>
  page.evaluate(() => {
    const el = document.getElementById('target')!,
      shown = getComputedStyle(el).display !== 'none' && !el.hidden;
    return {
      shown,
      title: shown ? el.querySelector('h2')!.textContent! : '',
      open: el.querySelector('.grip button')!.getAttribute('aria-expanded') === 'true',
      height: el.offsetHeight,
    };
  });
const bar = (page: Page) =>
  page.evaluate(() => {
    const el = document.querySelector<HTMLElement>('.timeline')!,
      { top, bottom } = el.getBoundingClientRect(),
      { visibility, opacity } = getComputedStyle(el);
    return { shown: visibility !== 'hidden' && Number(opacity) > 0.99 && bottom <= innerHeight + 0.5, top };
  });
/** A name of a star that is not chosen, with nothing of the interface over it. */
async function freeName(page: Page, not: string, lowest = false) {
  const all = await names(page);
  if (lowest) all.sort((a, b) => b.box[1] - a.box[1]);
  for (const { text, box, star } of all) {
    const x = (box[0] + box[2]) / 2,
      y = (box[1] + box[3]) / 2;
    if (!star || text === not) continue;
    const free = await page.evaluate(
      ([x, y]) => document.elementFromPoint(x!, y!)?.id === 'sky' && y! > 60 && x! > 10 && x! < innerWidth - 10,
      [x, y],
    );
    if (free) return { text, x, y };
  }
  throw new Error('No name to choose among ' + all.map(({ text }) => text).join(', '));
}

type Touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', ...points: [number, number][]) => Promise<unknown>;
async function ways(page: Page, touch: Touch) {
  await openSky(page, `${url}?${NIGHT}&look=Vega&fov=40`);
  await page.waitForFunction(() => (window as unknown as Scope).stellune.names().length > 3, null, { timeout: 60_000 });
  // What the eye makes of the sky is known. From here on the frames cost no time of the CPU's GPU.
  await page.evaluate(() => skipFrames(true));
  const tap = async (x: number, y: number) => {
    await touch('touchStart', [x, y]);
    await touch('touchEnd');
  };
  /** One finger along a line, in steps of its own time. */
  const drag = async (x: number, from: number, to: number, steps = 10) => {
    await touch('touchStart', [x, from]);
    for (let i = 1; i <= steps; i++) {
      await touch('touchMove', [x, from + ((to - from) * i) / steps]);
      await page.waitForTimeout(12);
    }
    // It rests, and so throws nothing.
    await page.waitForTimeout(120);
    await touch('touchEnd');
    await rest(page);
  };

  // ---------------------------------------------------------------- a name is chosen
  equal([(await card(page)).shown, (await bar(page)).shown], [false, true], 'At first there is only the time');
  await page.screenshot({ path: out + 'panels-0-sky.png' });
  const first = await freeName(page, 'Vega'),
    coming = await record(page, () => tap(first.x, first.y));
  equal((await card(page)).title, first.text, 'A tap on a name chooses its object');
  const { azimuth, elevation } = coming[0]!;
  smooth('The view to the object', coming, (m) => Math.hypot(m.azimuth - azimuth, m.elevation - elevation));
  const centre = await page.evaluate(() => (window as unknown as Scope).stellune.overlays.hits.at(-1)!);
  claim(Math.hypot(centre.x - W / 2, centre.y - H / 2) < 1.5, `The object is in the middle: ${centre.x}, ${centre.y}`);
  smooth(
    'The time that the card pushes out',
    coming,
    (m) => m.bar.top,
    (m) => m.bar.moves,
  );
  equal((await bar(page)).shown, false, 'The time is hidden under the card');
  const begins = coming.findIndex((m) => m.there),
    moves = coming.findIndex((m) => m.bar.moves);
  claim(Math.abs(moves - begins) <= 1, `One movement, and not one after another: frames ${begins} and ${moves}`);
  for (const m of coming)
    if (m.card && m.bar.opacity > 0.05) claim(m.card.bottom <= m.bar.top + 1, 'The card covers the time');
  await page.screenshot({ path: out + 'panels-1-card.png' });
  console.log(
    `A tap on the name of ${first.text} turns to it in ${coming.length} frames, and the card pushes the time out`,
  );

  // ---------------------------------------------------------------- another one
  const second = await freeName(page, first.text),
    changing = await record(page, () => tap(second.x, second.y));
  equal((await card(page)).title, second.text, 'Another name chooses another object');
  claim(
    changing.every((m) => m.card),
    'The card stays while its object changes',
  );
  const bottoms = changing.flatMap((m) => (m.card ? [m.card.bottom] : []));
  claim(Math.max(...bottoms) - Math.min(...bottoms) < 1, `The card holds its place: ${bottoms}`);
  claim(
    changing.every((m) => m.bar.opacity === 0),
    'The time stays hidden',
  );
  console.log(`From ${first.text} to ${second.text} the card stays where it is`);

  // ---------------------------------------------------------------- two fingers, one finger
  const fov = () => page.evaluate(() => (window as unknown as Scope).stellune.state.view.fov);
  const wide = await fov();
  await touch('touchStart', [W / 2 - 40, 200], [W / 2 + 40, 200]);
  for (let i = 1; i <= 8; i++) await touch('touchMove', [W / 2 - 40 - 5 * i, 200], [W / 2 + 40 + 5 * i, 200]);
  await touch('touchEnd');
  await rest(page);
  claim((await fov()) < 0.6 * wide, 'Two fingers zoom');
  equal((await card(page)).title, second.text, 'and the object stays chosen, as under a wheel');
  const held = await page.evaluate(() => (window as unknown as Scope).stellune.overlays.hits.at(-1)!);
  claim(Math.hypot(held.x - W / 2, held.y - H / 2) < 1.5, 'and in the middle');
  const going = await record(page, () => drag(W / 2, 200, 260));
  equal((await card(page)).shown, false, 'One finger lets it go');
  smooth(
    'The time that comes back',
    going,
    (m) => m.bar.top,
    (m) => m.bar.moves,
  );
  claim((await bar(page)).shown, 'The time is back by itself');
  console.log('Two fingers keep the object, one lets it go and brings the time back');

  // ---------------------------------------------------------------- the sheet
  await page.evaluate((fov) => void ((window as unknown as Scope).stellune.state.view.fov = fov), wide);
  await frames(page, 30);
  const third = await freeName(page, second.text);
  await tap(third.x, third.y);
  await rest(page);
  const box = (await page.locator('#target').boundingBox())!;
  await drag(W / 2, box.y + box.height / 2, box.y + box.height / 2 - 160);
  const unfolded = await card(page);
  claim(unfolded.open && unfolded.height > box.height + 40, 'A finger opens the card');
  await page.screenshot({ path: out + 'panels-2-open.png' });
  const grip = page.locator('#target .grip button');
  await grip.tap();
  await rest(page);
  equal((await card(page)).open, false, 'A tap on its handle folds it');
  await page.evaluate(async () => {
    const grip = document.querySelector<HTMLElement>('#target .grip button')!;
    grip.click();
    await new Promise((done) => setTimeout(done, 90));
    grip.click();
  });
  await rest(page);
  equal((await card(page)).open, false, 'A second tap on its way sends it back');
  const folded = (await page.locator('#target').boundingBox())!;
  claim(Math.abs(folded.height - box.height) < 1 && Math.abs(folded.y - box.y) < 1, 'to where it was');

  // ---------------------------------------------------------------- the handle of the time
  const handle = (await page.locator('#divider').boundingBox())!;
  const x = handle.x + handle.width / 2,
    y = handle.y + handle.height / 2;
  await tap(x, y);
  await rest(page);
  claim((await bar(page)).shown && (await card(page)).shown, 'A tap on the handle shows the time beside the card');
  await page.screenshot({ path: out + 'panels-3-both.png' });
  const upper = (await page.locator('#divider').boundingBox())!;
  await drag(x, upper.y + upper.height / 2, upper.y + upper.height / 2 + 60);
  claim(!(await bar(page)).shown && (await card(page)).shown, 'A finger draws it down again');

  // ---------------------------------------------------------------- panels over the card, a key at a time
  await page.keyboard.press('h');
  await rest(page);
  claim(await page.locator('#settings').isVisible(), 'The settings open');
  equal([(await card(page)).shown, (await bar(page)).shown], [false, true], 'The settings take its place');
  await page.keyboard.press('Escape');
  await rest(page);
  equal((await card(page)).title, third.text, 'and give it back');
  equal((await bar(page)).shown, false, 'with the time as it was');
  await page.keyboard.press('Escape');
  await rest(page);
  equal([(await card(page)).shown, (await bar(page)).shown], [false, true], 'The next key lets the object go');

  // ---------------------------------------------------------------- thrown away, and the next card
  // Where the card comes up under the finger, the same tap does not press it.
  const fourth = await freeName(page, '', true);
  await tap(fourth.x, fourth.y);
  await rest(page);
  claim(fourth.y > (await page.locator('#target').boundingBox())!.y, `A name low enough: ${fourth.text}`);
  equal([(await card(page)).title, (await card(page)).open], [fourth.text, false], 'A tap low on the screen');
  const low = (await page.locator('#target').boundingBox())!;
  await drag(W / 2, low.y + low.height / 2, low.y + low.height / 2 + 110);
  equal([(await card(page)).shown, (await bar(page)).shown], [false, true], 'A card thrown down is gone');
  const fifth = await freeName(page, '');
  await tap(fifth.x, fifth.y);
  await rest(page);
  const next = await card(page);
  equal([next.title, next.open], [fifth.text, false], 'and the next one comes as any other');
  equal(await page.locator('#target').evaluate((el) => getComputedStyle(el).opacity), '1', 'not faded');

  // ---------------------------------------------------------------- a turned phone, a wide window, and back
  for (const [width, height, shown] of [
    [640, 360, false],
    [1000, 700, true],
    [W, H, false],
  ] as const) {
    await page.setViewportSize({ width, height });
    await frames(page, 5);
    await rest(page);
    const now = await card(page),
      place = (await page.locator('#target').boundingBox())!;
    equal(now.title, fifth.text, `The card at ${width} × ${height}`);
    claim(place.y >= 0 && place.y + place.height <= height, `inside ${width} × ${height}: ${JSON.stringify(place)}`);
    equal((await bar(page)).shown, shown, `The time at ${width} × ${height}`);
    await page.screenshot({ path: `${out}panels-4-${width}.png` });
  }
  await page.locator('#target > button').tap();
  await rest(page);

  // ---------------------------------------------------------------- the settings from the clock, under a quiet header
  await page.locator('#panel[data-quiet]').waitFor({ state: 'attached' });
  const search = (await page.locator('#search').boundingBox())!;
  await tap(search.x + search.width / 2, search.y + search.height / 2);
  await rest(page);
  equal(await page.evaluate(() => document.querySelector('dialog')!.open), false, 'A header not seen is not pressed');
  if ((await card(page)).shown) await page.keyboard.press('Escape');
  await page.locator('#panel[data-quiet]').waitFor({ state: 'attached' });
  await rest(page);
  await page.locator('#clock').tap();
  await rest(page);
  claim(await page.locator('#settings').isVisible(), 'The settings open');
  equal(await page.locator('.skybar').evaluate((el) => getComputedStyle(el).opacity), '1', 'What closes them is there');
  // Nothing but ground: it chooses nothing.
  await page.evaluate(() => void ((window as unknown as Scope).stellune.state.view.elevation = -1.2));
  await frames(page, 5);
  const beside = await page.evaluate(() => {
    for (let y = innerHeight - 1; y > 60; y -= 4) if (document.elementFromPoint(20, y)?.id === 'sky') return y;
    return undefined;
  });
  claim(!!beside, 'There is sky beside the settings');
  await tap(20, beside!);
  await rest(page);
  claim(await page.locator('#settings').isHidden(), 'A tap beside the settings closes them');
  console.log('The sheet, the handle, the settings, the keys and a turned phone: each way leads back');

  // ---------------------------------------------------------------- without motion
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate((query) => (window as unknown as Scope).stellune.show(query), `${NIGHT}&look=Vega&fov=40`);
  await frames(page, 30);
  const calm = await freeName(page, 'Vega');
  await tap(calm.x, calm.y);
  await frames(page, 4);
  const there = await page.evaluate(() => (window as unknown as Scope).stellune.overlays.hits.at(-1)!);
  claim(Math.hypot(there.x - W / 2, there.y - H / 2) < 1.5, 'Without motion the view is there at once');
  equal(
    [(await card(page)).title, (await bar(page)).shown],
    [calm.text, false],
    'Without motion a name chooses as well',
  );
}

/** The names of stars on the way in: more of them, apart from each other, and the same ones when the view turns. */
async function fill(page: Page, size: string) {
  await openSky(page, `${url}?${NIGHT}&look=Vega&fov=70`);
  const { width, height } = page.viewportSize()!;
  /** The names once two looks half a second apart are the same. */
  const settled = async () => {
    await page.waitForTimeout(1500);
    for (let last = ''; ;) {
      await page.waitForTimeout(500);
      const now = (await names(page)).filter(({ star }) => star),
        said = now
          .map(({ text }) => text)
          .sort()
          .join();
      if (said === last) return now;
      last = said;
    }
  };
  // The first closer view learns the stars, a part of them a frame.
  await page.evaluate((query) => (window as unknown as Scope).stellune.show(query), `${NIGHT}&look=Vega&fov=40`);
  await frames(page, 14);
  const counts: string[] = [];
  let before: Name[] = [],
    was = 70;
  for (const fov of [70, 45, 30, 15, 8]) {
    await page.evaluate((query) => (window as unknown as Scope).stellune.show(query), `${NIGHT}&look=Vega&fov=${fov}`);
    const now = await settled();
    counts.push(`${fov}°: ${now.length}`);
    now.forEach((a, i) => {
      for (const b of now.slice(i + 1))
        assert.ok(
          a.box[0] >= b.box[2] || a.box[2] <= b.box[0] || a.box[1] >= b.box[3] || a.box[3] <= b.box[1],
          `${a.text} over ${b.text} at ${fov}°`,
        );
      assert.ok(
        a.box[0] >= 0 && a.box[1] >= 0 && a.box[2] <= width && a.box[3] <= height,
        `${a.text} is cut at ${fov}°`,
      );
    });
    // What had a name and is still in the image has it closer in as well. The image is the middle of the last one.
    const part = fov / was / 2 - 0.08,
      middle = before.filter(
        ({ box }) =>
          Math.abs((box[0] + box[2]) / 2 / width - 0.5) < part && Math.abs((box[1] + box[3]) / 2 / height - 0.5) < part,
      ),
      gone = middle.filter(({ text }) => !now.some((name) => name.text === text));
    assert.ok(
      gone.length <= middle.length / 4,
      `Lost on the way in to ${fov}°: ${gone.map(({ text }) => text).join()}`,
    );
    was = fov;
    if (fov === 45) assert.ok(now.length > 2, `They come in from 65°: ${counts.join(', ')}`);
    if (fov === 30) {
      assert.ok(now.length >= 5 && now.length <= 60, `They fill the view: ${counts.join(', ')}`);
      // In each half of it.
      for (const side of [0, 1])
        assert.ok(
          now.some(({ box }) => Math.floor((box[1] + box[3]) / height) === side),
          `A half of the view has no name: ${now.map(({ text }) => text).join(', ')}`,
        );
    }
    before = now;
    await page.screenshot({ path: `${out}panels-names-${size}-${fov}.png` });
  }
  await page.evaluate((query) => (window as unknown as Scope).stellune.show(query), `${NIGHT}&look=Vega&fov=30`);
  const still = await settled();
  await page.evaluate(() => void ((window as unknown as Scope).stellune.state.view.elevation -= 0.05));
  const turned = new Set((await settled()).map(({ text }) => text)),
    // Those that were well inside the image are in it still.
    inside = still.filter(
      ({ box }) => box[1] > 0.15 * height && box[3] < 0.85 * height && box[0] > 40 && box[2] < width - 40,
    ),
    kept = inside.filter(({ text }) => turned.has(text));
  assert.ok(kept.length >= 0.75 * inside.length, `A turn keeps the names: ${kept.length} of ${inside.length}`);
  console.log(`${size}: names of stars ${counts.join(', ')}; a turn keeps ${kept.length} of ${inside.length}`);
}

/** What stands over the name: where to look exactly, the same as people say it, or a remark without a direction. */
type Over = 'exact' | 'spoken' | 'remark';
/** A search that is closed while the star it chose is still on its way chooses nothing. One that stays open does. */
async function letGo(page: Page) {
  let arrive = () => {};
  const held = new Promise<void>((resolve) => (arrive = resolve));
  const asked: string[] = [];
  await page.route('**/sources/**', async (route) => {
    asked.push(route.request().url());
    await held;
    await route.continue();
  });
  const isOpen = () => page.locator('dialog').evaluate((el) => (el as HTMLDialogElement).open);
  const pick = async () => {
    await wakeNav(page);
    await page.click('#search');
    // Far from what the sky has shown so far.
    await page.fill('dialog input', 'Proxima Centauri');
    const row = page.locator('dialog .results > div > button:not([hidden])').first();
    await row.waitFor();
    await row.click();
  };
  const { title } = await card(page);
  await pick();
  await page.waitForTimeout(300);
  claim(asked.length > 0 && (await isOpen()), 'The search waits for the star');
  equal((await card(page)).title, title, 'While the star is on its way');
  await page.locator('dialog button').first().click();
  claim(!(await isOpen()), 'The search is closed');
  arrive();
  await page.waitForTimeout(1000);
  equal((await card(page)).title, title, 'After a search that was closed');
  await page.unroute('**/sources/**');
  await pick();
  await page.waitForFunction(() => /Proxima/.test(document.querySelector('#target h2')!.textContent!));
  claim(!(await isOpen()), 'The search closes for a star');
}

/** How the card says where an object is: exactly, as people say it, or not, with a remark in its place. */
const EXACT = /^(((North|South)(east|west)?|East|West), |Directly overhead)/;
const wayOf = (above: string): Over =>
  EXACT.test(above)
    ? 'exact'
    : / (in the (north|south|east|west)|high overhead|beside the)/.test(above)
      ? 'spoken'
      : 'remark';
/** Real skies, with what the card says in plain words of the object in the middle: under the name or in the explanation. */
const SKIES: readonly [what: string, query: string, over: Over, plain: string][] = [
  ['Full Moon', 't=2026-10-26T00:00:00Z&lat=45&lon=0&look=Moon', 'remark', 'Bright, hard to miss'],
  ['Moon by day', 't=2026-09-04T08:00:00Z&lat=45&lon=0&look=Moon', 'remark', 'Pale, but visible by day'],
  ['Thin Moon', 't=2026-04-18T19:15:00Z&lat=45&lon=0&look=Moon', 'remark', 'A thin crescent, easy to overlook'],
  ['Eclipsed Moon', 't=2026-08-28T04:13:00Z&lat=40&lon=-60&look=Moon', 'exact', 'In the shadow of the Earth'],
  ['Jupiter', 't=2026-01-10T23:00:00Z&lat=45&lon=0&look=Jupiter', 'spoken', 'Bright, hard to miss'],
  // By the clock of France. The Sun is 18° down at 19:38 UTC, and Jupiter over 10° until 02:26.
  ['Jupiter by day', 't=2026-03-10T15:00:00Z&lat=45&lon=0&look=Jupiter', 'exact', 'Look again from 20:38 to 03:26,'],
  ['Venus', 't=2026-05-20T20:00:00Z&lat=45&lon=0&look=Venus', 'spoken', 'Bright, hard to miss'],
  // With Venus beside it, "the bright one" would be the other.
  ['Jupiter near Venus', 't=2026-05-25T20:15:00Z&lat=45&lon=0&look=Jupiter', 'exact', 'Bright, hard to miss'],
  ['Venus behind the Sun', 't=2026-01-06T12:00:00Z&lat=45&lon=0&look=Venus', 'exact', 'Too close to the Sun'],
  ['Mars', 't=2027-02-10T00:00:00Z&lat=45&lon=0&look=Mars', 'spoken', 'Bright, hard to miss'],
  ['Sirius', 't=2026-01-10T23:00:00Z&lat=45&lon=0&look=Sirius', 'exact', 'Bright, hard to miss'],
  // As much light as a star that a city shows, and spread over six Moons.
  ['Andromeda', 't=2026-11-10T20:00:00Z&lat=45&lon=0&look=M31', 'exact', 'Needs dark skies'],
  ['Sun', 't=2026-07-01T12:00:00Z&lat=45&lon=0&look=Sun', 'remark', 'Never look at it without a solar filter'],
  ['Eclipsed Sun', 't=2026-08-12T17:45:00Z&lat=45&lon=0&look=Sun', 'remark', 'Never look at it without a solar filter'],
];
async function words(page: Page) {
  await openSky(page, `${url}?${NIGHT}&look=Vega&fov=40`);
  /** The explanation is worked out when it is opened, and closed again as it was. */
  const said = () =>
    page.evaluate(async () => {
      const of = (selector: string) => document.querySelector(selector)!.textContent!,
        open = document.querySelector<HTMLElement>('#target .verdict button')!;
      open.click();
      await new Promise(requestAnimationFrame);
      const said = { above: of('#target small'), below: of('#target .verdict span'), why: of('#why') };
      open.click();
      await new Promise(requestAnimationFrame);
      return said;
    });
  /** Chooses what is in the middle, or by its name what has no mark there, and waits for the light of its sky. */
  const choose = async (name = '') => {
    if (name) {
      await wakeNav(page);
      await page.click('#search');
      await page.fill('dialog input', name);
      await page.locator('dialog .results > div > button:not([hidden])').first().waitFor();
      await page.press('dialog input', 'Enter');
      await page.waitForFunction(() => !document.querySelector('dialog')!.open);
    } else await page.touchscreen.tap(W / 2, H / 2);
    await page.waitForFunction(
      () =>
        !document.getElementById('target')!.hidden &&
        document.querySelector('#target .verdict span')!.textContent!.trim(),
      null,
      { timeout: 60_000 },
    );
    await rest(page);
    return said();
  };
  for (const [what, query, over, plain] of SKIES) {
    await page.keyboard.press('Escape');
    await page.evaluate(
      (query) => (window as unknown as Scope).stellune.show(query),
      `${query}&fov=30&rate=0&land=field`,
    );
    await frames(page, 6);
    const now = await choose(what === 'Andromeda' ? 'M31' : '');
    // The object that is meant, and no star beside it.
    const { title } = await card(page);
    claim(what.includes(title.split(' ')[0]!), `${what} is what is chosen, and not ${title}`);
    console.log(`${what}: ${now.above} / ${now.below} / ${now.why}`);
    equal(wayOf(now.above), over, `${what}, over the name: ${now.above}`);
    claim((now.below + now.why).includes(plain), `${what} is told in plain words as well: ${now.below} / ${now.why}`);
    if (over !== 'exact' && !what.includes('Sun'))
      claim(new RegExp(EXACT.source.slice(1)).test(now.why), `${what}: where it is: ${now.why}`);
    await page.screenshot({ path: `${out}panels-words-${what.toLowerCase().replaceAll(' ', '-')}.png` });
    if (what !== 'Full Moon') continue;
    // It stays as it is while the card is there, and is another one the next time.
    await frames(page, 6);
    equal(await said(), now, 'A remark stays');
    await page.keyboard.press('Escape');
    await rest(page);
    const next = await choose();
    claim(next.above !== now.above && next.below !== now.below, `The next time in other words: ${next.above}`);
  }
  // Venus by day: the eye sees it, and a view of 70° is too wide to show it. Once it is wide enough the card is as ever.
  await page.keyboard.press('Escape');
  const day = 't=2026-12-17T09:00:00Z&lat=0&lon=30&rate=0&land=field&look=Venus';
  await page.evaluate((query) => (window as unknown as Scope).stellune.show(query), `${day}&fov=70`);
  await frames(page, 6);
  const wide = await choose('Venus');
  claim(wide.below === 'Possible by day, if you know where · zoom in', `Venus by day at 70°: ${wide.below}`);
  claim(wide.why.includes('zoom in to see it here'), `and why: ${wide.why}`);
  await page.evaluate(() => {
    (window as unknown as { stellune: { state: { view: { fov: number } } } }).stellune.state.view.fov =
      5 * (Math.PI / 180);
  });
  await frames(page, 6);
  const near = await said();
  claim(!(near.below + near.why).includes('zoom in'), `Venus by day at 5°: ${near.below} / ${near.why}`);
  // Jupiter has 2.2 times the light of Sirius. In clear air that is not enough to be told by it. Haze takes more from Sirius,
  // which is lower, and the card says so also while the time stands still.
  await page.keyboard.press('Escape');
  await page.evaluate(
    (query) => (window as unknown as Scope).stellune.show(query),
    't=2026-03-10T20:00:00Z&lat=45&lon=0&aod=0.02&look=Jupiter&fov=30&rate=0&land=field',
  );
  await frames(page, 6);
  const clear = await choose();
  equal([(await card(page)).title, wayOf(clear.above)], ['Jupiter', 'exact'], `Beside Sirius: ${clear.above}`);
  await page.evaluate(async () => {
    const { renderer, state } = (window as unknown as Scope).stellune,
      { version } = renderer.atmosphere;
    state.place.atmosphere = { ...state.place.atmosphere, aerosolDepth: 0.6 };
    while (renderer.atmosphere.version === version) await new Promise(requestAnimationFrame);
  });
  await frames(page, 6);
  const hazy = await said();
  console.log(`Jupiter beside Sirius: ${clear.above}, and in haze ${hazy.above}`);
  equal(wayOf(hazy.above), 'spoken', `In haze, over the name: ${hazy.above}`);

  // From a mountain and without refraction the horizon is lower than the bent light has it. What is seen between the two
  // is chosen as anything else is.
  await page.keyboard.press('Escape');
  await frames(page);
  const between = await page.evaluate(async () => {
    const { stellune } = window as unknown as Scope,
      degrees = 180 / Math.PI;
    let t = Date.UTC(2026, 2, 10, 2);
    for (let i = 0; ; i++) {
      await stellune.show(
        `t=${new Date(t).toISOString()}&lat=0&lon=0&h=5000&aod=0.02&refraction=0&terrain=0&labels=0&look=Jupiter&fov=30&rate=0`,
      );
      const [low, high] = [false, true].map((bent) => Math.asin(stellune.renderer.horizonSin(bent)) * degrees),
        up = stellune.sky.planets.find(({ name }) => name === 'jupiter')!.direction[2],
        elevation = Math.asin(up) * degrees;
      if (i === 2) return { low: low!, high: high!, elevation };
      // It sets by 14° an hour.
      t = Math.round(t + ((elevation - (low! + high!) / 2) / 14) * 3_600_000);
    }
  });
  const { low, high, elevation } = between;
  claim(low < elevation && elevation < high, `Jupiter stands between the horizons: ${JSON.stringify(between)}`);
  // Just beside it: a tap on the very middle is on its disc, which another rule chooses, and further off a faint star is nearer.
  await page.touchscreen.tap(W / 2 + 2, H / 2);
  await rest(page);
  equal((await card(page)).title, 'Jupiter', `What is chosen at ${elevation.toFixed(2)}°, over ${low.toFixed(2)}°`);

  // Without names only the chosen object has a mark. Let go, it leaves none in the middle of the next view.
  await page.keyboard.press('Escape');
  const lookUp = (elevation: number) =>
    page.evaluate((elevation) => {
      (window as unknown as Scope).stellune.state.view.elevation = elevation;
    }, elevation);
  await lookUp(-1);
  await frames(page);
  await page.touchscreen.tap(W / 2, H / 2);
  await rest(page);
  equal((await card(page)).shown, false, 'A tap on the ground chooses what was there before');
  await lookUp((elevation * Math.PI) / 180);
  await frames(page);
  await page.touchscreen.tap(W / 2, H / 2);
  await rest(page);
  equal((await card(page)).title, 'Jupiter', 'Back at the object');

  // The longest of each kind (LONGEST in src/app/objects/voice.ts) stay in one line, so that no card is taller for them.
  const lines = await page.evaluate(() =>
    (
      [
        ['#target small', 'Yes, the Moon comes out during the day'],
        ['#target small', 'Half a Moon. The rest is still there.'],
        ['#target small', 'Ridiculously bright, in the southwest'],
        ['#target small', 'Northwest, just above the horizon'],
        ['#target .verdict span', 'Called the morning star. Still a planet.'],
        ['#target .verdict span', 'Famous for its place, not its brightness'],
        ['#target .verdict span', 'Visible to the naked eye · still rising'],
      ] as const
    ).map(([selector, text]) => {
      const range = document.createRange(),
        el = document.querySelector(selector)!;
      el.textContent = text;
      range.selectNodeContents(el);
      return [text, new Set([...range.getClientRects()].map(({ top }) => Math.round(top))).size] as const;
    }),
  );
  for (const [text, count] of lines) equal(count, 1, `Lines of "${text}" on a phone`);
}

for (const name of named) assert.ok(['ways', 'words', 'phone', 'desk'].includes(name), `Unknown part "${name}"`);
const asked = (name: string) => !named.length || named.includes(name);
const browser = await launchChrome();
try {
  const phone = { viewport: { width: W, height: H }, isMobile: true, hasTouch: true };
  if (asked('ways')) {
    const context = await browser.newContext(phone),
      page = watch(await context.newPage()),
      cdp = await context.newCDPSession(page);
    await page.addInitScript(() => addEventListener('error', (e) => console.error('window: ' + e.message)));
    try {
      await ways(page, (type, ...points) =>
        cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) }),
      );
    } catch (error) {
      await page.screenshot({ path: out + 'panels-failed.png' });
      throw error;
    }
    await context.close();
  }
  if (asked('words')) {
    const context = await browser.newContext(phone),
      page = watch(await context.newPage());
    try {
      await words(page);
    } catch (error) {
      await page.screenshot({ path: out + 'panels-words-failed.png' });
      throw error;
    }
    await context.close();
  }
  for (const [size, options] of [
    ['phone', phone],
    ['desk', { viewport: { width: 1000, height: 640 } }],
  ] as const) {
    if (!asked(size)) continue;
    const context = await browser.newContext(options),
      page = watch(await context.newPage());
    await fill(page, size);
    if (size === 'desk') {
      // A mouse is told that a name can be chosen, and a click on it does.
      const { text, x, y } = await freeName(page, '');
      await page.mouse.move(x, y);
      assert.equal(await page.locator('#sky').evaluate((el) => getComputedStyle(el).cursor), 'pointer');
      await page.mouse.click(x, y);
      await rest(page);
      assert.equal((await card(page)).title, text);
      await drawAgain(page);
      await page.screenshot({ path: out + 'panels-desk-card.png' });
      await letGo(page);
    }
    await context.close();
  }
  assert.deepEqual(errors, []);
  console.log('ok');
} finally {
  await browser.close();
  await server.close();
}
process.exit(0);
