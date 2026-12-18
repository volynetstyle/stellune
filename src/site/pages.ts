import { readFileSync } from 'node:fs';
import { objects, lessons, sceneLink } from './catalog.ts';

const paths = {
  search: '<circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/>',
  night: '<path d="M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z"/><path d="M18 3v6m-3-3h6"/>',
  arrow: '<path d="M5 19 19 5M6 5h13v13"/>',
  right: '<path d="M3 12h18m-7-7 7 7-7 7"/>',
  star: '<path d="M12 0Q12 12 24 12Q12 12 12 24Q12 12 0 12Q12 12 12 0" fill="currentColor" stroke="none"/>',
  compass: '<circle cx="12" cy="12" r="9.5"/><path d="m16 8-2.5 5.5L8 16l2.5-5.5Z"/>',
  menu: '<path d="M3 7h18M3 16h18"/>',
  install: '<path d="M12 3v12m-5-5 5 5 5-5M4 20h16"/>',
  close: '<path d="m5 5 14 14M5 19 19 5"/>',
  settings: '<path d="M3 7h4m4 0h10m-18 10h10m4 0h4"/><circle cx="9" cy="7" r="2.5"/><circle cx="15" cy="17" r="2.5"/>',
  pin: '<path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 0 1 14 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  back: '<path d="m15 6-6 6 6 6"/>',
  next: '<path d="m9 6 6 6-6 6"/>',
  play: '<path d="M7 4v16l12-8Z" fill="currentColor"/>',
  pause: '<path d="M8 5v14M16 5v14" stroke-width="3"/>',
};
function icon(name: keyof typeof paths) {
  return `<svg class="i-${name}" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`;
}
const brand = '<a class="brand" href="/"><img src="/mark.svg" width="40" height="40" alt="">Stellune</a>';
const tools = `<button id="search" aria-label="Search atlas" title="Search atlas (/)">${icon('search')}</button>
  <button id="night" aria-pressed="false" aria-label="Red light mode" title="Red light mode">${icon('night')}</button>`;
const navigation = [['', 'Home'], ['explore', 'Explore'], ['objects', 'Atlas'], ['learn', 'Learn'], ['about', 'About']] as const;
function header(route: string) {
  return `<header class="top">${brand}<nav id="navigation">${navigation.map(([id, name]) =>
    `<a href="/${id ? id + '/' : ''}" ${id === route.split('/')[0] ? 'aria-current="page"' : ''}>${name}</a>`).join('')}</nav>
    <div class="actions"><button data-install hidden title="Install Stellune">${icon('install')} Install</button>${tools}<button id="menu" aria-label="Navigation" aria-controls="navigation" aria-expanded="false">${icon('menu')}</button></div></header>`;
}

