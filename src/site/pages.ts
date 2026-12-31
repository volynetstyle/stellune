import { readFileSync } from 'node:fs';
import type { RootId } from '../roots.ts';
import { ORIGINS } from '../services/services.ts';
import { objects, lessons, sceneLink } from './catalog.ts';
import { guide, intro, whenToSee, type Page } from './guide.ts';
import { icon } from './icons.ts';

const brand = '<a class="brand" href="/"><img src="/mark.svg" width="40" height="40" alt="">Stellune</a>';
const tools = (
  search = 'Search atlas',
) => `<button id="search" aria-label="${search}" title="${search} (/)">${icon('search')}</button>
  <button id="night" aria-pressed="false" aria-label="Red light mode" title="Red light mode">${icon('night')}</button>`;
const navigation = [
  ['', 'Home'],
  ['sky', 'Planetarium'],
  ['objects', 'Atlas'],
  ['learn', 'Learn'],
  ['calendar', 'Calendar'],
] as const;
/** At the foot of every page but the sky, so that each page is one step from any other. */
const footer = `<footer><ul>${[
  ['sky', 'Live sky map'],
  ['calendar', 'Astronomy calendar'],
  ['eclipses', 'Eclipses'],
  ['constellations', 'Constellations'],
  ['stars', 'Brightest stars'],
  ['objects', 'Celestial atlas'],
  ['learn', 'Observing guides'],
  ['about', 'About and privacy'],
]
  .map(([id, name]) => `<li><a href="/${id!}/">${name!}</a></li>`)
  .join('')}</ul></footer>`;
function header(route: string) {
  return `<header class="top">${brand}<nav id="navigation">${navigation
    .map(
      ([id, name]) =>
        `<a href="/${id ? id + '/' : ''}" ${id === route.split('/')[0] ? 'aria-current="page"' : ''}>${name}</a>`,
    )
    .join('')}</nav>
    <div class="actions"><button data-install hidden title="Install Stellune">${icon('install')} Install</button>${tools()}<button id="menu" aria-label="Navigation" aria-controls="navigation" aria-expanded="false">${icon('menu')}</button></div></header>`;
}

const search = (
  label = 'Atlas search',
  placeholder = 'Search the atlas',
) => `<dialog aria-label="${label}"><div class="searchbar">${icon('search')}
  <input type="search" aria-label="Object name or number" placeholder="${placeholder}" autofocus>
  <button aria-label="Close search">${icon('close')}</button></div>
  <div class="results">${objects
    .map(
      (o) => `<a href="/objects/${o.id}/" data-id="${o.id}">
    ${o.name}<small>${o.type}</small>${icon('arrow')}</a>`,
    )
    .join('')}<p hidden>No matching objects</p></div></dialog>`;

const featured = objects.slice(0, 5);
const home = `<main class="home">
  <div class="hero">
    <div class="intro">
      <div class="eyebrow">${icon('star')} Online planetarium</div>
      <h1>Explore the<br><em>night sky.</em></h1>
      <p>See the stars, planets and Moon from anywhere on Earth, at any moment from 1900 to 2100.</p>
      <div class="links"><a class="primary" href="/sky/">${icon('compass')} Open planetarium</a>
      <a class="secondary" href="/objects/">Browse atlas ${icon('right')}</a></div>
    </div>
    <div class="orbit" data-object="moon" style="--object: obj-moon">
      <div class="track"></div><div class="track outer"></div>
      <div class="portrait"><img class="globe" src="/atlas/moon.webp" alt="Moon" fetchpriority="high"></div>
      <a class="caption" href="/objects/moon/" aria-live="polite">
        <span>Moon ${icon('arrow')}</span><small>Natural satellite</small>
      </a>
    </div>
  </div>
  <section class="strip" aria-label="Featured objects">
    <div class="counter"><b>01</b><span></span>${String(featured.length).padStart(2, '0')}</div>
    <div class="choices">${featured
      .map(
        (o, i) => `<a href="/objects/${o.id}/" data-object="${o.id}" data-type="${o.type}"
      aria-label="${o.name}" aria-current="${i === 0}"><img src="/atlas/${o.id}-small.webp" alt=""><span>${o.name}</span></a>`,
      )
      .join('')}</div>
    <div class="step"><button aria-label="Previous object">${icon('back')}</button><button aria-label="Next object">${icon('next')}</button></div>
  </section></main>
  <section class="more">
    <h2>A free planetarium in the browser</h2>
    <p>Stellune shows the sky as it is over your head right now, or as it was and will be on any night from 1900 to 2100. Turn it with a finger, zoom from the whole Milky Way to the rings of Saturn, and touch any star to learn its name. There is nothing to install and no account.</p>
    <ul>
      <li><a href="/calendar/">Astronomy calendar</a><p>Moon phases, visible planets and meteor showers, year by year.</p></li>
      <li><a href="/eclipses/">Eclipses</a><p>When and where the next ones are seen, for ten years ahead.</p></li>
      <li><a href="/constellations/">Constellations</a><p>All 88, with the month to look for each.</p></li>
      <li><a href="/learn/bright-star/">What is that bright star?</a><p>How to tell a planet, a star and a satellite apart.</p></li>
    </ul>
  </section>`;

