// The pages of the calendar, the eclipses, the stars and the constellations: what src/site/almanac.ts found, told in tables,
// each row with a link to that very sky.
import {
  CONSTELLATIONS,
  DAY,
  ECLIPSE_YEARS,
  eclipses,
  fullMoons,
  pairs,
  phases,
  PLANETS,
  placeFor,
  planetEvents,
  seasons,
  showers,
  sight,
  STARS,
  SUPERMOON_KM,
  YEARS,
  type Eclipse,
  type Planet,
  type PlanetEvent,
} from './almanac.ts';
import { sceneLink } from './catalog.ts';
import { icon } from './icons.ts';

export interface Page {
  title: string;
  /** In the path above the pages below it, where the title is too long. */
  name?: string;
  description: string;
  body: string;
  image?: string;
}

export const intro = (tag: string, title: string) =>
  `<div class="eyebrow">${icon('star')} ${tag}</div><h1>${title}</h1>`;

const MONTHS = 'January,February,March,April,May,June,July,August,September,October,November,December'.split(',');
const minute = (ms: number) => new Date(Math.round(ms / 60_000) * 60_000);
const day = (ms: number) => `${minute(ms).getUTCDate()} ${MONTHS[minute(ms).getUTCMonth()]!}`;
const date = (ms: number) => `${day(ms)} ${minute(ms).getUTCFullYear()}`;
const clock = (ms: number) => minute(ms).toISOString().slice(11, 16);
const stamp = (ms: number) => minute(ms).toISOString().slice(0, 16) + 'Z';
const time = (ms: number, text: string) => `<time datetime="${stamp(ms)}">${text}</time>`;
const thousands = (x: number) => Math.round(x).toLocaleString('en-US');
const signed = (x: number, digits = 1) =>
  x
    .toFixed(digits)
    .replace(/^-(?=0\.?0*$)/, '')
    .replace('-', '−');
const list = (words: readonly string[]) =>
  words.length < 2 ? (words[0] ?? '') : words.slice(0, -1).join(', ') + ' and ' + words.at(-1)!;
const degrees = (latitude: number, longitude: number) =>
  `${Math.abs(latitude).toFixed(0)}° ${latitude < 0 ? 'S' : 'N'}, ${Math.abs(longitude).toFixed(0)}° ${longitude < 0 ? 'W' : 'E'}`;

const view = (query: string, label: string) => `<a class="view" href="${sceneLink(query)}">${label}</a>`;
const from = (latitude: number, longitude: number) => `lat=${latitude.toFixed(2)}&lon=${longitude.toFixed(2)}`;

function table(caption: string, head: readonly string[], rows: readonly (readonly string[])[]) {
  return `<div class="table"><table><caption>${caption}</caption>
    <thead><tr>${head.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead>
    <tbody>${rows
      .map(
        ([first, ...rest]) =>
          `<tr><th scope="row">${first!}</th>${rest.map((c) => `<td${!c.includes('<') && c.length > 24 ? ' class="long"' : ''}>${c}</td>`).join('')}</tr>`,
      )
      .join('\n    ')}</tbody></table></div>`;
}
const HOW = `<p class="note">Computed by Stellune from JPL’s DE440s ephemeris. Times are UTC, so the date where you live may be a day earlier or later.</p>`;

// ---------------------------------------------------------------- eclipses

