import { describe, expect, it } from 'vitest';
import {
  CONSTELLATIONS,
  eclipses,
  fullMoons,
  heights,
  pairs,
  phases,
  planetEvents,
  seasons,
  showers,
  STARS,
  YEARS,
} from '../src/site/almanac.ts';
import { pathOf } from '../src/site/guide.ts';
import { objects } from '../src/site/catalog.ts';
import { render, routes } from '../src/site/pages.ts';

const MINUTE = 60_000;
/** Within so many minutes of a published time. */
const near = (at: number, published: string, minutes: number) =>
  expect(Math.abs(at - Date.parse(published)) / MINUTE, `${new Date(at).toISOString()} for ${published}`).toBeLessThan(
    minutes,
  );

describe('the almanac of the pages against published ones', () => {
  it('has the phases of the Moon to the minute (USNO)', () => {
    const all = phases(Date.UTC(2026, 0), Date.UTC(2026, 3));
    for (const [phase, published] of [
      [2, '2026-01-03T10:03Z'],
      [0, '2026-01-18T19:52Z'],
      [2, '2026-02-01T22:09Z'],
      [0, '2026-02-17T12:01Z'],
      [2, '2026-03-03T11:38Z'],
    ] as const) {
      const at = Date.parse(published);
      const found = all
        .filter((p) => p.phase === phase)
        .reduce((a, b) => (Math.abs(b.at - at) < Math.abs(a.at - at) ? b : a));
      near(found.at, published, 1.5);
    }
    // Four phases to a lunation, one after another.
    all.forEach((p, i) => i && expect(p.phase).toBe((all[i - 1]!.phase + 1) % 4));
  });

  it('has the seasons (USNO)', () => {
    const found = seasons(2026);
    ['2026-03-20T14:46Z', '2026-06-21T08:25Z', '2026-09-23T00:05Z', '2026-12-21T20:50Z'].forEach((published, i) =>
      near(found[i]!.at, published, 1.5),
    );
  });

  it('has every eclipse from 2026 to 2032 with its type (NASA, Espenak & Meeus)', () => {
    // NASA's are in TD, some 70 s ahead of UTC.
    const published = {
      sun: `2026-02-17T12:12 annular
        2026-08-12T17:46 total
        2027-02-06T15:59 annular
        2027-08-02T10:06 total
        2028-01-26T15:08 annular
        2028-07-22T02:55 total
        2029-01-14T17:13 partial
        2029-06-12T04:05 partial
        2029-07-11T15:36 partial
        2029-12-05T15:03 partial
        2030-06-01T06:28 annular
        2030-11-25T06:50 total
        2031-05-21T07:15 annular
        2031-11-14T21:06 hybrid
        2032-05-09T13:25 annular
        2032-11-03T05:33 partial`,
      moon: `2026-03-03T11:33 total
        2026-08-28T04:13 partial
        2027-02-20T23:13 penumbral
        2027-08-17T07:14 penumbral
        2028-01-12T04:13 partial
        2028-07-06T18:20 partial
        2028-12-31T16:52 total
        2029-06-26T03:22 total
        2029-12-20T22:42 total
        2030-06-15T18:33 partial
        2030-12-09T22:28 penumbral
        2031-05-07T03:51 penumbral
        2031-06-05T11:44 penumbral
        2031-10-30T07:45 penumbral
        2032-04-25T15:13 total
        2032-10-18T19:02 total`,
    };
    const all = eclipses(2026, 2032);
    for (const of of ['sun', 'moon'] as const) {
      // The Moon only brushes the outer shadow on 18 July 2027, by 0.3 % of its diameter or not at all.
      const found = all.filter((e) => e.of === of && !new Date(e.at).toISOString().startsWith('2027-07-18'));
      const lines = published[of].split('\n').map((line) => line.trim().split(' '));
      expect(found.map((e) => new Date(e.at).toISOString().slice(0, 10) + ' ' + e.type)).toEqual(
        lines.map(([at, type]) => at!.slice(0, 10) + ' ' + type!),
      );
      found.forEach((e, i) => near(e.at, lines[i]![0] + 'Z', 4));
    }
  });

  it('puts the greatest total eclipse of 2027 over Luxor', () => {
    const e = eclipses(2027, 2027).find((e) => e.type === 'total')!;
    expect(e.latitude).toBeCloseTo(25.5, 0);
    expect(e.longitude).toBeCloseTo(33.2, 0);
    expect(e.magnitude).toBeCloseTo(1.079, 2);
  });

  it('tells for every eclipse of the Sun where it is seen', () => {
    for (const e of eclipses(2026, 2035).filter((e) => e.of === 'sun'))
      expect(pathOf(e), new Date(e.at).toISOString()).toBeTruthy();
  });

  it('has the oppositions and elongations', () => {
    const all = [...planetEvents(2026), ...planetEvents(2027)];
    for (const [planet, published] of [
      ['Jupiter', '2026-01-10'],
      ['Saturn', '2026-10-04'],
      ['Neptune', '2026-09-26'],
      ['Uranus', '2026-11-25'],
      ['Venus', '2026-08-15'],
      ['Mars', '2027-02-19'],
      ['Jupiter', '2027-02-11'],
    ] as const) {
      const at = Date.parse(published + 'T12:00Z');
      expect(
        all.some((e) => e.planet === planet && Math.abs(e.at - at) < 1.1 * 24 * 60 * MINUTE),
        `${planet} ${published}: ${all
          .filter((e) => e.planet === planet)
          .map((e) => new Date(e.at).toISOString())
          .join(', ')}`,
      ).toBe(true);
    }
    const venus = all.find((e) => e.planet === 'Venus')!;
    expect(venus.elongation).toBeCloseTo(45.9, 0);
    // Mars opposite the Sun in 2027 is in Leo.
    expect(all.find((e) => e.planet === 'Mars')!.constellation).toBe('Leo');
    // Venus and Jupiter on 9 June 2026 are 1.6° apart, too far for the list; Venus and Neptune are not of the bright.
    for (const p of pairs(2026)) expect(p.apart).toBeLessThan(1.5);
  });

  it('names the full Moons', () => {
    const moons = fullMoons(2026).map((m) => [new Date(m.at).toISOString().slice(5, 10), m.names[0]]);
    expect(moons).toContainEqual(['01-03', 'Wolf Moon']);
    expect(moons).toContainEqual(['05-31', 'Blue Moon']);
    expect(moons).toContainEqual(['09-26', 'Harvest Moon']);
    expect(moons).toContainEqual(['10-26', 'Hunter’s Moon']);
    expect(moons).toHaveLength(13);
  });

  it('has the showers in their nights', () => {
    const found = new Map(showers(2026).map((s) => [s.name, new Date(s.at).toISOString().slice(5, 10)]));
    expect(['08-12', '08-13']).toContain(found.get('Perseids'));
    expect(['12-13', '12-14']).toContain(found.get('Geminids'));
    expect(['01-03', '01-04']).toContain(found.get('Quadrantids'));
    // The new Moon of the total eclipse leaves the Perseids of 2026 in the dark.
    expect(showers(2026).find((s) => s.name === 'Perseids')!.moon).toBeLessThan(0.03);
  });

  it('knows the stars and the constellations', () => {
    expect(STARS.slice(0, 2).map((s) => s.name)).toEqual(['Sirius', 'Canopus']);
    expect(STARS.map((s) => s.name).join()).not.toMatch(/GJ|HD|HIP/);
    expect(STARS[0]!.lightYears).toBeCloseTo(8.6, 1);
    expect(STARS.find((s) => s.name === 'Vega')).toMatchObject({ constellation: 'Lyra', month: 'August' });
    // Serpens is in two parts.
    expect(CONSTELLATIONS).toHaveLength(89);
    expect(new Set(CONSTELLATIONS.map((c) => c.abbreviation)).size).toBe(88);
    for (const c of CONSTELLATIONS) {
      expect(c.genitive, c.name).toBeTruthy();
      expect(c.stars, c.name).toBeGreaterThan(0);
      expect(c.from, c.name).toBeLessThan(c.to);
    }
    // Its border lies along a parallel of 1875, just north of the star.
    expect(STARS.find((s) => s.name === 'Peacock')!.constellation).toBe('Pavo');
    // A letter names the constellation that the star is in.
    for (const s of STARS)
      expect(CONSTELLATIONS.find((c) => c.name.startsWith(s.constellation))!.abbreviation, s.name).toBe(
        s.designation.split(' ')[1],
      );
    const orion = CONSTELLATIONS.find((c) => c.name === 'Orion')!;
    expect(orion).toMatchObject({ genitive: 'Orionis', month: 'January', brightest: { name: 'Rigel' } });
    expect(CONSTELLATIONS.find((c) => c.name === 'Ursa Minor')).toMatchObject({ to: 90 });
  });
});