const shell = readFileSync(new URL('../app/shell.html', import.meta.url), 'utf8');
function planetarium() {
  const scenes = `<details class="scenes">
    <summary>Sessions ${icon('next')}</summary>
    <h2>Observing sessions</h2>
    <a href="${sceneLink('t=2026-08-28T22:00:00Z&look=moon&fov=1.2')}">Full Moon over Kyiv</a>
    <a href="${sceneLink(lessons[1]!.scene!)}">Summer twilight</a>
    <a href="${sceneLink('t=2026-08-12T21:30:00Z&az=180&el=35&fov=85')}">A moonless night</a>
    <a href="${sceneLink(lessons[0]!.scene!)}">Waxing crescent</a>
    <a href="/sky/">Live sky ${icon('arrow')}</a>
  </details>`;
  return shell.replace(
    '<!--toolbar-->',
    `<h1 class="unseen">Live map of the night sky</h1><header class="skybar">${brand}
    <div class="actions">
      ${tools('Find in sky or atlas')}
    </div></header>
    ${scenes}`,
  );
}

/** Atlas pictures share a view-transition name with the same picture on other pages. */
const object = (id: string) => `style="--object: obj-${id}"`;
const grid = (items: { id: string; image: string; name: string; type: string }[], section: string) =>
  `<div class="grid">${items
    .map(
      (o) => `<a href="/${section}/${o.id}/" data-object="${o.image}"${section === 'objects' ? ' ' + object(o.id) : ''}>
    <div><img src="/atlas/${o.image}.webp" alt="" loading="lazy"></div>
    <small>${o.type}</small><h2>${o.name} ${icon('arrow')}</h2></a>`,
    )
    .join('')}</div>`;
