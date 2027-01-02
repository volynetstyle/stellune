// Rise and set of the Sun by each rule and over the real land, for a part of the places. → JSON
import { readFileSync, writeFileSync } from 'node:fs';
import type { Place } from './plan.mts';
import {
  crossings,
  DATES,
  EYE,
  groundAt,
  height,
  LEVEL_DIP,
  MINUTE,
  noonOf,
  overLand,
  prepare,
  skyline,
  summit,
  sunAt,
  tape,
} from './lib.mts';

export interface Event {
  place: string;
  summit: boolean;
  latitude: number;
  /** Of the ground above the sea, m. */
  ground: number;
  cardHorizon: number;
  date: string;
  of: 'rise' | 'set';
  /** UTC, ms; missing where there is none. */
  card?: number;
  tape?: number;
  picture?: number;
  level?: number;
  land?: number;
  /** How fast the Sun climbs there, degrees in a minute. */
  rate?: number;
}
const [, , from, part, parts, to] = process.argv;
const places = (JSON.parse(readFileSync(from!, 'utf8')) as Place[]).filter((_, i) => i % Number(parts) === Number(part));
const events: Event[] = [];

async function measure(p: Place) {
  const { latitude, longitude } = p,
    ground = p.summit ? await summit(latitude, longitude) : await groundAt(latitude, longitude, 11),
    sun = sunAt({ latitude, longitude, height: ground });
  const bins = new Map<number, Promise<number>>();
  const land = (azimuth: number) => {
    const bin = Math.round(azimuth * 2) / 2;
    let known = bins.get(bin);
    if (!known) bins.set(bin, (known = skyline(latitude, longitude, ground + EYE, bin)));
    return known;
  };
  for (const date of DATES) {
    const noon = noonOf(date, sun.site);
    await prepare(noon);
    const card = crossings(sun, noon, sun.cardHorizon),
      picture = crossings(sun, noon, 0),
      level = crossings(sun, noon, -LEVEL_DIP),
      marks = tape(sun, noon);
    for (const end of ['rise', 'set'] as const) {
      const way = end === 'rise' ? 1 : -1,
        start = card[end],
        at = level[end];
      events.push({
        place: p.name,
        summit: p.summit,
        latitude,
        ground,
        cardHorizon: sun.cardHorizon,
        date,
        of: end,
        card: start,
        tape: marks[end],
        picture: picture[end],
        level: at,
        land: start === undefined ? undefined : await overLand(sun, land, start - way * 10 * MINUTE, way),
        rate: at === undefined ? undefined : Math.abs(height(sun, at + MINUTE) - height(sun, at - MINUTE)) / 2,
      });
    }
  }
}
// A few at a time: most of the work is waiting for heights.
const queue = [...places];
await Promise.all(
  Array.from({ length: 6 }, async () => {
    for (let p = queue.shift(); p; p = queue.shift()) await measure(p);
  }),
);
writeFileSync(to!, JSON.stringify(events));
console.log(`part ${part}: ${places.length} places, ${events.length} events`);
