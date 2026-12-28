// One source for URL defaults, interactive commands and the dev harness.
// Only discrete UI choices are signals. The simulation owns the continuous clock and camera.
import { batch, computed, peek, read, set, signal, update } from 'reflex-quant';
import type { Site } from '../../astro/earth.ts';
import { DEG } from '../../astro/vec.ts';
import { EXPLORED } from '../../explored.ts';
import { CLEAR_SKY, type AtmosphereSettings } from '../../physics/atmosphere.ts';
import { observerFrom } from '../../render/display.ts';
import { MAX_FOV, MIN_FOV, STAR_FOV, type View } from '../../render/projection.ts';
import type { Options, Place } from '../../render/state.ts';
import { remembered, sameSpot, START, type Named } from '../places/places.ts';
import { nautical, Zone } from '../places/zone.ts';
import { landscapeFor, landscapeNamed, type LandscapeId } from '../places/landscapes.ts';

export const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
export const query = new URLSearchParams(location.search);
export const num = (key: string, fallback: number, min = -Infinity, max = Infinity, q = query) => {
  const raw = q.get(key)?.trim();
  const value = raw ? Number(raw) : NaN;
  return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
};
export const flag = (key: string, fallback: boolean, q = query) => (q.has(key) ? q.get(key) !== '0' : fallback);
const requestedTime = query.get('t');
export const explore = location.pathname.startsWith(import.meta.env.BASE_URL + 'explore');
const initialTime = requestedTime ? Date.parse(requestedTime) : explore ? Date.parse(EXPLORED) : Date.now();

export function viewFrom(q: URLSearchParams): View {
  return {
    azimuth: (num('az', 180, -Infinity, Infinity, q) % 360) * DEG,
    elevation: num('el', 20, -90, 90, q) * DEG,
    fov: num('fov', 70, q.has('look') ? STAR_FOV : MIN_FOV, MAX_FOV, q) * DEG,
  };
}

export function switches(q: URLSearchParams) {
  return {
    terrain: flag('terrain', true, q),
    milkyWay: flag('milkyway', true, q),
    refraction: flag('refraction', true, q),
    glare: flag('glare', true, q),
    mesopic: flag('mesopic', false, q),
    chromatic: flag('chromatic', true, q),
    eye: flag('eye', false, q),
    observer: observerFrom(q),
    ...(import.meta.env.DEV ? { geometry: flag('geometry', false, q) } : {}),
  };
}

const rate = signal(num('rate', explore ? 0 : 1));
const labels = signal(flag('labels', true));
const land = signal<LandscapeId | 'auto'>(landscapeNamed(query.get('land')) ?? 'auto');
// A link to a scene says where it is seen from, or is one of the site's own, over Kyiv. Else it is the reader's place.
const own = remembered(),
  home = ['lat', 'lon', 'h', 't'].some((key) => query.has(key)) || explore ? undefined : own;
const first = home?.place ?? START;
const site = signal<Site>({
  latitude: num('lat', first.latitude, -90, 90),
  longitude: num('lon', first.longitude, -180, 180),
  height: num('h', first.height, -430, 8850),
});
const airAsked = ['aod', 'ozone', 'p', 'temp'].some((key) => query.has(key));
/** A mountain above the haze has more of it below than any place at sea level. */
const DEEPEST = 1000;
const atmosphere = signal<AtmosphereSettings>({
  ...CLEAR_SKY,
  ...(airAsked || !home?.live ? undefined : home.air),
  ...(airAsked
    ? {
        aerosolDepth: num('aod', CLEAR_SKY.aerosolDepth, 0, DEEPEST),
        ozone: num('ozone', CLEAR_SKY.ozone, 0, 600),
        pressure: 100 * num('p', CLEAR_SKY.pressure / 100, 850, 1100),
        temperature: num('temp', CLEAR_SKY.temperature, 200, 330),
      }
    : undefined),
});
/** The place chosen by name or found by the device. The site can have moved on from it by hand. */
export const named = signal<Named | undefined>(own?.place);
export const placeName = computed(() => {
  const at = read(site),
    place = read(named);
  if (place && sameSpot(place, at)) return place.name;
  return sameSpot(START, at) ? START.name : 'Custom';
});
/** Whether the air is that of the place and the time (src/app/runtime/liveAir.ts), or set by hand. Services are asked for
 *  it, so a link alone cannot turn it on: ?real=1 keeps it through a reload for a reader who has it. */
export const live = signal(
  !!own?.live && (home ? !airAsked : query.get('real') === '1' && sameSpot(own.place, read(site))),
);
/** The clock of the place. Another place brings its own (src/app/input/controls.ts). */
const zone = signal(sameSpot(START, read(site)) ? new Zone(START.zone) : nautical(read(site).longitude));
const options = signal<Options>({
  ...switches(query),
  seeing: num('seeing', 2, 0, 5),
  // Optics asked for hold at every field.
  adaptive: !query.has('seeing') && !query.has('psf'),
  instrument: num('psf', 0, 0, 5),
  darkSkyLimit: 6.5,
  milkyWayScale: 1,
});

/** Equal numbers are one object: a signal compares by identity, and an equal place would be computed all over again. */
const same = <T extends object>(value: T, ...known: T[]) =>
  known.find((k) => Object.entries(value).every(([key, x]) => Object.is(x, k[key as keyof T]))) ?? value;

export const state = {
  utcMs: Number.isFinite(initialTime) ? initialTime : Date.now(),
  view: viewFrom(query),
  get rate() {
    return read(rate);
  },
  set rate(value: number) {
    set(rate, value);
  },
  get zone() {
    return read(zone);
  },
  set zone(value: Zone) {
    set(zone, value);
  },
  get options() {
    return read(options);
  },
  set options(value: Options) {
    set(options, value);
  },
  get labels() {
    return read(labels);
  },
  set labels(value: boolean) {
    set(labels, value);
  },
  get land() {
    return read(land);
  },
  set land(value: LandscapeId | 'auto') {
    set(land, value);
  },
  place: {
    get site() {
      return read(site);
    },
    set site(value: Site) {
      set(site, same(value, peek(site), peek(standing).site));
    },
    eyeHeight: 1.7,
    get atmosphere() {
      return read(atmosphere);
    },
    set atmosphere(value: AtmosphereSettings) {
      set(atmosphere, same(value, peek(atmosphere), peek(standing).atmosphere));
    },
  } as Place,
  dut1: num('dut1', 0),
  xp: num('xp', 0),
  yp: num('yp', 0),
};

/** Where the sky on screen is seen from, whole. state.place is what is asked for, and becomes this once it is ready
 *  (src/app/runtime/move.ts). What belongs to the sky shown reads this one. */
export const standing = signal<Place>({ ...state.place });

/** The second the panels show; the clock moves it (src/app/input/controls.ts). */
export const second = signal(Math.floor(state.utcMs / 1000));
/** Grows with every jump of the time, as against its running on. */
export const jumps = signal(0);
export const jumpTime = (utcMs: number) =>
  batch(() => {
    state.utcMs = utcMs;
    set(second, Math.floor(utcMs / 1000));
    update(jumps, (n) => n + 1);
  });

/** Its site: other air over the same ground changes nothing that depends on this alone. */
export const ground = computed(() => read(standing).site);
export const region = computed(() => {
  const { latitude, longitude } = read(ground);
  return landscapeFor(latitude, longitude);
});
export const landscapeId = computed(() => (state.land === 'auto' ? read(region) : state.land));