const pages = new Map<string, Page>([
  [
    '',
    {
      title: 'Stellune — Online planetarium and live night sky map',
      name: 'Stellune',
      description:
        'A free online planetarium: see the stars, planets and Moon above you now, or from anywhere on Earth on any night from 1900 to 2100. Nothing to install.',
      body: home,
    },
  ],
  [
    'objects',
    {
      title: 'Celestial atlas: the Moon, planets, galaxies and nebulae',
      name: 'Celestial atlas',
      description:
        'A field guide to the Moon, the Sun, the planets, the Andromeda Galaxy and the Orion Nebula: what each is, how far away, and when to see it.',
      body:
        intro('Field guide', 'Celestial atlas') +
        grid(
          objects.map((o) => ({ ...o, image: o.id })),
          'objects',
        ),
    },
  ],
  [
    'learn',
    {
      title: 'Observing guides: how to read the night sky',
      name: 'Observing guides',
      description:
        'Short lessons on the night sky for beginners: what that bright star is, how to find planets, why the Moon has phases. Each opens a live scene.',
      body:
        intro('Observing guides', 'Learn') +
        grid(
          lessons.map((o) => ({ ...o, type: 'Observation' })),
          'learn',
        ),
    },
  ],
  [
    'about',
    {
      title: 'About Stellune: data, accuracy and privacy',
      name: 'About',
      description:
        'How Stellune computes the sky from the JPL DE440s ephemeris and Gaia DR4, what it asks of your device and what it measures.',
      body: `<article>${intro('About', 'Stellune')}
      <p>Stellune is a planetarium for the browser. Pick a place on Earth, change the time and watch the sky move from that point of view.</p>
      <h2>Behind the sky</h2><p>Stellune uses JPL’s DE440s ephemeris for the Sun, Moon and planets, and Gaia DR4 (ESA/Gaia/DPAC) with HYG v3.8 for stars. The sky atlas uses d3-celestial geometry and deep-sky observations. Planetary systems come from the NASA Exoplanet Archive, operated by Caltech under contract with NASA through the Exoplanet Exploration Program. <a href="/data/licenses.json">Sources and credits</a>. WebGPU calculates how light scatters in the atmosphere. The landscape stands for the kind of region you pick: Namaqualand, South Africa, for deserts (“Rogland Clear Night” by Greg Zaal, Poly Haven, CC0), turned to true north by its own stars; Grand-Barachois, New Brunswick, for temperate land (Pierre Bédard, public domain); flat snow at the poles and flat ground elsewhere. Stellune keeps only the colour of their ground and lights it itself. They won’t match your local horizon.</p>
      <h2>Your place</h2><p>The planetarium asks for your location only when you press “Use my location”. It rounds the answer to about 1 km at once, and only this device remembers it, until you press “Forget”. For the height of the ground and the real air it asks <a href="https://open-meteo.com/">Open-Meteo</a> (CC BY 4.0, with aerosol from the Copernicus Atmosphere Monitoring Service) and <a href="https://power.larc.nasa.gov/">NASA POWER</a> about the area, without cookies, and keeps their answers on this device until you press “Forget”. Like every site you open, they see your network address. Where nothing is measured for the time of the scene, the air is the mean of that month in 2001–2025. A link you share rounds your location to about 11 km.</p>
      <h2>Two billion stars</h2><p>The stars that a wide sky shows come from this site. Zoom in far enough, to about a degree in an empty part of the sky and to about a minute of arc in the thick of the Milky Way, and the planetarium reads every source there, of 2,000,033,276 in all, straight from the <a href="https://www.cosmos.esa.int/gaia">Gaia DR4</a> archive of the European Space Agency. ESA’s server sees your network address and which part of the sky you look at, not where you are. If your browser is set to save data, nothing is read from there.</p>
      <h2>What is measured</h2><p>To find out where Stellune is slow or fails, one visit in twenty to the planetarium sends one short message when it ends: how long the sky took to come, how even the motion was, how long the page was open, the kind of graphics processor, browser, system and connection, and the country. If the graphics processor stops, every visit reports that. Neither your place nor the sky you looked at is in it, and there are no cookies and no number that would tell you from others. The messages are kept for three months at Cloudflare, which serves this site and, like every host, sees your network address. Cloudflare Web Analytics counts pages, countries and loading times, and is left out when the address holds a scene. Turn off “Send anonymous measurements” in the settings, or ask it of every site with Global Privacy Control in your browser, and neither is sent.</p>
      <h2>Observing controls</h2><p>Drag to look around and scroll to zoom. Use the time bar to move through a day in UTC. Press Space to pause, H for settings and L for labels. The crescent button dims the interface to red.</p>
      <p>The atlas and lessons work without WebGPU. Each illustration links to its source on the object page. Images have been resized for the web.</p>
      <a class="primary" href="/sky/">Open planetarium ${icon('arrow')}</a></article>`,
    },
  ],
]);