/** Where each eclipse of the Sun is seen, or for the wide ones where its path goes. */
const PATHS: Record<string, string> = {
  '2026-02-17': 'Antarctica',
  '2026-08-12': 'Greenland, Iceland and Spain',
  '2027-02-06': 'Chile, Argentina and the coast of West Africa',
  '2027-08-02': 'southern Spain, Morocco, Algeria, Tunisia, Libya, Egypt, Saudi Arabia, Yemen and Somalia',
  '2028-01-26': 'Ecuador, Peru, Brazil, Suriname, Portugal and Spain',
  '2028-07-22': 'Australia and New Zealand',
  '2029-01-14': 'North and Central America',
  '2029-06-12': 'the Arctic, Scandinavia, Alaska and northern Canada',
  '2029-07-11': 'southern Chile and Argentina',
  '2029-12-05': 'Antarctica and the south of Chile and Argentina',
  '2030-06-01': 'Algeria, Tunisia, Greece, Turkey, Russia, Kazakhstan, China and Japan',
  '2030-11-25': 'Namibia, Botswana, South Africa and Australia',
  '2031-05-21': 'Angola, Zambia, DR Congo, Tanzania, India, Sri Lanka, Malaysia and Indonesia',
  '2031-11-14': 'the Pacific Ocean and Panama',
  '2032-05-09': 'the South Atlantic Ocean',
  '2032-11-03': 'Asia',
  '2033-03-30': 'the far east of Russia and Alaska',
  '2033-09-23': 'the south of South America and Antarctica',
  '2034-03-20': 'Nigeria, Cameroon, Chad, Sudan, Egypt, Saudi Arabia, Iran, Afghanistan, Pakistan, India and China',
  '2034-09-12': 'Chile, Bolivia, Argentina, Paraguay and Brazil',
  '2035-03-09': 'New Zealand and the Pacific Ocean',
  '2035-09-02': 'China, North Korea, Japan and the Pacific Ocean',
};
export const ECLIPSES = eclipses(...ECLIPSE_YEARS);
const kind = (e: Eclipse) => `${e.type} ${e.of === 'sun' ? 'solar' : 'lunar'} eclipse`;
const title = (text: string) => text[0]!.toUpperCase() + text.slice(1);
export const pathOf = (e: Eclipse) => PATHS[new Date(e.at).toISOString().slice(0, 10)];
function seeIt(of: Planet | 'Moon', at: number, fov: number) {
  const { latitude, longitude } = placeFor(of, at);
  return view(`t=${stamp(at)}&look=${of.toLowerCase()}&fov=${fov}&${from(latitude, longitude)}`, 'See it');
}
/** The planetarium does not darken the sky under an eclipsed Sun (README.md, Known limitations), nor does it have the red light in
 *  the depth of the Earth's shadow: the one would be all glare, the other a black disc. */
const eclipseView = (e: Eclipse) => (e.of === 'moon' && e.type !== 'total' ? seeIt('Moon', e.at, 2) : '');
const moonView = (at: number) =>
  ECLIPSES.some((e) => e.of === 'moon' && e.type === 'total' && Math.abs(e.at - at) < DAY / 8) ? '' : seeIt('Moon', at, 1.2);
const planetView = (e: PlanetEvent) => seeIt(e.planet, e.at, e.event === 'opposition' ? 8 : 30);
const eclipseTable = (caption: string, some: readonly Eclipse[]) =>
  table(
    caption,
    [
      'Date',
      'Greatest, UTC',
      some[0]!.of === 'sun' ? 'Seen from' : 'Moon overhead at',
      'Covered',
      ...(some[0]!.of === 'moon' ? ['Planetarium'] : []),
    ],
    some.map((e) => [
      time(e.at, date(e.at)),
      `${title(e.type)} <small>${clock(e.at)}</small>`,
      e.of === 'sun' ? title(pathOf(e)!) : degrees(e.latitude, e.longitude),
      e.type === 'penumbral' ? 'Outer shadow only' : `${Math.min(100, Math.floor(e.magnitude * 100))} %`,
      ...(e.of === 'moon' ? [eclipseView(e)] : []),
    ]),
  );

function eclipsePage(): Page {
  const [first, last] = ECLIPSE_YEARS,
    sun = ECLIPSES.filter((e) => e.of === 'sun'),
    moon = ECLIPSES.filter((e) => e.of === 'moon'),
    total = sun.filter((e) => e.type === 'total');
  return {
    title: `Solar and lunar eclipses ${first}–${last}: dates, times and places`,
    name: 'Eclipses',
    description: `Every solar and lunar eclipse from ${first} to ${last} with its date, time and where to see it. For each solar one the countries that see it, for each lunar one where the Moon is overhead.`,
    image: 'sun',
    body: `<article class="wide">${intro('<a href="/calendar/">Calendar</a>', 'Eclipses')}
    <p>From ${first} to ${last} the Moon passes in front of the Sun ${sun.length} times and through the shadow of the Earth ${moon.length} times. The solar eclipses on ${list(total.map((e) => date(e.at)))} are total.</p>
    <h2>Solar eclipses</h2>
    <p>The countries are those that the path of a total or annular eclipse crosses. Far more places around it see a part of the Sun covered. Never look at the Sun without a filter made for it: only while a total eclipse is total is the eye safe without one.</p>
    ${eclipseTable(`Solar eclipses ${first}–${last}`, sun)}
    <h2>Lunar eclipses</h2>
    <p>A lunar eclipse is seen wherever the Moon is above the horizon at that time, and needs no filter. In a total one the Moon turns a dim copper red, lit only by sunlight that has passed through the air around the Earth. A penumbral one is hard to notice at all.</p>
    ${eclipseTable(`Lunar eclipses ${first}–${last}`, moon)}
    ${HOW}
    <p class="note">“Covered” is the part of the diameter in shadow where the eclipse is greatest.</p></article>`,
  };
}

