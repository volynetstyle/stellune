// What a page of the old build shows that the same page of the new one does not, and the other way round.
import { chromium, type Browser } from 'playwright-core';
import { chromeOptions } from '../../checks/browser.mts';
import { serveDist } from '../../checks/dist-server.ts';
import { readFileSync, mkdirSync } from 'node:fs';
const [old, now] = [await serveDist(5301, { dist: '.tmp/old/dist' }), await serveDist(5302)];
const routes = [...readFileSync('dist/sitemap.xml', 'utf8').matchAll(/<loc>https:\/\/[^/]+(\/[^<]*)</g)].map((m) => m[1]!);
const listed = [...readFileSync('.tmp/old/dist/sitemap.xml', 'utf8').matchAll(/<loc>https:\/\/[^/]+(\/[^<]*)</g)].map((m) => m[1]!);
console.log('sitemap', listed.length, routes.length, 'gone', listed.filter((r) => !routes.includes(r)), 'new', routes.filter((r) => !listed.includes(r)));
mkdirSync('checks/out/same', { recursive: true });
const browser: Browser = await chromium.launch(chromeOptions());
const read = async (url: string, route: string, width: number) => {
  const context = await browser.newContext({ viewport: { width, height: 800 }, javaScriptEnabled: false, reducedMotion: 'reduce' });
  const page = await context.newPage();
  await page.goto(url + route.slice(1), { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready.then(() => 0));
  const data = await page.evaluate(() => {
    const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
    const box = (e: Element) => { const r = e.getBoundingClientRect(); return [r.x, r.y + scrollY, r.width, r.height].map((v) => Math.round(v)).join(','); };
    return {
      text: (document.body.textContent ? document.body.innerText : '').split('\n').map(clean).filter(Boolean),
      head: [...document.head.querySelectorAll('title,meta,link[rel=canonical],link[rel=icon],link[rel=manifest],script[type="application/ld+json"]')].map((e) =>
        e.tagName + ' ' + [...e.attributes].filter((a) => !a.name.startsWith('data-')).map((a) => a.name + '=' + a.value).sort().join(' ') + ' ' + clean(e.textContent ?? '')).sort(),
      links: [...document.querySelectorAll('a')].map((a) => a.getAttribute('href') + ' ' + (a.getAttribute('aria-label') ?? '') + clean(a.textContent ?? '')),
      pictures: [...document.querySelectorAll('img')].map((i) => i.alt + ' ' + i.getAttribute('width') + 'x' + i.getAttribute('height') + ' ' + i.loading),
      boxes: [...document.querySelectorAll('h1,h2,h3,p,a,img,td,th,button,svg')].map((e) => e.tagName + ' ' + clean(e.textContent ?? '').slice(0, 30) + ' ' + box(e)),
      aria: [...document.querySelectorAll('body *')].flatMap((e) => [...e.attributes].filter((a) => /^(aria-|role|id$|tabindex|type|name)/.test(a.name)).map((a) => e.tagName + ' ' + a.name + '=' + a.value)),
    };
  });
  await page.screenshot({ path: `checks/out/same/${route.replaceAll('/', '_')}${width}${url.includes('5301') ? 'old' : 'new'}.png`, fullPage: route !== '/sky/' });
  await context.close();
  return data;
};
const less = (a: string[], b: string[]) => { const left = [...b]; return a.filter((x) => { const i = left.indexOf(x); if (i < 0) return true; left.splice(i, 1); return false; }); };
const jobs = routes.filter((r) => listed.includes(r)).flatMap((r) => [1280, 390].map((w) => [r, w] as const));
await Promise.all([0, 1, 2, 3].map(async () => {
  for (let job; (job = jobs.shift()); ) {
    const [route, width] = job;
    const [a, b] = await Promise.all([read(old.url, route, width), read(now.url, route, width)]);
    const said: string[] = [];
    for (const key of Object.keys(a) as (keyof typeof a)[]) {
      if (width === 390 && key !== 'boxes') continue;
      const gone = less(a[key], b[key]), came = less(b[key], a[key]);
      if (gone.length + came.length) said.push(`  ${key}: -${gone.length} +${came.length} of ${a[key].length}`, ...gone.slice(0, 5).map((s) => '    - ' + s.slice(0, 260)), ...came.slice(0, 5).map((s) => '    + ' + s.slice(0, 260)));
    }
    console.log(`${route} ${width}: ${said.length ? '\n' + said.join('\n') : 'the same'}`);
  }
}));
await browser.close(); await old.close(); await now.close();