const search = `<dialog aria-label="Atlas search"><div class="searchbar">${icon('search')}
  <input type="search" aria-label="Object name or number" placeholder="Search the atlas" autofocus>
  <button aria-label="Close search">${icon('close')}</button></div>
  <div class="results">${objects.map(o => `<a href="/objects/${o.id}/" data-id="${o.id}">
    ${o.name}<small>${o.type}</small>${icon('arrow')}</a>`).join('')}<p hidden>No matching objects</p></div></dialog>`;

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
    <div class="choices">${featured.map((o,i) => `<a href="/objects/${o.id}/" data-object="${o.id}" data-type="${o.type}"
      aria-label="${o.name}" aria-current="${i === 0}"><img src="/atlas/${o.id}-small.webp" alt=""><span>${o.name}</span></a>`).join('')}</div>
    <div class="step"><button aria-label="Previous object">${icon('back')}</button><button aria-label="Next object">${icon('next')}</button></div>
  </section></main>`;

const shell = readFileSync(new URL('../app/shell.html', import.meta.url), 'utf8');
function planetarium(explore: boolean) {
  const scenes = `<details class="scenes" ${explore ? 'open' : ''}>
    <summary>Explore ${icon('next')}</summary>
    <h2>Observing sessions</h2>
    <a href="${sceneLink('t=2026-08-28T22:00:00Z&look=moon&fov=1.2')}">Full Moon over Kyiv</a>
    <a href="${sceneLink(lessons[1]!.scene)}">Summer twilight</a>
    <a href="${sceneLink('t=2026-08-12T21:30:00Z&az=180&el=35&fov=85')}">A moonless night</a>
    <a href="${sceneLink(lessons[0]!.scene)}">Waxing crescent</a>
    <a href="/sky/">Live sky ${icon('arrow')}</a>
  </details>`;
  return shell.replace('<!--toolbar-->', `<header class="skybar">${brand}
    <div class="actions">
      <button id="sessions" title="Observing sessions">Explore</button>
      <button id="place" title="Time and location">${icon('pin')}<span></span></button>
      ${tools}<button id="collapse" aria-expanded="false" aria-controls="settings" title="Settings (H)" aria-label="Settings">${icon('settings')}</button>
    </div></header>
    ${scenes}
    <div id="target" hidden><button aria-label="Stop tracking">${icon('close')}</button><h2></h2><small></small></div>
    <div class="timeline">
      <button id="play" aria-label="Play or pause">${icon('play')}${icon('pause')}</button>
      <button id="previous" aria-label="Previous day">${icon('back')}</button>
      <button id="clock" title="Edit date and time"></button>
      <div id="tape"><canvas aria-hidden="true"></canvas><input type="range" id="day" min="0" max="86399" step="1" aria-label="Time of day"></div>
      <button id="next" aria-label="Next day">${icon('next')}</button>
      <button id="live">Now</button>
    </div>`);
}

type Page = { title: string; description: string; body: string; image?: string };
const intro = (tag: string, title: string) => `<div class="eyebrow">${icon('star')} ${tag}</div><h1>${title}</h1>`;
/** Atlas pictures share a view-transition name with the same picture on other pages. */
const object = (id: string) => `style="--object: obj-${id}"`;
const grid = (items: { id: string; image: string; name: string; type: string }[], section: string) =>
  `<div class="grid">${items.map(o => `<a href="/${section}/${o.id}/" data-object="${o.image}"${section === 'objects' ? ' ' + object(o.id) : ''}>
    <div><img src="/atlas/${o.image}.webp" alt="" loading="lazy"></div>
    <small>${o.type}</small><h2>${o.name} ${icon('arrow')}</h2></a>`).join('')}</div>`;
const pages = new Map<string, Page>([
  ['', { title: 'Stellune — Online planetarium', description: 'Explore the night sky from anywhere on Earth. Open the interactive planetarium or browse the celestial atlas.', body: home }],
  ['objects', { title: 'Celestial atlas', description: 'A field guide to the Moon, Sun, planets and deep sky.',
    body: intro('Field guide', 'Celestial atlas') + grid(objects.map(o => ({ ...o, image: o.id })), 'objects') }],
  ['learn', { title: 'Learn', description: 'Observe the sky through short lessons and interactive scenes.',
    body: intro('Observing guides', 'Learn') + grid(lessons.map(o => ({ ...o, type: 'Observation' })), 'learn') }],
  ['about', { title: 'About Stellune', description: 'How Stellune calculates the sky from your observing site.',
    body: `<article>${intro('About', 'Stellune')}
      <p>Stellune is a planetarium for the browser. Pick a place on Earth, change the time and watch the sky move from that point of view.</p>
      <h2>Behind the sky</h2><p>Stellune uses JPL’s DE440s ephemeris for the Sun, Moon and planets, and Gaia DR4 (ESA/Gaia/DPAC) with HYG v3.8 for stars. The sky atlas uses d3-celestial geometry and deep-sky observations. Planetary systems come from the NASA Exoplanet Archive, operated by Caltech under contract with NASA through the Exoplanet Exploration Program. <a href="/data/licenses.json">Sources and credits</a>. WebGPU calculates how light scatters in the atmosphere. The landscape stands for the kind of region you pick: Namaqualand, South Africa, for deserts (“Rogland Clear Night” by Greg Zaal, Poly Haven, CC0), turned to true north by its own stars; Grand-Barachois, New Brunswick, for temperate land (Pierre Bédard, public domain); flat snow at the poles and flat ground elsewhere. Stellune keeps only the colour of their ground and lights it itself. They won’t match your local horizon.</p>
      <h2>Observing controls</h2><p>Search, places, sessions and settings wait at the top edge: move the pointer there, or tap the sky. Drag to look around and scroll to zoom. Drag the time bar to move through the hours, in the local time of your place. Press Space to pause, H for settings and L for labels. The crescent button dims the interface to red.</p>
      <p>The atlas and lessons work without WebGPU. Each illustration links to its source on the object page. Images have been resized for the web.</p>
      <a class="primary" href="/sky/">Open planetarium ${icon('arrow')}</a></article>` }],
]);

for (const route of ['sky', 'explore']) {
  const explore = route === 'explore';
  pages.set(route, { title: explore ? 'Explore the sky' : 'Live planetarium',
    description: explore ? 'Visit selected observing sessions in the interactive planetarium.' : 'Observe a simulated sky at your chosen time and location with WebGPU.',
    body: planetarium(explore) });
}
for (const o of objects) {
  const src = o.id === 'moon' ? 'https://svs.gsfc.nasa.gov/5587/' : 'https://images.nasa.gov/details/' + o.image;
  const fromEarth = ['moon', 'sun', 'm31', 'm42'].includes(o.id);
  const link = o.time ? sceneLink(`t=${o.time}:00Z&look=${o.id}&fov=${o.fov}`) + (o.id === 'neptune' ? '&amp;eye=0' : '')
    : `https://science.nasa.gov/mission/hubble/science/explore-the-night-sky/hubble-messier-catalog/messier-${o.id.slice(1)}/`;
  pages.set('objects/' + o.id, { title: o.name, description: o.text, image: o.id,
    body: `<article class="detail" data-object="${o.id}" ${object(o.id)}><div>
      ${intro(`<a href="/objects/">Atlas</a> / ${o.time ? o.type : o.id}`, o.name)}
      <p>${o.text}</p><dl><div><dt>${o.time ? (o.id === 'moon' ? 'Mean radius' : 'Equatorial radius') : 'Apparent magnitude'}</dt><dd>${o.size}</dd></div>
      <div><dt>${fromEarth ? 'Distance from Earth' : 'Mean distance from Sun'}</dt><dd>${o.distance}</dd></div></dl>
      <a class="primary" href="${link}">${o.time ? 'View in planetarium' : 'View in Hubble catalogue'} ${icon('arrow')}</a></div>
      <figure><img src="/atlas/${o.id}.webp" alt="${o.name}"><figcaption><a href="${src}">${o.credit} ↗</a></figcaption></figure></article>` });
}
for (const l of lessons) pages.set('learn/' + l.id, { title: l.name, description: l.text, image: l.image,
  body: `<article>${intro('<a href="/learn/">Observing guides</a>', l.name)}<p>${l.text}</p><p>${l.detail}</p>
    <a class="primary" href="${sceneLink(l.scene)}">${l.action} ${icon('arrow')}</a></article>` });