// ---------------------------------------------------------------- a year

const PHASE_NAMES = ['New Moon', 'First quarter', 'Full Moon', 'Last quarter'];
function moonPage(year: number): Page {
  const start = Date.UTC(year, 0),
    all = phases(start, Date.UTC(year + 1, 0)),
    full = fullMoons(year),
    near = full.filter((m) => m.names.includes('supermoon'));
  // A row for each lunation; the first and the last may lack some of their phases.
  const rows: string[][] = [];
  for (const p of all) {
    if (!rows.length || p.phase === 0) rows.push(['–', '–', '–', '–']);
    rows.at(-1)![p.phase] = time(p.at, `${day(p.at).replace(/( \w{3}).*/, '$1')} <small>${clock(p.at)}</small>`);
  }
  return {
    title: `Moon phases ${year}: full Moon and new Moon dates`,
    name: `Moon phases ${year}`,
    description: `Dates and times of every new Moon, first quarter, full Moon and last quarter in ${year}, with the names of the full Moons and the supermoons.`,
    image: 'moon',
    body: `<article class="wide">${intro(`<a href="/calendar/${year}/">Calendar ${year}</a>`, `Moon phases ${year}`)}
    <p>There are ${full.length} full Moons in ${year}. The first is on ${day(full[0]!.at)} and the last on ${day(full.at(-1)!.at)}. ${
      near.length
        ? `${near.length > 1 ? 'Those' : 'That'} on ${list(near.map((m) => day(m.at)))} ${near.length > 1 ? 'are supermoons' : 'is a supermoon'}, nearer than ${thousands(SUPERMOON_KM)} km.`
        : `None of them is nearer than ${thousands(SUPERMOON_KM)} km, the limit for a supermoon here.`
    }</p>
    ${table(`Phases of the Moon in ${year}, UTC`, PHASE_NAMES, rows)}
    <h2>Full Moons and their names</h2>
    <p>The names come from North American almanacs. The Harvest Moon is the full Moon nearest to the September equinox, and the Hunter’s Moon follows it. A Blue Moon is the second full Moon of a month.</p>
    ${table(
      `Full Moons of ${year}`,
      ['Date', 'Time, UTC', 'Name', 'Distance', 'Planetarium'],
      full.map((m) => [
        time(m.at, day(m.at)),
        clock(m.at),
        m.names.join(', '),
        thousands(m.distance) + '&nbsp;km',
        moonView(m.at),
      ]),
    )}
    ${HOW}
    <p class="note">Why the Moon has phases: <a href="/learn/moon-phases/">Reading the phases of the Moon</a>. When it goes dark: <a href="/eclipses/">Eclipses</a>.</p></article>`,
  };
}

function hours({ elongation: e }: { elongation: number }, planet: Planet) {
  const away = Math.abs(e);
  if (away < (planet === 'Venus' ? 10 : 15)) return 'Near the Sun';
  if (away > 150) return 'All night';
  if (away > 90) return e > 0 ? 'Evening, past midnight' : 'Late night';
  return e > 0 ? 'Evening' : 'Before dawn';
}
const told = (e: PlanetEvent) =>
  e.event === 'opposition'
    ? `${e.planet} at opposition, up all night`
    : `${e.planet} farthest from the Sun in the sky, ${Math.abs(e.elongation).toFixed(0)}° away, ${e.elongation > 0 ? 'in the evening' : 'before dawn'}`;

