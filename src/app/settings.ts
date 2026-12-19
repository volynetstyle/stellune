// One source for URL defaults, interactive commands and the dev harness.
// Only discrete UI choices are signals. The simulation owns the continuous clock and camera.
import { batch, computed, peek, read, set, signal } from 'reflex-quant';
import type { Site } from '../astro/earth.ts';
import { DEG } from '../astro/vec.ts';
import { CLEAR_SKY, type AtmosphereSettings } from '../physics/atmosphere.ts';
import { observerFrom } from '../render/display.ts';
import type { View } from '../render/projection.ts';
import type { Options, Place } from '../render/state.ts';
import { landscapeFor, landscapeNamed, type LandscapeId } from './landscapes.ts';

export const PRESETS: (Site & { name: string })[] = [
  { name: 'Kyiv', latitude: 50.4501, longitude: 30.5234, height: 179 },
  { name: 'Lviv', latitude: 49.8397, longitude: 24.0297, height: 296 },
  { name: 'Greenwich', latitude: 51.4769, longitude: 0, height: 46 },
  { name: 'Teide', latitude: 28.3006, longitude: -16.5106, height: 2390 },
  { name: 'Atacama', latitude: -24.6272, longitude: -70.4042, height: 2635 },
  { name: 'Sydney', latitude: -33.8688, longitude: 151.2093, height: 58 },
  { name: 'Tromsø', latitude: 69.6492, longitude: 18.9553, height: 10 },
  { name: 'Quito', latitude: -0.1807, longitude: -78.4678, height: 2850 },
];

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
const initialTime = requestedTime
  ? Date.parse(requestedTime)
  : explore
    ? Date.parse('2026-08-12T21:30:00Z')
    : Date.now();

export const MIN_FOV = 0.002;
export const MAX_FOV = 180;
/** The deepest field on a star. Its place is worked out in Float64, which no other object's is (src/render/starDiscs.ts). */
export const STAR_FOV = 1e-9;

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
const site = signal<Site>({
  latitude: num('lat', PRESETS[0]!.latitude, -90, 90),
  longitude: num('lon', PRESETS[0]!.longitude, -180, 180),
  height: num('h', PRESETS[0]!.height, -400, 8000),
});
const atmosphere = signal<AtmosphereSettings>({
  ...CLEAR_SKY,
  aerosolDepth: num('aod', CLEAR_SKY.aerosolDepth, 0, 0.6),
  ozone: num('ozone', CLEAR_SKY.ozone, 0, 450),
});
const options = signal<Options>({ ...switches(query), seeing: num('seeing', 2, 0, 5),
  // Optics asked for hold at every field.
  adaptive: !query.has('seeing') && !query.has('psf'), instrument: num('psf', 0, 0, 5), darkSkyLimit: 6.5, milkyWayScale: 1 });

export const state = {
  utcMs: Number.isFinite(initialTime) ? initialTime : Date.now(),
  view: viewFrom(query),
  get rate() {
    return read(rate);
  },
  set rate(value: number) {
    set(rate, value);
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
      set(site, value);
    },
    eyeHeight: 1.7,
    get atmosphere() {
      return read(atmosphere);
    },
    set atmosphere(value: AtmosphereSettings) {
      set(atmosphere, value);
    },
  } as Place,
  dut1: num('dut1', 0),
  xp: num('xp', 0),
  yp: num('yp', 0),
};

/** The second the panels show; the clock moves it (src/app/controls.ts). */
export const second = signal(Math.floor(state.utcMs / 1000));
/** Grows with every jump of the time, as against its running on. */
export const jumps = signal(0);
export const jumpTime = (utcMs: number) => batch(() => {
  state.utcMs = utcMs;
  set(second, Math.floor(utcMs / 1000));
  set(jumps, peek(jumps) + 1);
});

export const region = computed(() => landscapeFor(state.place.site.latitude, state.place.site.longitude));
export const landscapeId = computed(() => (state.land === 'auto' ? read(region) : state.land));
