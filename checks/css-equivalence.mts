// A side-branch check: does the new stylesheet give every element the styles the old one gave it?
// The DOM of each page is taken from the new build, and shown once with each build's CSS.
//   node --experimental-strip-types checks/css-equivalence.mts <old dist> <new dist>
import { createServer } from 'node:http';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { gzipSync, brotliCompressSync } from 'node:zlib';
import type { Page } from 'playwright-core';
import { launchChrome, openSky } from './browser.mts';

const [before, after] = process.argv.slice(2) as [string, string];
const sheet = (dist: string) =>
  readdirSync(join(dist, 'assets'))
    .filter((f) => f.endsWith('.css'))
    .sort()
    .map((f) => readFileSync(join(dist, 'assets', f), 'utf8'))
    .join('\n');
const css = { old: sheet(before), new: sheet(after) };
for (const [name, text] of Object.entries(css))
  console.log(name, 'css bytes', text.length, 'gzip', gzipSync(text).length, 'brotli', brotliCompressSync(text).length);

const types: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};
const server = createServer((req, res) => {
  let path = join(after, decodeURIComponent(new URL(req.url!, 'http://x').pathname));
  if (existsSync(path) && statSync(path).isDirectory()) path = join(path, 'index.html');
  if (!existsSync(path)) return void res.writeHead(404).end();
  res.writeHead(200, { 'Content-Type': types[extname(path)] ?? 'application/octet-stream' }).end(readFileSync(path));
});
await new Promise<void>((done) => server.listen(5199, '127.0.0.1', done));
const origin = 'http://127.0.0.1:5199';
const browser = await launchChrome();

// The DOM of each page, after its scripts have built it.
const pages = ['', 'objects/', 'objects/saturn/', 'learn/', 'about/', 'sky/?look=moon&rate=0&terrain=0&fov=1.2', 'explore/'];
const snapshots: [string, string][] = [];
for (const route of pages) {
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const url = `${origin}/${route}`;
  if (/^(sky|explore)/.test(route)) {
    await openSky(page, url, { draw: false });
    await page.waitForTimeout(3000);
  } else await page.goto(url);
  const html = await page.evaluate(() => {
    for (const e of document.querySelectorAll('script, link[rel=stylesheet], style')) e.remove();
    return '<!doctype html>' + document.documentElement.outerHTML;
  });
  snapshots.push([route || 'home', html]);
  console.log('snapshot', route || 'home', html.length, html.includes('id="target"') ? 'with card' : '');
  await context.close();
}

/** Changes of state, each applied to the page as it was taken. */
const states: Record<string, string> = {
  plain: '',
  red: `document.documentElement.classList.add('red')`,
  everything: `for (const e of document.querySelectorAll('[hidden]')) e.hidden = false`,
  settings: `const s = document.querySelector('#settings'); if (s) s.hidden = false`,
  target: `const t = document.querySelector('#target'); if (t) t.hidden = false`,
  scenes: `document.querySelector('.scenes')?.setAttribute('open', '')`,
  settingsAndTarget: `for (const e of document.querySelectorAll('#settings, #target')) e.hidden = false;
    document.querySelector('.scenes')?.setAttribute('open', '')`,
  quiet: `document.querySelector('#panel')?.setAttribute('data-quiet', '')`,
  error: `document.body.dataset.error = 'x'`,
  notReady: `delete document.body.dataset.ready`,
  expanded: `for (const e of document.querySelectorAll('[aria-expanded]')) e.setAttribute('aria-expanded', 'true');
    for (const e of document.querySelectorAll('[aria-pressed]')) e.setAttribute('aria-pressed', 'true')`,
  clock: `document.querySelector('#clock')?.classList.add('dated');
    const p = document.querySelector('#play'); p?.classList.toggle('playing'); p?.setAttribute('data-speed', '60×');
    document.querySelector('#live')?.setAttribute('data-live', '')`,
  update: `document.body.insertAdjacentHTML('beforeend', '<div id="update">New<button>Reload</button><button>Later</button></div>')`,
  dialog: `const d = document.querySelector('dialog'); d?.setAttribute('open', '')`,
  ...Object.fromEntries(
    ['moon', 'sun', 'mars', 'jupiter', 'saturn', 'neptune', 'm31', 'm42'].map((id) => [
      id,
      `document.querySelector('.orbit')?.setAttribute('data-object', '${id}')`,
    ]),
  ),
};