function planetsPage(year: number): Page {
  const bright = PLANETS.slice(0, 5),
    events = planetEvents(year),
    close = pairs(year);
  return {
    title: `Planets in ${year}: which are visible, when and where`,
    name: `Planets in ${year}`,
    description: `Month by month, when Mercury, Venus, Mars, Jupiter and Saturn can be seen in ${year}, in the evening or before dawn, and in which constellation.`,
    image: 'jupiter',
    body: `<article class="wide">${intro(`<a href="/calendar/${year}/">Calendar ${year}</a>`, `Planets in ${year}`)}
    <p>Five planets are bright enough for the unaided eye. The table says when to look for each in the middle of every month, which constellation it is in and its magnitude: the lower the number, the brighter.</p>
    ${table(
      `The bright planets in ${year}`,
      ['Month', ...bright],
      MONTHS.map((month, m) => [
        month,
        ...bright.map((planet) => {
          const s = sight(planet, Date.UTC(year, m, 15));
          return `${hours(s, planet)} <small>${s.constellation} · ${signed(s.magnitude)}</small>`;
        }),
      ]),
    )}
    <h2>Best dates</h2>
    <p>At opposition a planet stands opposite the Sun: it rises at sunset, is up all night and is about as near and bright as it gets that year. Mercury and Venus never do that. They are easiest to see when they are farthest from the Sun in the sky.</p>
    ${table(
      `Oppositions and greatest elongations in ${year}`,
      ['Date', 'Planet', 'Constellation', 'Magnitude', 'Planetarium'],
      events.map((e) => [
        time(e.at, day(e.at)),
        told(e),
        e.constellation,
        signed(e.magnitude),
        planetView(e),
      ]),
    )}
    ${
      close.length
        ? `<h2>Planets close together</h2>${table(
            `Pairs of bright planets within 1.5° in ${year}`,
            ['Date', 'Planets', 'Apart', 'When'],
            close.map((p) => [
              time(p.at, day(p.at)),
              list(p.planets),
              p.apart.toFixed(1) + '°',
              p.elongation > 0 ? 'Evening' : 'Before dawn',
            ]),
          )}`
        : ''
    }
    ${HOW}</article>`,
  };
}

function yearPage(year: number): Page {
  const dark = (lit: number) => (lit < 0.25 ? 'a dark sky' : lit < 0.6 ? 'some moonlight' : 'a bright Moon in the way');
  const own = ECLIPSES.filter((e) => new Date(e.at).getUTCFullYear() === year),
    fall = showers(year);
  const events: { at: number; what: string; link?: string }[] = [
    ...own.map((e) => ({
      at: e.at,
      what: title(kind(e)) + (e.of === 'sun' ? `: ${pathOf(e)!}` : ''),
      link: eclipseView(e),
    })),
    ...seasons(year).map((s) => ({ at: s.at, what: title(s.name) })),
    ...fullMoons(year).map((m) => ({
      at: m.at,
      what: `Full Moon: ${m.names.join(', ')}`,
      link: moonView(m.at),
    })),
    ...fall.map((s) => ({ at: s.at, what: `${s.name} meteor shower at its peak, with ${dark(s.moon)}` })),
    ...planetEvents(year).map((e) => ({
      at: e.at,
      what: told(e),
      link: planetView(e),
    })),
    ...pairs(year).map((p) => ({ at: p.at, what: `${list(p.planets)} ${p.apart.toFixed(1)}° apart` })),
  ].sort((a, b) => a.at - b.at);
  const best = fall.filter((s) => s.rate >= 50 && s.moon < 0.25).map((s) => s.name);
  return {
    title: `Astronomy calendar ${year}: eclipses, meteor showers, planets`,
    name: `Calendar ${year}`,
    description: `The night sky in ${year}, date by date: eclipses, full Moons, meteor showers, oppositions of the planets and the seasons. Most open in the planetarium.`,
    image: 'saturn',
    body: `<article class="wide">${intro('<a href="/calendar/">Calendar</a>', `The sky in ${year}`)}
    <p>In ${year} there ${own.length === 1 ? 'is one eclipse' : `are ${own.length} eclipses`}: ${list(own.map((e) => `${/^[ae]/.test(e.type) ? 'an' : 'a'} ${kind(e)} on ${day(e.at)}`))}. ${
      best.length
        ? `The Moon leaves a dark sky for the ${list(best)}.`
        : 'The Moon lights the sky for all the great meteor showers.'
    }</p>
    <ul class="ways"><li><a href="/calendar/${year}/moon/">Moon phases ${year}</a></li><li><a href="/calendar/${year}/planets/">Planets in ${year}</a></li><li><a href="/eclipses/">All eclipses to ${ECLIPSE_YEARS[1]}</a></li></ul>
    ${table(
      `Events of ${year}`,
      ['Date', 'Time, UTC', 'Event', 'Planetarium'],
      events.map((e) => [time(e.at, day(e.at)), clock(e.at), e.what, e.link ?? '']),
    )}
    <h2>Meteor showers</h2>
    <p>The rate is what one person would count in an hour under a perfect sky with the radiant overhead. Expect fewer. Look after midnight, away from lights, and give your eyes twenty minutes.</p>
    ${table(
      `Meteor showers of ${year}`,
      ['Shower', 'Peak', 'Meteors an hour', 'Moon lit'],
      fall.map((s) => [s.name, time(s.at, day(s.at)), `up to ${s.rate}`, `${Math.round(s.moon * 100)} %`]),
    )}
    ${HOW}
    <p class="note">Peaks and rates of the showers follow the <a href="https://www.imo.net/">International Meteor Organization</a>.</p></article>`,
  };
}

