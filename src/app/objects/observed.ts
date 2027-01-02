// What Stellune itself knows about an object in the sky it shows now, for the card. Nothing here is looked up: the
// reference facts are the encyclopedia's (src/app/objects/encyclopedia.ts).
import { AU_KM, C_KM_S } from '../../astro/apparent.ts';
import { bodyOf, observedBody, type Catalog, type ObjectId } from '../../astro/catalog.ts';
import type { Sky } from '../../astro/sky.ts';
import { DEG } from '../../astro/vec.ts';
import { SPREAD } from '../../physics/stationLight.ts';
import { BLUE_BAND, RED_BAND } from '../../physics/airpath.ts';

export type Fact = [label: string, value: string];

export const sameFacts = (a: readonly Fact[], b: readonly Fact[]) =>
  a.length === b.length && a.every(([label, value], i) => label === b[i]![0] && value === b[i]![1]);

// Made once: a frame writes these, and toLocaleString() with options makes a format at every call.
const whole = written(new Intl.NumberFormat('en', { maximumFractionDigits: 0 }));
const tenths = written(new Intl.NumberFormat('en', { maximumFractionDigits: 1, minimumFractionDigits: 1 }));
/** Keeps the last text: most frames ask for the same digits again. The number is one that it shows, already rounded. */
function written(format: Intl.NumberFormat) {
  let last = NaN,
    text = '';
  return (shown: number) => (shown === last ? text : (text = format.format((last = shown))));
}

export function formatDistance(km: number) {
  return km < 0.05 * AU_KM
    ? whole(Math.round(km)) + ' km'
    : `${(km / AU_KM).toFixed(3)} AU · ${tenths(Math.round(km / 1e5) / 10)} million km`;
}
export function formatLightTime(seconds: number) {
  if (seconds < 60) return seconds.toFixed(2) + ' s';
  const s = Math.round(seconds),
    h = Math.floor(s / 3600),
    m = Math.floor(s / 60) % 60;
  return h ? `${h} h ${m} min` : `${m} min ${s % 60} s`;
}
export function formatAngle(radians: number) {
  const arcsec = (radians / DEG) * 3600;
  return arcsec >= 60 ? (arcsec / 60).toFixed(1) + '′' : arcsec.toFixed(1) + '″';
}
const percent = (x: number) => (x < 0.001 ? '< 0.1 %' : (100 * x).toFixed(x < 0.1 ? 1 : 0) + ' %');

/** Distance, light time, phase and size of a body of the Solar System at the instant of the sky. */
export function bodyFacts(c: Catalog, id: ObjectId, sky: Sky): Fact[] {
  const o = observedBody(c, sky, id);
  if (!o) return [];
  const facts: Fact[] = [
    ['Distance now', formatDistance(o.distanceKm)],
    ['Light takes', formatLightTime(o.distanceKm / C_KM_S)],
    ['Apparent size', formatAngle(2 * o.angularRadius)],
  ];
  if (bodyOf(c, id) !== 'sun') facts.push(['Illuminated', (100 * o.illuminatedFraction).toFixed(1) + ' %']);
  return facts;
}

/** Of the space station. Its brightness is an estimate, and never without that word and its spread. */
export function stationFacts({ station }: Sky): Fact[] {
  if (!station) return [];
  const { direction, distanceKm, magnitude } = station,
    facts: Fact[] = [['Distance now', formatDistance(distanceKm)]];
  // Through the Earth nobody sees it, however bright it would be.
  if (direction[2] > 0)
    facts.push(['Brightness now', magnitude === undefined ? 'none, in the shadow' : estimated(magnitude)]);
  return facts;
}
export const estimated = (v: number) => `about ${v.toFixed(1).replace('-', '−')} ± ${SPREAD} mag, an estimate`;

/** Why it has the colour it has: how much of the light of a band the air at this place lets through on its way. */
export const airFact = (through: (band: number) => number): Fact => [
  'Through the air',
  `${percent(through(RED_BAND))} red · ${percent(through(BLUE_BAND))} blue`,
];