const viewports = [
  [1440, 900],
  [1050, 800],
  [800, 900],
  [660, 900],
  [500, 850],
  [350, 700],
  [900, 480],
  [1000, 530],
] as const;

/** Shows the page with the old sheet, then with the new one in its place, and tells what of the elements is different. */
async function compareIn(page: Page, html: string, state: string, forced: boolean, next = css.new) {
  await page.unroute('**/snapshot');
  await page.route('**/snapshot', (r) =>
    r.fulfill({ contentType: 'text/html', body: html.replace('</head>', () => `<style id="sheet">${css.old}</style></head>`) }),
  );
  await page.goto(origin + '/snapshot');
  await page.evaluate(state || '0');
  if (forced) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const { root } = await cdp.send('DOM.getDocument', { depth: -1 });
    const { nodeIds } = await cdp.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: 'body *' });
    await Promise.all(
      nodeIds.map((nodeId) =>
        cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['hover', 'focus-visible', 'active'] }),
      ),
    );
  }
  return page.evaluate(async (next) => {
    const read = async () => {
      document.body.getBoundingClientRect();
      await document.fonts.ready;
      await new Promise(requestAnimationFrame);
      for (let i = 0; i < 3; i++) {
        for (const a of document.getAnimations()) a.finish();
        await new Promise(requestAnimationFrame);
      }
      const out: [string, string][] = [];
      for (const [n, e] of [...document.querySelectorAll('*')].entries()) {
        if (e.closest('head')) continue;
        for (const pseudo of [null, '::before', '::after', '::backdrop', '::details-content']) {
          if (pseudo === '::backdrop' && e.localName !== 'dialog') continue;
          if (pseudo === '::details-content' && e.localName !== 'details') continue;
          const s = getComputedStyle(e, pseudo);
          let all = '';
          // The two names that the new sheet adds. What is set with them is compared as any other property.
          for (let i = 0; i < s.length; i++) if (s[i] !== '--hairline' && s[i] !== '--ease') all += s[i] + ':' + s.getPropertyValue(s[i]!) + ';';
          out.push([`${n} ${e.localName}#${e.id}.${e.getAttribute('class') ?? ''}${pseudo ?? ''}`, all]);
        }
      }
      return out;
    };
    const a = await read();
    document.getElementById('sheet')!.textContent = next;
    const b = await read();
    const changes: string[] = [];
    if (a.length !== b.length) changes.push(`element count ${a.length} ${b.length}`);
    a.forEach(([name, value], i) => {
      const other = b[i]?.[1] ?? '';
      if (other === value) return;
      const then = value.split(';'), now = other.split(';');
      // A name comes once, so the order in which the browser lists them is all that can be left.
      if (then.length === now.length && then.every((x) => now.includes(x))) return;
      changes.push(`${name} - ${then.filter((x) => !now.includes(x)).join(' ')} + ${now.filter((x) => !then.includes(x)).join(' ')}`);
    });
    return { count: a.length, changes };
  }, next);
}

const media = {
  motion: { reducedMotion: 'no-preference' as const },
  reduced: { reducedMotion: 'reduce' as const },
  touch: { hasTouch: true, isMobile: true },
};
const only = process.argv[4] as keyof typeof media;
const jobs: { label: string; size: readonly [number, number]; html: string; state: string; forced: boolean }[] = [];
const OBJECTS = ['moon', 'sun', 'mars', 'jupiter', 'saturn', 'neptune', 'm31', 'm42'];
const OF_THE_SKY = ['settings', 'target', 'scenes', 'settingsAndTarget', 'quiet', 'error', 'clock'];
const half = Number(process.argv[5]);
for (const size of viewports.filter((_, i) => i % 2 === half))
  for (const [route, html] of snapshots) {
    const at = `${only} ${size.join('×')} ${route}`;
    for (const [name, state] of only === 'touch' ? [['plain', ''] as const] : Object.entries(states)) {
      if (OBJECTS.includes(name) && route !== 'home') continue;
      if (!/^(sky|explore)/.test(route) && OF_THE_SKY.includes(name)) continue;
      jobs.push({ label: `${at} ${name}`, size, html, state, forced: false });
    }
    // Every element under the pointer, pressed and with the focus.
    if (only === 'touch') jobs.push({ label: `${at} forced`, size, html, state: states.everything!, forced: true });
  }