function calendarPage(): Page {
  return {
    title: 'Astronomy calendar: Moon phases, planets and eclipses',
    name: 'Calendar',
    description:
      'What to see in the night sky, year by year: Moon phases, visible planets, meteor showers and eclipses, computed from the JPL ephemeris.',
    image: 'moon',
    body: `<article class="wide">${intro('What to see and when', 'Calendar of the sky')}
    <p>Every date here is computed from the same ephemeris that moves the planets in the planetarium, and most lead straight to that moment in the sky.</p>
    ${YEARS.map(
      (year) => `<h2>${year}</h2><ul class="ways"><li><a href="/calendar/${year}/">Events of ${year}</a></li>
      <li><a href="/calendar/${year}/moon/">Moon phases ${year}</a></li><li><a href="/calendar/${year}/planets/">Planets in ${year}</a></li></ul>`,
    ).join('\n    ')}
    <h2>At any time</h2><ul class="ways"><li><a href="/eclipses/">Eclipses ${ECLIPSE_YEARS[0]}–${ECLIPSE_YEARS[1]}</a></li>
    <li><a href="/constellations/">The 88 constellations</a></li><li><a href="/stars/">The brightest stars</a></li></ul></article>`,
  };
}

// ---------------------------------------------------------------- the stars

const fixedView = (name: string, fov: number, at: { at: number; latitude: number; longitude: number }) =>
  view(`t=${stamp(at.at)}&look=${encodeURIComponent(name)}&fov=${fov}&${from(at.latitude, at.longitude)}`, 'See it');
const HYG = `<p class="note">Stars: HYG v3.8 by David Nash (<a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>); these tables are under the same licence.</p>`;

function starsPage(): Page {
  const [first, second, third] = STARS;
  return {
    title: `The ${STARS.length} brightest stars in the night sky`,
    name: 'Brightest stars',
    description: `The ${STARS.length} brightest stars with their magnitude, distance and constellation, and the month when each is highest in the evening. Find each in the online planetarium.`,
    image: 'm42',
    body: `<article class="wide">${intro('Field guide', 'The brightest stars')}
    <p>${first!.name} in ${first!.constellation} is the brightest star of the night, followed by ${second!.name} and ${third!.name}. The magnitude runs backwards: the lower it is, the brighter the star. Venus and Jupiter outshine every star here, and so may Mars.</p>
    ${table(
      `The ${STARS.length} brightest stars`,
      ['Star', 'Designation', 'Constellation', 'Magnitude', 'Light years', 'Best evenings', 'Planetarium'],
      STARS.map((s) => [
        s.name,
        s.designation,
        s.constellation,
        signed(s.magnitude, 2),
        s.lightYears === undefined
          ? '–'
          : s.lightYears < 100
            ? s.lightYears.toFixed(1)
            : 'about ' + thousands(Number(s.lightYears.toPrecision(2))),
        s.month,
        fixedView(s.name, 40, s.view),
      ]),
    )}
    <p class="note">“Best evenings” is the month when the star stands highest at nine in the evening. The members of a double star are listed apart.</p>
    ${HYG}</article>`,
  };
}

