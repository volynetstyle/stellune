// Whether an object can be seen with the naked eye now, in words. As the stars of the image are drawn (points.wgsl):
// its light after the air against the least that a dark-adapted eye makes out on the sky behind it (Crumey 2014). A
// nebula or a galaxy is weighed with its size, as its magnitude alone would make a star of it. The
// sky's own light comes from the sky map, so the day, the twilight, the moonlight and the haze are all in it. Clouds and
// the lights of a city are not: the card says so.
import { cross, DEG, dot, type Vec3 } from '../../astro/vec.ts';
import { CIE_Y } from '../../physics/spectralData.ts';
import { REFERENCE_PIXEL } from '../../render/display.ts';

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

/** The least contrast of a target larger than the eye sums up, and how the two limits join (C∞ and q there, §2). */
function largeContrast(b: number) {
  const x = b ** -0.25;
  return Math.sqrt(Math.max(0, 9.606e-6 * x * x - 4.112e-5 * x + 5.019e-5)) + 4.837e-3 * x - 4.884e-3;
}
const joint = (b: number) =>
  b >= 3.4 ? 1.146 - 0.0885 * Math.log10(b) : b >= 0.193 ? 0.8861 + 0.4 * Math.log10(b) : 0.6;
/** The same for a uniform patch of an area, sr: the least light of all of it, lux. A point is a patch of no area. */
export function thresholdPatchLux(area: number, background: number) {
  const b = Math.max(1e-5, background),
    q = joint(b);
  return (thresholdLux(b) ** q + (area * b * largeContrast(b)) ** q) ** (1 / q);
}

/** The light of a spectrum, W m⁻² nm⁻¹ in each band, that the air lets through, lux. */
export const luxOf = (spectrum: (band: number) => number, through: (band: number) => number) =>
  KM * CIE_Y.reduce((sum, y, band) => sum + y * spectrum(band) * through(band), 0);
/** The same of a magnitude V. */
export const luxOfMagnitude = (v: number, through: (band: number) => number) =>
  luxOf(() => V0_IRRADIANCE * 10 ** (-0.4 * v), through);

/** What a light of `lux` puts over the sky at `degrees` from it in the eye itself, cd/m² (Stiles and Holladay). */
export const veil = (lux: number, degrees: number) => (10 * lux) / Math.max(1, degrees) ** 2;

/** By how many magnitudes a light is above the least that is seen, or below it if negative; of a patch with its area, sr. */
export const margin = (lux: number, background: number, darkSkyLimit: number, area = 0) =>
  2.5 * Math.log10(lux / thresholdPatchLux(area, background)) +
  2.5 * Math.log10(thresholdLux(DARK_SKY) / luxOfMagnitude(darkSkyLimit, () => 1));

/** A nebula, a cluster or a galaxy: its light is spread over this. */
export interface Spread {
  /** The axes of its outline, radians. */
  major: number;
  minor: number;
  /** The light of its brightest star after the air, lux: a cluster is found by that as well. */
  star?: number;
}
/** Its brightness falls off outwards, and catalogues have the whole only. So it is seen if the whole is, as one even patch,
 *  or if its middle is: half of the light within 0.4 of the size. That gives what Crumey (2014, §3.1) finds from the
 *  measured profiles of M31 and M33. */
const PATCHES: readonly [light: number, area: number][] = [
  [1, 1],
  [0.5, 0.16],
];
/** `wide`: how many times wider a glass makes it, `light`: how much more of its light comes into the eye with that. */
export const spreadMargin = (
  lux: number,
  { major, minor }: Spread,
  background: number,
  limit: number,
  wide = 1,
  light = 1,
) =>
  Math.max(
    ...PATCHES.map(([part, area]) =>
      margin(lux * part * light, background, limit, (Math.PI / 4) * major * minor * area * wide ** 2),
    ),
  );
