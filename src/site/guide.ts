// What the pages of the calendar, the eclipses, the stars and the constellations say of what src/site/almanac.ts found: the
// words, the numbers and the scenes. Runs while the site is built.
import {
  DAY,
  ECLIPSE_YEARS,
  eclipses,
  placeFor,
  sight,
  type Eclipse,
  type Planet,
  type PlanetEvent,
} from './almanac.ts';

export const MONTHS = 'January,February,March,April,May,June,July,August,September,October,November,December'.split(
  ',',
);
const minute = (ms: number) => new Date(Math.round(ms / 60_000) * 60_000);
export const day = (ms: number) => `${minute(ms).getUTCDate()} ${MONTHS[minute(ms).getUTCMonth()]!}`;
export const date = (ms: number) => `${day(ms)} ${minute(ms).getUTCFullYear()}`;
export const clock = (ms: number) => minute(ms).toISOString().slice(11, 16);
export const stamp = (ms: number) => minute(ms).toISOString().slice(0, 16) + 'Z';
export const thousands = (x: number) => Math.round(x).toLocaleString('en-US');
export const signed = (x: number, digits = 1) =>
  x
    .toFixed(digits)
    .replace(/^-(?=0\.?0*$)/, '')
    .replace('-', '−');
export const list = (words: readonly string[]) =>
  words.length < 2 ? (words[0] ?? '') : words.slice(0, -1).join(', ') + ' and ' + words.at(-1)!;
export const degrees = (latitude: number, longitude: number) =>
  `${Math.abs(latitude).toFixed(0)}° ${latitude < 0 ? 'S' : 'N'}, ${Math.abs(longitude).toFixed(0)}° ${longitude < 0 ? 'W' : 'E'}`;
export const titled = (text: string) => text[0]!.toUpperCase() + text.slice(1);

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
export const kind = (e: Eclipse) => `${e.type} ${e.of === 'sun' ? 'solar' : 'lunar'} eclipse`;
export const pathOf = (e: Eclipse) => PATHS[new Date(e.at).toISOString().slice(0, 10)];

// ---------------------------------------------------------------- scenes, or none where the planetarium has nothing to show

const from = (latitude: number, longitude: number) => `lat=${latitude.toFixed(2)}&lon=${longitude.toFixed(2)}`;
function sceneOf(of: Planet | 'Moon', at: number, fov: number) {
  const { latitude, longitude } = placeFor(of, at);
  return `t=${stamp(at)}&look=${of.toLowerCase()}&fov=${fov}&${from(latitude, longitude)}`;
}
/** The planetarium does not darken the sky under an eclipsed Sun (README.md, Known limitations), nor does it have the red light in
 *  the depth of the Earth's shadow: the one would be all glare, the other a black disc. */
export const eclipseScene = (e: Eclipse) =>
  e.of === 'moon' && e.type !== 'total' ? sceneOf('Moon', e.at, 2) : undefined;
export const moonScene = (at: number) =>
  ECLIPSES.some((e) => e.of === 'moon' && e.type === 'total' && Math.abs(e.at - at) < DAY / 8)
    ? undefined
    : sceneOf('Moon', at, 1.2);
export const planetScene = (e: PlanetEvent) => sceneOf(e.planet, e.at, e.event === 'opposition' ? 8 : 30);
export const fixedScene = (name: string, fov: number, view: { at: number; latitude: number; longitude: number }) =>
  `t=${stamp(view.at)}&look=${encodeURIComponent(name)}&fov=${fov}&${from(view.latitude, view.longitude)}`;

// ---------------------------------------------------------------- planets and constellations

export function hours({ elongation: e }: Pick<ReturnType<typeof sight>, 'elongation'>, planet: Planet) {
  const away = Math.abs(e);
  if (away < (planet === 'Venus' ? 10 : 15)) return 'Near the Sun';
  if (away > 150) return 'All night';
  if (away > 90) return e > 0 ? 'Evening, past midnight' : 'Late night';
  return e > 0 ? 'Evening' : 'Before dawn';
}
export const told = (e: PlanetEvent) =>
  e.event === 'opposition'
    ? `${e.planet} at opposition, up all night`
    : `${e.planet} farthest from the Sun in the sky, ${Math.abs(e.elongation).toFixed(0)}° away, ${e.elongation > 0 ? 'in the evening' : 'before dawn'}`;

export function latitudes(from: number, to: number) {
  const side = (x: number) => (x ? `${Math.abs(x)}° ${x < 0 ? 'S' : 'N'}` : 'the equator');
  if (from <= -90 && to >= 90) return 'Everywhere';
  if (from <= -90) return `South of ${side(to)}`;
  if (to >= 90) return `North of ${side(from)}`;
  return `${side(from)} to ${side(to)}`;
}