function latitudes(from: number, to: number) {
  const side = (x: number) => (x ? `${Math.abs(x)}° ${x < 0 ? 'S' : 'N'}` : 'the equator');
  if (from <= -90 && to >= 90) return 'Everywhere';
  if (from <= -90) return `South of ${side(to)}`;
  if (to >= 90) return `North of ${side(from)}`;
  return `${side(from)} to ${side(to)}`;
}
function constellationsPage(): Page {
  const richest = CONSTELLATIONS.reduce((a, b) => (b.stars > a.stars ? b : a));
  return {
    title: 'The 88 constellations: list, brightest stars and when to see them',
    name: 'Constellations',
    description:
      'All 88 constellations with their abbreviation, brightest star, the month they are highest in the evening and the latitudes that see them. Find each on the live sky map.',
    image: 'm42',
    body: `<article class="wide">${intro('Field guide', 'The 88 constellations')}
    <p>In 1922 the International Astronomical Union settled on 88 constellations, and their borders cover the whole sky: every star belongs to exactly one. ${richest.name} has the most stars that the eye can see, ${richest.stars} of them. The table says in which month each stands highest at nine in the evening and between which latitudes all of it rises. Serpens, the snake, is in two parts, its head and its tail, and has a row for each.</p>
    ${table(
      'The constellations in alphabetical order',
      [
        'Constellation',
        'Short',
        'Genitive',
        'Brightest star',
        'Stars by eye',
        'Best evenings',
        'All of it seen from',
        'Planetarium',
      ],
      CONSTELLATIONS.map((c) => [
        c.name,
        c.abbreviation,
        c.genitive,
        `${c.brightest.name} <small>${signed(c.brightest.magnitude)}</small>`,
        String(c.stars),
        c.month,
        latitudes(c.from, c.to),
        fixedView(c.name, 60, c.view),
      ]),
    )}
    <p class="note">“Stars by eye” counts those down to magnitude 6, which takes a dark sky.</p>
    ${HYG}</article>`,
  };
}

export const guide: readonly (readonly [string, Page])[] = [
  ['calendar', calendarPage()],
  ...YEARS.flatMap((year) => [
    [`calendar/${year}`, yearPage(year)] as const,
    [`calendar/${year}/moon`, moonPage(year)] as const,
    [`calendar/${year}/planets`, planetsPage(year)] as const,
  ]),
  ['eclipses', eclipsePage()],
  ['stars', starsPage()],
  ['constellations', constellationsPage()],
];

/** What the page of an object in the atlas says of when to see it. */
export function whenToSee(id: string): string {
  const year = YEARS.at(-2)!,
    planet = PLANETS.find((p) => p.toLowerCase() === id),
    today = Math.floor(Date.now() / DAY) * DAY;
  if (id === 'moon') return `When it is full or new: <a href="/calendar/${year}/moon/">Moon phases ${year}</a>.`;
  if (id === 'sun') return `When the Moon covers it: <a href="/eclipses/">eclipses to ${ECLIPSE_YEARS[1]}</a>.`;
  if (id === 'm31' || id === 'm42') {
    const c = CONSTELLATIONS.find((c) => c.name === (id === 'm31' ? 'Andromeda' : 'Orion'))!;
    return `Highest in the evening in ${c.month}, like <a href="/constellations/">its constellation</a>.`;
  }
  if (!planet) return '';
  const next = YEARS.flatMap(planetEvents)
    .filter((e) => e.planet === planet && e.at > today)
    .slice(0, 2);
  return `${next.length ? `Best around ${list(next.map((e) => date(e.at)))}, when it is up all night. ` : ''}Month by month: <a href="/calendar/${year}/planets/">planets in ${year}</a>.`;
}