// The comparison itself: it must see one small change in an element, in what is hidden under a pointer and in ::before.
{
  const context = await browser.newContext({ serviceWorkers: 'block', ...media[only] });
  const page = await context.newPage();
  await page.setViewportSize({ width: 1440, height: 900 });
  const html = snapshots[0]![1];
  for (const [rule, forced] of [
    ['.intro p { letter-spacing: 0.01px }', false],
    ['.track::before { opacity: 0.99 }', false],
    ['.brand:hover { opacity: 0.99 }', true],
  ] as const) {
    const { changes } = await compareIn(page, html, '', forced, css.old + rule);
    if (!changes.length) throw new Error('The comparison does not see ' + rule);
    console.log('control:', rule, '→', changes.length, 'elements');
  }
  await context.close();
}
let compared = 0;
const pagesCompared = jobs.length;
const differences = new Map<string, string>();
await Promise.all(
  Array.from({ length: 4 }, async () => {
    const context = await browser.newContext({ serviceWorkers: 'block', ...media[only] });
    const page = await context.newPage();
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      await page.setViewportSize({ width: job.size[0], height: job.size[1] });
      const { count, changes } = await compareIn(page, job.html, job.state, job.forced);
      compared += count;
      for (const change of changes) if (!differences.has(change)) differences.set(change, job.label);
    }
    await context.close();
  }),
);
console.log(`${pagesCompared} pages compared`);

/** The declarations of a sheet one by one, with what they are under: what a reader must accept as removed. */
const page = await browser.newPage();
const declarations = async (text: string) => {
  await page.setContent(`<style>${text}</style>`);
  return page.evaluate(() => {
    const out: string[] = [];
    const list = (selector: string) => {
      const parts = [''];
      let depth = 0;
      for (const c of selector) {
        depth += c === '(' ? 1 : c === ')' ? -1 : 0;
        if (c === ',' && !depth) parts.push('');
        else parts[parts.length - 1] += c;
      }
      return parts.map((p) => p.trim());
    };
    const walk = (rules: CSSRuleList, context: string) => {
      for (const rule of rules) {
        const r = rule as CSSStyleRule & CSSGroupingRule & CSSMediaRule & CSSKeyframeRule & CSSKeyframesRule;
        if (r.style && (r.selectorText || r.keyText))
          for (const selector of r.selectorText ? list(r.selectorText) : [r.keyText])
            for (const p of r.style) out.push(`${context} | ${selector} | ${p}: ${r.style.getPropertyValue(p)}`);
        else if (r.cssRules)
          walk(r.cssRules, `${context} ${r.media ? '@media ' + r.media.mediaText : (r.name ?? r.cssText.split('{')[0])}`);
        else out.push(`${context} | ${r.cssText}`);
      }
    };
    walk(document.styleSheets[0]!.cssRules, '');
    return out;
  });
};
const then = new Set(await declarations(css.old)),
  now = new Set(await declarations(css.new));
console.log('--- declarations only in the old sheet');
for (const d of then) if (!now.has(d)) console.log(d);
console.log('--- declarations only in the new sheet');
for (const d of now) if (!then.has(d)) console.log(d);

console.log(`--- compared ${compared} element styles, ${differences.size} distinct differences`);
for (const [difference, where] of [...differences].slice(0, 60)) console.log(where, '|', difference.slice(0, 400));
await browser.close();
server.close();
process.exitCode = differences.size ? 1 : 0;