describe('a page as a search engine reads it', () => {
  const html = new Map(routes.map((route) => [route, render('<!--metadata--><!--content-->', route, ['assets/x.js'])]));
  const only = (route: string, pattern: RegExp) => {
    const found = [...html.get(route)!.matchAll(pattern)];
    expect(found, `${route}: ${pattern}`).toHaveLength(1);
    return found[0]![1]!;
  };
  it.each(routes)('/%s', (route) => {
    const title = only(route, /<title>([^<]+)<\/title>/g),
      description = only(route, /<meta name="description" content="([^"]+)">/g);
    expect(title.length).toBeLessThan(90);
    expect(description.length).toBeGreaterThan(70);
    expect(description.length).toBeLessThan(260);
    only(route, /<h1[ >](.*?)<\/h1>/g);
    const data = JSON.parse(only(route, /<script type="application\/ld\+json">(.*?)<\/script>/g)) as {
      '@graph': { '@type': string }[];
    };
    expect(data['@graph'].map((x) => x['@type'])).toContain('WebSite');
    expect(html.get(route)).not.toMatch(/undefined|NaN|Infinity|Invalid Date/);
  });
  it('has its own title and description', () => {
    for (const pattern of [/<title>([^<]+)/, /name="description" content="([^"]+)/])
      expect(new Set([...html.values()].map((text) => pattern.exec(text)![1])).size).toBe(routes.length);
  });
  it('is one step from every other, and leads only to what there is', () => {
    const known = new Set([...routes.map((r) => (r ? `/${r}/` : '/')), '/data/licenses.json']);
    const linked = new Set<string>();
    for (const [route, text] of html)
      for (const [, href] of text.matchAll(/<a [^>]*href="(\/[^"]*)"/g)) {
        const path = href!.replace(/[?#].*/, '');
        expect(known, `${route} leads to ${href}`).toContain(path);
        linked.add(path);
      }
    for (const route of routes) expect(linked).toContain(route ? `/${route}/` : '/');
  });
  it('leads to no eclipse that the planetarium cannot show', () => {
    const text = html.get('eclipses')!;
    expect(text).not.toMatch(/look=sun/);
    expect(text).toMatch(/look=moon/);
    // Total: 3 March 2026 and 31 December 2028, both in the lists of full Moons too.
    for (const page of html.values()) expect(page).not.toMatch(/t=(2026-03-03|2028-12-31)[^"]*look=moon/);
  });
  it('leads to the Moon and the planets where they are up in the dark', () => {
    let links = 0;
    for (const [route, page] of html)
      if (/^(calendar|eclipses)/.test(route))
        for (const [, t, look, lat, lon] of page.matchAll(
          /\?t=([^&"]+)&amp;look=(\w+)&amp;fov=[^&]+&amp;lat=([^&]+)&amp;lon=([^&]+)/g,
        )) {
          const name = (look![0]!.toUpperCase() + look!.slice(1)) as Parameters<typeof heights>[0],
            { body, sun } = heights(name, Date.parse(decodeURIComponent(t!)))(Number(lat), Number(lon));
          expect(sun, `${route} ${look} ${t}`).toBeLessThan(-7);
          expect(body, `${route} ${look} ${t}`).toBeGreaterThan(name === 'Mercury' ? 5 : 20);
          links++;
        }
    expect(links).toBe(
      [...html]
        .filter(([route]) => /^(calendar|eclipses)/.test(route))
        .flatMap(([, page]) => page.match(/class="view"/g) ?? []).length,
    );
    expect(links).toBeGreaterThan(100);
  });
  it('has the years to come', () => {
    expect(YEARS).toContain(new Date().getUTCFullYear() + 1);
    expect(objects.every((o) => routes.includes('objects/' + o.id))).toBe(true);
  });
});