export const routes = [...pages.keys()];
const canonical = (path: string) => 'https://stellune.app/' + (path ? path + '/' : '');
export const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${routes.map(path => `<url><loc>${canonical(path)}</loc></url>`).join('')}</urlset>`;

/** The path the site is served under; root-relative links in the pages are written under it. */
const base = process.env.STELLUNE_BASE ?? '/';
const rebase = (html: string) => (base === '/' ? html : html.replace(/(href|src)="\/(?!\/)/g, `$1="${base}`));

// The planetarium's first requests: the survey and ephemeris manifests and the catalogue.
// src/app/data.ts takes each response once. The renderer requests star tiles for its view.
// A script rather than <link rel="preload">: Chrome skips the view transition into a page with fetch preloads.
const preload = [
  'sky/stars.json',
  'sky/catalog.bin',
  'ephemeris/manifest.json',
];

const prefetch = () => `<script>self.stellunePrefetch = Object.fromEntries(${JSON.stringify(preload)}.map((p) => {
      const r = fetch(${JSON.stringify(base)} + 'data/' + p);
      r.catch(() => {});
      return [p, r];
    }))</script>`;

export function render(template: string, route: string) {
  const page = pages.get(route)!;
  const sky = route === 'sky' || route === 'explore';
  const title = page.title + (route ? ' — Stellune' : '');
  const meta = `<title>${title}</title>
    <meta name="description" content="${page.description}">
    <link rel="canonical" href="${canonical(route)}">
    <meta property="og:title" content="${title}">
    <meta property="og:description" content="${page.description}">
    <meta property="og:type" content="website">
    <meta property="og:url" content="${canonical(route)}">
    <meta property="og:image" content="https://stellune.app/atlas/${page.image ?? 'moon'}.webp">` + (sky ? '\n    ' + prefetch() : '');
  const content = sky ? page.body : header(route) + (route ? `<main class="page">${page.body}</main>` : page.body);
  return template.replace('<!--metadata-->', meta).replace('<!--content-->', rebase(content + search));
}
