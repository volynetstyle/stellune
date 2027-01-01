// The pages of the built site as a search engine reads them, and what they link to. No browser.
//   pnpm build && pnpm check:pages
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { heights, YEARS } from '../src/site/almanac.ts';
import { objects } from '../src/site/catalog.ts';
import { address } from '../tools/build/settings.ts';
import { routesOf } from './routes.ts';

const dist = new URL('../dist/', import.meta.url),
  routes = routesOf('dist');
const plain = (text: string) =>
  text.replace(/&(?:#(\d+)|(amp|lt|gt|quot));/g, (_, code, name) =>
    code ? String.fromCodePoint(Number(code)) : { amp: '&', lt: '<', gt: '>', quot: '"' }[name as 'amp']!,
  );
const html = new Map(
  routes.map((route) => [route, readFileSync(new URL(`${route ? route + '/' : ''}index.html`, dist), 'utf8')]),
);
const only = (route: string, pattern: RegExp) => {
  const found = [...html.get(route)!.matchAll(pattern)];
  assert.equal(found.length, 1, `${route}: ${pattern}`);
  return plain(found[0]![1]!);
};
/** The links of a page: their addresses as they are written. */
const anchors = (text: string) =>
  [...text.matchAll(/<a [^>]*?href="([^"]*)"[^>]*>/g)].map((m) => [plain(m[1]!), m[0]] as const);
const links = (text: string) => anchors(text).map(([href]) => href);

// ---------------------------------------------------------------- each page
const titles = new Set<string>(),
  descriptions = new Set<string>();
for (const route of routes) {
  const title = only(route, /<title>([^<]+)<\/title>/g),
    description = only(route, /<meta name="description" content="([^"]+)"/g);
  assert.ok(title.length < 90, title);
  assert.ok(description.length > 70 && description.length < 260, `${route}: ${description.length}`);
  titles.add(title);
  descriptions.add(description);
  only(route, /<h1[ >](.*?)<\/h1>/gs);
  const text = html.get(route)!,
    data = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/s.exec(text)![1]!) as {
      '@graph': { '@type': string; itemListElement?: { name: string; item: string }[] }[];
    };
  assert.ok(data['@graph'].some((x) => x['@type'] === 'WebSite'));
  // The path to a page goes through pages that there are, and ends with it.
  const path = data['@graph'].find((x) => x['@type'] === 'BreadcrumbList')?.itemListElement?.map(({ item }) => item);
  if (route) assert.equal(path!.at(-1), `${address}${route}/`);
  for (const item of path ?? [])
    assert.ok(routes.includes(item.slice(address.length).replace(/\/$/, '')), `${route}: ${item}`);
  assert.doesNotMatch(text, /undefined|NaN|Infinity|Invalid Date|\[object/, route);
  // A space that the templates have put before a full stop.
  assert.doesNotMatch(text, /(\s<\/a>|<\/a>\s+)[.,;:)]/, route);
}
assert.equal(titles.size, routes.length, 'a title twice');
assert.equal(descriptions.size, routes.length, 'a description twice');
assert.match(readFileSync(new URL('404.html', dist), 'utf8'), /<meta name="robots" content="noindex"/);

// ---------------------------------------------------------------- the links
const known = new Set([...routes.map((r) => (r ? `/${r}/` : '/')), '/data/licenses.json']),
  linked = new Set<string>();
for (const [route, text] of html)
  for (const [href, anchor] of anchors(text)) {
    const to = new URL(href, `${address}${route ? route + '/' : ''}`);
    if (to.href.startsWith(address)) {
      assert.ok(known.has(to.pathname), `${route} leads to ${href}`);
      linked.add(to.pathname);
      // The router would fetch a document that it cannot show.
      if (/^\/(sky|data)\//.test(to.pathname))
        assert.match(anchor, /data-astro-reload="?true"? data-astro-prefetch="false"/, `${route}: ${href}`);
    }
  }
for (const route of routes) assert.ok(linked.has(route ? `/${route}/` : '/'), `nothing leads to ${route}`);

// No eclipse that the planetarium cannot show. Total: 3 March 2026 and 31 December 2028, both in the lists of full Moons too.
assert.ok(!links(html.get('eclipses')!).some((href) => href.includes('look=sun')));
assert.ok(links(html.get('eclipses')!).some((href) => href.includes('look=moon')));
for (const [route, text] of html)
  assert.ok(!links(text).some((href) => /t=(2026-03-03|2028-12-31).*look=moon/.test(href)), route);

// The Moon and the planets are up in the dark where the links lead.
let scenes = 0;
for (const [route, text] of html)
  if (/^(calendar|eclipses)/.test(route)) {
    for (const href of links(text)) {
      const query = new URL(href, address).searchParams,
        look = query.get('look');
      if (!look) continue;
      const name = (look[0]!.toUpperCase() + look.slice(1)) as Parameters<typeof heights>[0],
        { body, sun } = heights(name, Date.parse(query.get('t')!))(Number(query.get('lat')), Number(query.get('lon')));
      assert.ok(sun < -7, `${route} ${href}: the Sun at ${sun}`);
      assert.ok(body > (name === 'Mercury' ? 5 : 20), `${route} ${href}: at ${body}`);
      scenes++;
    }
  }
assert.ok(scenes > 100);
assert.ok(YEARS.includes(new Date().getUTCFullYear() + 1));
for (const year of YEARS)
  for (const page of ['', '/moon', '/planets']) assert.ok(routes.includes(`calendar/${year}${page}`));
for (const { id } of objects) assert.ok(routes.includes('objects/' + id));
// Addresses that are out in the world. None is ever taken back.
for (const route of ['sky', 'objects', 'learn', 'learn/moon-phases', 'learn/twilight', 'learn/bright-star'])
  assert.ok(routes.includes(route), route);
for (const route of ['learn/find-planets', 'about', 'calendar', 'eclipses', 'stars', 'constellations'])
  assert.ok(routes.includes(route), route);
console.log(`${routes.length} pages, each with its own words; ${scenes} scenes are up in the dark`);