/** The field that an eyepiece shows; the light that comes through the glass; what one eye sees less than two (Crumey 2014,
 *  §3.2); and by how many magnitudes a patch has to be over the least that is seen for binoculars to be advised. */
const FIELD = 50 * DEG,
  GLASS = 0.85,
  ONE_EYE = Math.SQRT1_2,
  EASE = 0.3;
/** The margin at which a glass of a width, mm, shows a patch at a magnification. It makes a patch larger and never brighter
 *  to the area, and the sky behind it darkens with it. A patch wider than the field has no edge to be seen by. */
function through(width: number, power: number, lux: number, spread: Spread, background: number, limit: number) {
  if (spread.major * power > FIELD) return -Infinity;
  const dim = GLASS * Math.min(1, (width / power / PUPIL) ** 2);
  return spreadMargin(lux, spread, background * dim, limit, power, power ** 2 * dim);
}
/** The narrowest telescope, mm, that shows a patch at any of its magnifications. */
const telescopeFor = (lux: number, spread: Spread, background: number, limit: number) =>
  [60, 80, 100, 150, 200, 250, TELESCOPE].find((width) =>
    [7, 5, 3.5, 2.5, 1.8, 1.2].some(
      (pupil) => through(width, width / pupil, lux * ONE_EYE, spread, background, limit) >= 0,
    ),
  );

/** Skies brighter than these, cd/m², are of the day and of the twilight: moonlight alone stays under the second. */
const DAY = 100,
  TWILIGHT = 0.05;
/** The Sun lights the air until it is so far under the horizon, degrees, and nobody searches the sky so near to it. */
const DARK = -18,
  NEAR_SUN = 15;
/** Nearer to the Sun than this, degrees, the Moon shows no lit edge at all (Danjon). */
const NEW_MOON = 7;
/** By how many magnitudes a point has to be above the least that is seen, to be seen by day and under a darker sky. */
const SEEN_BY_DAY = 0.5,
  SEEN = -0.3;
/** What the tone curve takes from a point's margin on a screen of 200 cd/m², magnitudes, by log₁₀ of the sky, cd/m². The
 *  rest of what it loses there is the shrinking of the view. Read from 101 pictures, all of whose verdicts it gives
 *  (branch lab/daylight-visibility). */
const TONE: readonly [sky: number, loss: number][] = [
  [-0.3, -0.75],
  [1.2, 0.22],
  [2.1, 0.72],
  [2.5, 0.8],
  [3.1, 1.12],
  [3.45, 1.45],
];
/**
 * The widest pixel, radians, with which the picture still shows a point that the eye sees in the sky. A wide view is
 * smaller than the sky it stands for, and the light of a point thins out in it. Undefined where the eye sees nothing, and
 * under skies darker than were measured, where nothing was lost.
 */
export function widestPixel(lux: number, background: number, darkSkyLimit: number) {
  const x = Math.log10(background),
    spare = margin(lux, background, darkSkyLimit) - (background > DAY ? SEEN_BY_DAY : SEEN);
  if (x < TONE[0]![0] || spare < 0) return undefined;
  const i = Math.max(
      1,
      TONE.findIndex(([sky]) => sky >= x),
    ),
    [[x0, loss0], [x1, loss1]] = x > TONE.at(-1)![0] ? [TONE.at(-2)!, TONE.at(-1)!] : [TONE[i - 1]!, TONE[i]!];
  const loss = loss0 + (loss1 - loss0) * Math.min(1, (x - x0) / (x1 - x0));
  return REFERENCE_PIXEL * 10 ** ((spare - loss) / 5);
}
/** How many times the sky's own light the lit part of the Moon has to add to it to be seen, to be plain in the twilight,
 *  and not to look washed out by day. */
const PALE = 0.05,
  PLAIN = 0.5,
  STRONG = 3;