pages.set('sky', {
  title: 'Live night sky map: stars and planets above you now',
  name: 'Planetarium',
  description:
    'An interactive map of the night sky for your place and time. Find planets, stars and constellations, go to any date from 1900 to 2100. Free, in the browser.',
  body: planetarium(),
});
for (const [route, page] of guide) pages.set(route, page);
for (const o of objects) {
  const src = o.id === 'moon' ? 'https://svs.gsfc.nasa.gov/5587/' : 'https://images.nasa.gov/details/' + o.image;
  const fromEarth = ['moon', 'sun', 'm31', 'm42'].includes(o.id);
  const link = o.time
    ? sceneLink(`t=${o.time}:00Z&look=${o.id}&fov=${o.fov}`) + (o.id === 'neptune' ? '&amp;eye=0' : '')
    : `https://science.nasa.gov/mission/hubble/science/explore-the-night-sky/hubble-messier-catalog/messier-${o.id.slice(1)}/`;
  pages.set('objects/' + o.id, {
    title: o.title,
    name: o.name,
    description: o.text,
    image: o.id,
    body: `<article class="detail" data-object="${o.id}" ${object(o.id)}><div>
      <div class="eyebrow"><a href="/objects/">Celestial atlas</a></div>
      <figure><img src="/atlas/${o.id}.webp" alt="${o.name}"></figure>
      <h1>${o.name}</h1><p class="kind">${o.constellation ? `${o.id.toUpperCase()} · in the constellation ${o.constellation}` : o.type}</p>
      <p class="text">${o.text}</p><dl><div><dt>${o.time ? (o.id === 'moon' ? 'Mean radius' : 'Equatorial radius') : 'Apparent magnitude'}</dt><dd>${o.size}</dd></div>
      <div><dt>${fromEarth ? 'Distance from Earth' : 'Mean distance from Sun'}</dt><dd>${o.distance}</dd></div></dl>
      <p class="season">${whenToSee(o.id)}</p>
      <a class="primary" href="${link}">${o.time ? 'View in planetarium' : 'View in Hubble catalogue'} ${icon('arrow')}</a>
      <p class="credit"><a href="${src}">Image: ${o.credit} ↗</a></p></div></article>`,
  });
}
for (const l of lessons)
  pages.set('learn/' + l.id, {
    title: l.name,
    description: l.description ?? l.text,
    image: l.image,
    body: `<article>${intro('<a href="/learn/">Observing guides</a>', l.name)}<p>${l.text}</p>${l.detail.map((p) => `<p>${p}</p>`).join('')}
    <a class="primary" href="${l.scene ? sceneLink(l.scene) : '/sky/'}">${l.action} ${icon('arrow')}</a></article>`,
  });

export const routes = [...pages.keys()];
// What a host answers with where there is nothing. It is no route: neither the sitemap nor the installed app has it.
pages.set('404', {
  title: 'Not found',
  description: 'There is no such page.',
  body: `<article>${intro('404', 'Nothing here')}<p>There is no page at this address.</p>
    <a class="primary" href="/sky/">Open planetarium ${icon('arrow')}</a></article>`,
});
/** The one address of the site, wherever else a copy of it is served. */
export const address = new URL(process.env.STELLUNE_ORIGIN || 'https://stellune.pages.dev').origin + '/';
const canonical = (path: string) => address + (path ? path + '/' : '');
export const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${routes.map((path) => `<url><loc>${canonical(path)}</loc></url>`).join('')}</urlset>`;

/** Every reader is welcome, those that answer questions among them. */
export const robots = `User-agent: *\nAllow: /\n\nSitemap: ${address}sitemap.xml\n`;

// What the page is, in the words of schema.org, for whoever reads it without eyes.
const APP = {
  '@type': 'WebApplication',
  '@id': address + '#app',
  name: 'Stellune',
  url: address + 'sky/',
  description: pages.get('sky')!.description,
  applicationCategory: 'EducationalApplication',
  operatingSystem: 'Any',
  browserRequirements: 'Requires JavaScript and WebGPU',
  inLanguage: 'en',
  isAccessibleForFree: true,
  offers: { '@type': 'Offer', price: 0, priceCurrency: 'USD' },
  image: address + 'icons/512.png',
  screenshot: address + 'icons/wide.webp',
};
const SITE = { '@type': 'WebSite', '@id': address + '#site', name: 'Stellune', url: address, inLanguage: 'en' };
function data(route: string) {
  const parts = route.split('/'),
    // A year is a page above its own Moon and planets; some paths have no page of their own.
    above = ['', ...parts.map((_, i) => parts.slice(0, i + 1).join('/'))].filter((path) => pages.has(path));
  const graph: object[] = [SITE];
  if (!route || route === 'sky') graph.push(APP);
  if (route)
    graph.push({
      '@type': 'BreadcrumbList',
      itemListElement: above.map((path, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        name: pages.get(path)!.name ?? pages.get(path)!.title,
        item: canonical(path),
      })),
    });
  // No text of ours ends the script, whatever it holds.
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replaceAll('<', '\\u003c');
}

/** The path the site is served under; root-relative links in the pages are written under it. */
const base = process.env.STELLUNE_BASE ?? '/';
const rebase = (html: string) => (base === '/' ? html : html.replace(/(href|src)="\/(?!\/)/g, `$1="${base}`));

