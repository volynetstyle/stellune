// Where the sky is seen from until the reader chooses a place, and the place that the browser remembers after that.
// `Europe/Kiev` is the spelling that every browser knows.
import type { Site } from '../../astro/earth.ts';
import { keep, kept } from '../../storage.ts';

export interface Named extends Site {
  readonly name: string;
  /** Found by the device: its coordinates are rounded once more before they are shared. */
  readonly located?: boolean;
}
export const START: Named & { zone: string } = {
  name: 'Kyiv',
  latitude: 50.4501,
  longitude: 30.5234,
  height: 179,
  zone: 'Europe/Kiev',
};
export const sameSpot = (a: Site, b: Site) => a.latitude === b.latitude && a.longitude === b.longitude;

/** What of the air is measured (src/physics/measuredAir.ts), as it was last. */
export interface RememberedAir {
  readonly pressure: number;
  readonly temperature: number;
  readonly aerosolDepth: number;
  readonly ozone: number;
}
export interface Remembered {
  readonly place: Named;
  /** Real air, and the last that was read. */
  readonly live: boolean;
  readonly air?: RememberedAir;
}

const KEY = 'stellune-place';
const LIMITS = {
  latitude: [-90, 90],
  longitude: [-180, 180],
  height: [-430, 8850],
  pressure: [85_000, 110_000],
  temperature: [200, 330],
  aerosolDepth: [0, 1000],
  ozone: [60, 600],
} as const;
/** Those numbers of an object, or undefined if one is missing or cannot be. */
function numbers<K extends keyof typeof LIMITS>(of: unknown, ...keys: K[]): Record<K, number> | undefined {
  const from = Object(of) as Record<K, unknown>;
  const whole = keys.every((key) => {
    const x = from[key],
      [low, high] = LIMITS[key];
    return typeof x === 'number' && x >= low && x <= high;
  });
  return whole ? (Object.fromEntries(keys.map((key) => [key, from[key]])) as Record<K, number>) : undefined;
}

/** It never leaves the device. Storage is anyone's to write, so it is read as such. */
export function remembered(text = kept('localStorage', KEY)): Remembered | undefined {
  try {
    const { place, live, air } = Object(JSON.parse(text ?? 'null')) as Record<string, unknown>,
      site = numbers(place, 'latitude', 'longitude', 'height'),
      { name, located } = Object(place) as Partial<Named>;
    if (!site || typeof name !== 'string') return undefined;
    return {
      place: { ...site, name: name.slice(0, 80), located: located === true },
      live: live === true,
      air: numbers(air, 'pressure', 'temperature', 'aerosolDepth', 'ozone'),
    };
  } catch {
    return undefined;
  }
}
/** Another tab has forgotten it. */
export const onForgotten = (then: () => void) =>
  addEventListener('storage', ({ key, newValue }) => {
    if ((key === KEY && newValue === null) || key === null) then();
  });
/** Undefined forgets it. */
export const remember = (what: Remembered | undefined) => keep('localStorage', KEY, what ? JSON.stringify(what) : null);