/** A Moon with less than this of its disc lit is a thin crescent. */
const THIN = 0.05;
/** The share of sunlight on the Moon under which an eye sees that the Earth is in the way. */
const SHADED = 0.8;
/** The sky over a city, cd/m² (17 magnitudes to a square arcsecond), and by how much a light has to stand out in it
 *  to be found among the lamps. */
const CITY = 0.017,
  CITY_MARGIN = 1;
/** The pupil of an eye in the dark, mm: a lens gathers more light by the square of its width over this. */
const PUPIL = 7;
/** Widths of lens, mm: the largest binoculars held in the hand, and the largest telescope that many people have. */
const BINOCULARS = 50,
  TELESCOPE = 300;

/** What is known of the sky and of the object in it: every word on the card follows from this. */
export type State =
  /** Not up; or up, and in the light of the Sun, the twilight or the Moon. */
  | 'below'
  | 'near the Sun'
  | 'daylight'
  | 'twilight'
  | 'moonlight'
  /** The naked eye does not see it, sees it in a dark place, with care, without trouble, at once. */
  | 'lens'
  | 'dark'
  | 'difficult'
  | 'visible'
  | 'bright'
  /** Of the Moon alone: new; in the shadow of the Earth; by day; a crescent. */
  | 'new'
  | 'shadow'
  | 'pale'
  | 'thin'
  /** The Sun, and the Sun behind the Moon. */
  | 'sun'
  | 'eclipse'
  /** Its light or its sky is not known. */
  | 'unknown';

interface Place {
  /** Apparent elevation, degrees. */
  elevation: number;
  /** Whether it is nearer to its rise than to its set; undefined for what does neither. */
  rising: boolean | undefined;
  /** The Sun: its elevation, and how far from it the object is, degrees. */
  sunElevation: number;
  sunDistance: number;
}
export interface Sight extends Place {
  /** Its light after the air, lux. */
  lux: number;
  /** The sky behind it, cd/m². */
  background: number;
  /** The faintest star of a dark sky, V. */
  darkSkyLimit: number;
  /** Of a nebula, a cluster or a galaxy. A star or a planet is a point. */
  spread?: Spread;
  /** What its kind takes, where its light alone does not tell. */
  special?: Verdict;
}
/** The Einstein Cross: its images are 1.6″ apart, so it is the detail and not the light that is hard. */
export const FOUR_IMAGES: Verdict = {
  state: 'lens',
  words: 'Needs a telescope',
  why: 'A large telescope and excellent observing conditions are needed to distinguish the four lensed images.',
};
/** How well it is seen, and what that takes. */
export interface Verdict {
  state: State;
  words: string;
  why: string;
  /** What to do about it, of what a darker sky would show: the card says when that is, once it is known (again.ts). */
  again?: string;
}

/** The narrowest lens, mm, that shows a light so many magnitudes under the least that is seen. */
const lens = (under: number) => PUPIL * 10 ** (0.2 * under);
/** To the next 10 mm, or 50 of the larger ones: it is an estimate. */
const rounded = (mm: number) => (mm > 100 ? 50 * Math.ceil(mm / 50) : 10 * Math.ceil(mm / 10));

/** By day, with the Sun beside it: whatever its light, nobody should look for it. */
const NEAR: Verdict = {
    state: 'near the Sun',
    words: 'Too close to the Sun to observe safely',
    why: 'It is up together with the Sun. Never search so near to it, least of all with binoculars or a telescope.',
  },
  DAYLIGHT: Verdict = {
    state: 'daylight',
    words: 'Hidden in the daylight glare',
    why: 'The daytime sky outshines it.',
    again: 'Look again when it is up after dark.',
  },
  LOST: Verdict = {
    state: 'twilight',
    words: 'Lost in the twilight',
    why: 'The sky still glows with sunlight and outshines it.',
    again: 'Look again when it is up in a darker sky.',
  };
const nearSun = ({ sunElevation, sunDistance }: Place) => sunElevation > -1 && sunDistance < NEAR_SUN;