// The planetarium's first requests: the survey and ephemeris manifests, the catalogue, the planets' decade and the
// graphics processor. src/network.ts and src/render/gpu.ts take each answer once. The renderer requests star tiles for
// its view. The planets' decade is the largest and the last to be needed: the scripts go before it.
// A script rather than <link rel="preload">: Chrome skips the view transition into a page with fetch preloads.
const preload = [
  'data/sky/hyg.json',
  'data/sky/gaia.json',
  'data/sky/catalog.bin',
  'data/ephemeris/manifest.json',
] satisfies RootId[];

/** The time that src/app/state/settings.ts starts at, as far as its decade, which a short link begins with (src/app/state/compact.ts).
 *  The app asks for another file if it needs it. */
const prefetch = `<script>{
      const query = new URLSearchParams(location.search),
        decade = query.has('t') ? 20 : (query.get('s') || 'U').charCodeAt(0) - 65,
        asked = decade >= 0 && decade < 20 ? Date.UTC(1900 + 10 * decade, 0) : Date.parse(query.get('t') || ''),
        year = new Date(asked || Date.now()).getUTCFullYear(),
        files = ${JSON.stringify(preload)};
      if (year >= 1900 && year < 2100) files.push('data/ephemeris/de440s-' + Math.floor(year / 10) * 10 + '.seph');
      self.stellunePrefetch = Object.fromEntries(files.map((p) => {
        const r = fetch(${JSON.stringify(base)} + p, { priority: p.endsWith('.seph') ? 'low' : 'high' });
        r.catch(() => {});
        return [p, r];
      }));
      self.stelluneAdapter = navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
      self.stelluneAdapter?.catch(() => {});
    }</script>`;

/** Cloudflare Web Analytics, where the build has its token (src/site/measured.ts). */
const ANALYTICS = process.env.STELLUNE_BEACON ? ['https://cloudflareinsights.com'] : [];

/** Where the scripts of a page may connect to, whatever runs in it: its own site, and the planetarium also to the services that know of a
 *  place. The host sends no headers of ours, so the page says it itself. The development server connects as it likes. */
const policy = (sky: boolean) =>
  `<meta http-equiv="Content-Security-Policy" content="connect-src ${["'self'", ...(sky ? ORIGINS : []), ...ANALYTICS].join(' ')}; object-src 'none'; base-uri 'none'; form-action 'self'">`;

/** `scripts`: the planetarium's own, which the page otherwise finds only when its first script runs. The built site has
 *  them. */
export function render(template: string, route: string, scripts: readonly string[] = []) {
  const page = pages.get(route)!;
  const sky = route === 'sky';
  const title = page.title + (route ? ' — Stellune' : ''),
    // A wide picture of the sky for what shows it, and that of its subject for every other page.
    wide = sky || !route,
    picture = wide ? 'icons/wide.webp' : `atlas/${page.image ?? 'moon'}.webp`;
  const meta =
    (scripts.length ? policy(sky) + '\n    ' : '') +
    `<title>${title}</title>
    <meta name="description" content="${page.description}">
    ${route === '404' ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${canonical(route)}">`}
    <meta name="robots" content="max-image-preview:large">
    <meta property="og:site_name" content="Stellune">
    <meta property="og:title" content="${title}">
    <meta property="og:description" content="${page.description}">
    <meta property="og:type" content="website">
    <meta property="og:url" content="${canonical(route)}">
    <meta property="og:image" content="${address}${picture}">
    <meta property="og:image:alt" content="${wide ? 'The night sky in Stellune' : title}">${wide ? '\n    <meta property="og:image:width" content="1280"><meta property="og:image:height" content="720">' : ''}
    <meta name="twitter:card" content="${wide ? 'summary_large_image' : 'summary'}">
    <script type="application/ld+json">${data(route)}</script>` +
    (sky
      ? scripts.map((path) => `\n    <link rel="modulepreload" crossorigin href="${base}${path}">`).join('') +
        '\n    ' +
        prefetch
      : '');
  const content = sky
    ? page.body
    : header(route) + (route ? `<main class="page">${page.body}</main>` : page.body) + footer;
  return template
    .replace('<!--metadata-->', meta)
    .replace(
      '<!--content-->',
      rebase(content + (sky ? search('Find in sky or atlas', 'Star, planet, M31, HD 209458, Gaia DR4…') : search())),
    );
}
