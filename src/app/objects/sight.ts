// Whether an object can be seen with the naked eye now, in words. As the stars of the image are drawn (points.wgsl):
// its light after the air against the least that a dark-adapted eye makes out on the sky behind it (Crumey 2014). The
// sky's own light comes from the sky map, so the day, the twilight, the moonlight and the haze are all in it. Clouds and
// the lights of a city are not: the card says so.
import { CIE_Y } from '../../physics/spectralData.ts';

/** Luminous efficacy, lm/W, and a V = 0 source in each band, W m⁻² nm⁻¹ (points.wgsl V0_LUX). */
const KM = 683,
  V0_IRRADIANCE = 3.631e-11;
/** The sky that `darkSkyLimit` is given for, cd/m². */
const DARK_SKY = 2e-4;

/** Crumey (2014) eq. 34: the least light of a point, lux, on a background, cd/m² (thresholdLux in points.wgsl). */
export function thresholdLux(background: number) {
  const b = Math.max(1e-5, background),
    root = Math.sqrt(b),
    quarter = Math.sqrt(root);
  const t =
    Math.sqrt(Math.max(0, 5.949e-8 * root - 2.389e-7 * root * quarter + 2.459e-7 * b)) +
    4.12e-4 * quarter -
    4.225e-4 * root;
  return t * t;
}

/** The light of a spectrum, W m⁻² nm⁻¹ in each band, that the air lets through, lux. */
export const luxOf = (spectrum: (band: number) => number, through: (band: number) => number) =>
  KM * CIE_Y.reduce((sum, y, band) => sum + y * spectrum(band) * through(band), 0);
/** The same of a magnitude V. */
export const luxOfMagnitude = (v: number, through: (band: number) => number) =>
  luxOf(() => V0_IRRADIANCE * 10 ** (-0.4 * v), through);

/** What a light of `lux` puts over the sky at `degrees` from it in the eye itself, cd/m² (Stiles and Holladay). */
export const veil = (lux: number, degrees: number) => (10 * lux) / Math.max(1, degrees) ** 2;

/** By how many magnitudes a light is above the least that is seen, or below it if negative. */
export const margin = (lux: number, background: number, darkSkyLimit: number) =>
  2.5 * Math.log10(lux / thresholdLux(background)) +
  2.5 * Math.log10(thresholdLux(DARK_SKY) / luxOfMagnitude(darkSkyLimit, () => 1));

/** Skies brighter than these, cd/m², are of the day and of the twilight: moonlight alone stays under the second. */
const DAY = 100,
  TWILIGHT = 0.05;
/** The sky over a city, cd/m² (17 magnitudes to a square arcsecond), and by how much a light has to stand out in it
 *  to be found among the lamps. */
const CITY = 0.017,
  CITY_MARGIN = 1;
/** The pupil of an eye in the dark, mm: a lens gathers more light by the square of its width over this. */
const PUPIL = 7;
/** Widths of lens, mm: the largest binoculars held in the hand, and the largest telescope that many people have. */
const BINOCULARS = 50,
  TELESCOPE = 300;

export interface Sight {
  /** Its light after the air, lux. */
  lux: number;
  /** The sky behind it, cd/m². */
  background: number;
  /** The faintest star of a dark sky, V. */
  darkSkyLimit: number;
  /** Apparent elevation, degrees. */
  elevation: number;
  /** Whether it is nearer to its rise than to its set; undefined for what does neither. */
  rising: boolean | undefined;
  /** A nebula, a cluster or a galaxy, and no point. */
  diffuse: boolean;
  /** What its kind takes, where its light alone does not tell. */
  special?: Verdict;
}
/** The Einstein Cross: its images are 1.6″ apart, so it is the detail and not the light that is hard. */
export const FOUR_IMAGES: Verdict = {
  words: 'Needs a telescope',
  why: 'A large telescope and excellent observing conditions are needed to distinguish the four lensed images.',
};
/** How well it is seen, and what that takes. */
export interface Verdict {
  words: string;
  why: string;
}

/** The narrowest lens, mm, that shows a light so many magnitudes under the least that is seen. */
const lens = (under: number) => PUPIL * 10 ** (0.2 * under);
/** To the next 10 mm, or 50 of the larger ones: it is an estimate. */
const rounded = (mm: number) => (mm > 100 ? 50 * Math.ceil(mm / 50) : 10 * Math.ceil(mm / 10));

function verdict({ lux, background, darkSkyLimit, diffuse, special }: Sight): Verdict {
  const above = margin(lux, background, darkSkyLimit);
  if (above < -0.3) {
    if (background > DAY)
      return { words: 'Not visible in daylight', why: 'The daytime sky outshines it. Look again after dark.' };
    if (background > TWILIGHT)
      return {
        words: 'Not visible: the sky is too bright',
        why: 'Twilight or the Moon close by outshines it. Look again when the sky is darker.',
      };
    if (special) return special;
    const mm = lens(-above);
    if (mm <= BINOCULARS)
      return {
        words: 'Binoculars recommended',
        why: 'Too faint for the naked eye right now. Ordinary 10×50 binoculars gather enough light to show it.',
      };
    if (mm <= TELESCOPE)
      return {
        words: 'Needs a telescope',
        why: `Its light takes a telescope of about ${rounded(mm)} mm or more, a dark sky and steady air.`,
      };
    return {
      words: 'Photography only',
      why: 'Beyond the eye even at most amateur telescopes. A long exposure can record it.',
    };
  }
  const glow = diffuse ? ' Expect a pale glow without colours, not the view of a photograph.' : '';
  if (margin(lux, background + CITY, darkSkyLimit) < CITY_MARGIN)
    return {
      words: 'Needs dark skies',
      why:
        (above < 0.7
          ? 'At the very limit of the naked eye. Get away from city lights and give your eyes 20 minutes in the dark.'
          : 'The naked eye can see it, but only away from city lights.') + glow,
    };
  if (above < 4 || diffuse)
    return {
      words: 'Visible to the naked eye',
      why: 'No equipment needed. City lights make it harder to find.' + glow,
    };
  return { words: 'Bright, hard to miss', why: 'No equipment needed. It can be seen even from a city.' };
}

export function sightOf(sight: Sight): Verdict {
  const { words, why } = verdict(sight),
    { elevation, rising } = sight;
  const low =
    elevation >= 10
      ? ''
      : ' It is low, so trees and buildings may hide it' +
        (rising === undefined ? '.' : rising ? ', but it is still climbing.' : ', and it is going down.');
  return {
    words: words + (elevation >= 10 || rising === undefined ? '' : rising ? ' · still rising' : ' · setting'),
    why: `${why}${low} This assumes a clear sky.`,
  };
}

const DIRECTIONS = ['North', 'Northeast', 'East', 'Southeast', 'South', 'Southwest', 'West', 'Northwest'];
/** Up to which elevation, degrees, each is said. */
const HEIGHTS: readonly [below: number, words: string][] = [
  [5, 'on the horizon'],
  [15, 'just above the horizon'],
  [25, 'low in the sky'],
  [40, 'a third of the way up'],
  [55, 'halfway up'],
  [70, 'high in the sky'],
  [85, 'almost overhead'],
];

/** Where to look for what is above the horizon, by its azimuth from north through east and its elevation, degrees. */
export function whereToLook(azimuth: number, elevation: number) {
  const height = HEIGHTS.find(([below]) => elevation < below);
  // At the zenith no direction is of use.
  if (!height) return 'Directly overhead';
  return `${DIRECTIONS[((Math.round(azimuth / 45) % 8) + 8) % 8]!}, ${height[1]}`;
}