function verdict(sight: Sight): Verdict {
  if (nearSun(sight)) return NEAR;
  const { lux, background, darkSkyLimit, spread, special, sunElevation } = sight,
    over = (sky: number) =>
      spread
        ? Math.max(
            spreadMargin(lux, spread, sky, darkSkyLimit),
            spread.star === undefined ? -Infinity : margin(spread.star, sky, darkSkyLimit),
          )
        : margin(lux, sky, darkSkyLimit),
    above = over(background);
  if (background > DAY)
    return above < SEEN_BY_DAY
      ? DAYLIGHT
      : {
          state: 'difficult',
          words: 'Possible by day, if you know where',
          why: 'Bright enough for the naked eye even now, but only at the exact spot. Stand where a wall hides the Sun, and never search with binoculars.',
        };
  const bright = background > TWILIGHT,
    sunlit = sunElevation > DARK;
  if (above < SEEN) {
    if (bright)
      return sunlit
        ? LOST
        : {
            state: 'moonlight',
            words: 'Lost in the moonlight',
            why: 'The Moon close by outshines it. Look again when the Moon has moved on or set.',
          };
    if (special) return special;
    const mm = !spread
      ? lens(-above)
      : through(BINOCULARS, 10, lux, spread, background, darkSkyLimit) >= EASE
        ? BINOCULARS
        : (telescopeFor(lux, spread, background, darkSkyLimit) ?? Infinity);
    if (mm <= BINOCULARS)
      return {
        state: 'lens',
        words: 'Binoculars recommended',
        why: spread
          ? 'Too faint for the naked eye right now. Ordinary 10×50 binoculars show it as a pale patch, away from city lights.'
          : 'Too faint for the naked eye right now. Ordinary 10×50 binoculars gather enough light to show it.',
      };
    if (mm <= TELESCOPE)
      return {
        state: 'lens',
        words: 'Needs a telescope',
        why: `Its light takes a telescope of about ${rounded(mm)} mm or more, a dark sky and steady air.`,
      };
    return {
      state: 'lens',
      words: 'Photography only',
      why: spread
        ? 'Its light is spread too thin for the eye, even at most amateur telescopes. A long exposure can record it.'
        : 'Beyond the eye even at most amateur telescopes. A long exposure can record it.',
    };
  }
  const glow = spread ? ' Expect a pale glow without colours, not the view of a photograph.' : '';
  if (bright && above < 1.5)
    return {
      state: 'difficult',
      words: `Difficult to spot in the ${sunlit ? 'twilight' : 'moonlight'}`,
      why: 'It hardly stands out from the bright sky behind it. A darker sky makes it easy.' + glow,
    };
  if (over(background + CITY) < CITY_MARGIN)
    return {
      state: 'dark',
      words: 'Needs dark skies',
      why:
        (above < 0.7
          ? 'At the very limit of the naked eye. Get away from city lights and give your eyes 20 minutes in the dark.'
          : 'The naked eye can see it, but only away from city lights.') + glow,
    };
  if (above < 4 || spread)
    return {
      state: 'visible',
      words: 'Visible to the naked eye',
      why: 'No equipment needed. City lights make it harder to find.' + glow,
    };
  return {
    state: 'bright',
    words: 'Bright, hard to miss',
    why: 'No equipment needed. It can be seen even from a city.',
  };
}

/** Lower than this, degrees, an object hides behind trees and houses: where it is matters more than what it is. */
export const LOW = 10;
/** Of an object that can be seen: what comes of its being low, and that no cloud is known of. */
function placed(verdict: Verdict, { elevation, rising }: Place): Verdict {
  const { state, words, why } = verdict;
  if (['near the Sun', 'daylight', 'twilight', 'moonlight', 'new'].includes(state)) return verdict;
  const isLow = elevation < LOW,
    low = isLow
      ? ' It is low, so trees and buildings may hide it' +
        (rising === undefined ? '.' : rising ? ', but it is still climbing.' : ', and it is going down.')
      : '',
    // The others are long enough for their line.
    way = ['lens', 'dark', 'visible', 'bright'].includes(state) && isLow && rising !== undefined;
  return {
    state,
    words: words + (way ? (rising ? ' · still rising' : ' · setting') : ''),
    why: `${why}${low} This assumes a clear sky.`,
  };
}
export const sightOf = (sight: Sight): Verdict => placed(verdict(sight), sight);

export interface MoonSight extends Place {
  /** Its light after the air, lux; the sky behind it, cd/m². */
  lux: number;
  background: number;
  /** Its angular radius, radians, the part of its disc that is lit, and the share of sunlight that the Earth lets by. */
  radius: number;
  illuminated: number;
  sunlight: number;
}
/** The Moon is no point: by day it is seen by how its lit part stands out from the sky over it. */
export function moonSightOf(moon: MoonSight): Verdict {
  const { lux, background, radius, illuminated, sunlight, sunDistance, sunElevation } = moon;
  if (nearSun(moon)) return NEAR;
  if (sunDistance < NEW_MOON)
    return {
      state: 'new',
      words: 'Not visible: it is a new Moon',
      why: 'Its lit side faces away from us. A thin crescent follows in a day or two.',
    };
  const contrast = lux / (Math.PI * radius ** 2 * illuminated) / background;
  if (contrast < PALE) return background > DAY ? DAYLIGHT : LOST;
  if (contrast < PLAIN && sunElevation < 0)
    return placed(
      {
        state: 'difficult',
        words: 'Difficult to spot in the twilight',
        why: 'It hardly stands out from the bright sky behind it. A darker sky makes it easy.',
      },
      moon,
    );
  if (contrast < STRONG && background > DAY && sunElevation >= 0)
    return placed(
      {
        state: 'pale',
        words: 'Pale, but visible by day',
        why: 'No equipment needed. The daytime sky washes it out, so it is easy to look past.',
      },
      moon,
    );
  if (sunlight < SHADED)
    return placed(
      {
        state: 'shadow',
        words: 'In the shadow of the Earth',
        why: 'A lunar eclipse is going on. It is safe to watch, and no equipment is needed.',
      },
      moon,
    );
  if (illuminated < THIN)
    return placed(
      {
        state: 'thin',
        words: 'A thin crescent, easy to overlook',
        why: `No equipment needed, but little of it is lit${sunElevation > DARK ? ', and the sky is not dark' : ''}.`,
      },
      moon,
    );
  return placed(
    { state: 'bright', words: 'Bright, hard to miss', why: 'No equipment needed. It can be seen even from a city.' },
    moon,
  );
}

/** Whether what is at `to` is east of the Sun about the axis of the sky, in ENU: it rises and sets after the Sun, and the
 *  Moon there is growing. The same at any place and hour. */
export const eastOfSun = (sun: Vec3, to: Vec3, latitude: number) =>
  dot(cross(sun, to), [0, Math.cos(latitude * DEG), Math.sin(latitude * DEG)]) > 0;
/** The end of the day that it belongs to: only while the Sun is on that side of the sky as well. */
export function endOfDay(sun: Vec3, to: Vec3, latitude: number): 'evening' | 'morning' | undefined {
  const east = eastOfSun(sun, to, latitude);
  return east && sun[0] < 0 ? 'evening' : !east && sun[0] > 0 ? 'morning' : undefined;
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
  return height ? `${towards(azimuth)}, ${height[1]}` : 'Directly overhead';
}
/** One of eight, by an azimuth from north through east, degrees. */
export const towards = (azimuth: number) => DIRECTIONS[((Math.round(azimuth / 45) % 8) + 8) % 8]!;
/** The same as people say it, within a sentence. */
export const inTheSky = (azimuth: number, elevation: number) =>
  elevation < 70 ? `in the ${towards(azimuth).toLowerCase()}` : 'high overhead';
