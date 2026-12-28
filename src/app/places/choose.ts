// The ways to a place: from the device, by name, and forgetting it. Each begins with the reader's own press of a button.
import { batch, peek, read, set, signal } from 'reflex-quant';
import { CLEAR_SKY, type AtmosphereSettings } from '../../physics/atmosphere.ts';
import { live, named, state } from '../state/settings.ts';
import { remember, sameSpot, START, type Named } from './places.ts';
import { airAt, FINE, heightAt, knownAir, onGrid, type KnownAir } from './sources.ts';

/** What the panel says of the way to a place. */
export const placeNote = signal(
  'Your location is rounded to about 1 km as soon as it is known. Open-Meteo and NASA POWER are asked for the height of the ground and the air there.',
);
export const seeking = signal(false);

const HOUR = 3_600_000;
/** The last place's, for an hour: the services renew theirs no more often. */
let last: { key: string; at: number; air: Promise<KnownAir> } | undefined;
export function airOf(place: { latitude: number; longitude: number; height: number }): Promise<KnownAir> {
  const key = [place.latitude, place.longitude, place.height].join();
  if (last?.key !== key || Date.now() - last.at > HOUR) {
    const own = (last = { key, at: Date.now(), air: knownAir(place) });
    // A failure is not kept.
    own.air.catch(() => {
      if (last === own) last = undefined;
    });
  }
  return last.air;
}

/** Remembers where we stand and its air, if the place has a name: one typed in as numbers is not a choice yet. */
export function rememberHere() {
  const { site } = state.place,
    chosen = [peek(named), START].find((place) => place && sameSpot(place, site));
  if (!chosen) return;
  const { name, located } = chosen,
    place: Named = { ...site, name, located };
  const { pressure, temperature, aerosolDepth, ozone } = state.place.atmosphere;
  const on = peek(live);
  remember({ place, live: on, air: on ? { pressure, temperature, aerosolDepth, ozone } : undefined });
}

/** The place is waited for this long, ms, to come with its own air and be computed once. */
const TOGETHER = 2500;
async function goTo(place: Named) {
  const { latitude, longitude, height } = place,
    site = { latitude, longitude, height };
  let air: AtmosphereSettings | undefined;
  const asked = airOf(site).then(
    (known) => void (air = airAt(known, site, state.utcMs).settings),
    () => {},
  );
  await Promise.race([asked, new Promise((resolve) => setTimeout(resolve, TOGETHER))]);
  batch(() => {
    set(named, place);
    state.place.site = site;
    set(live, true);
    if (air) state.place.atmosphere = air;
  });
  rememberHere();
}

/** One way at a time. */
async function seek(way: () => Promise<string>) {
  if (peek(seeking)) return;
  set(seeking, true);
  try {
    set(placeNote, await way());
  } catch (error) {
    set(placeNote, (error as Error).message);
  } finally {
    set(seeking, false);
  }
}

const REFUSED: Record<number, string> = {
  1: 'The browser may not tell this page where you are. Allow it in the site settings, or search by name.',
  2: 'The device does not know where it is. Search by name instead.',
  3: 'The device took too long to find itself. Try again, or search by name.',
};
/** The device's own position, about a kilometre wide from the moment it is known. */
const position = () =>
  new Promise<{ latitude: number; longitude: number }>((resolve, reject) => {
    if (!isSecureContext || !('geolocation' in navigator))
      return reject(new Error('This browser gives a location only to secure pages (https).'));
    navigator.geolocation.getCurrentPosition(
      ({ coords }) =>
        resolve({ latitude: onGrid(coords.latitude, FINE), longitude: onGrid(coords.longitude, FINE) }),
      ({ code }) => reject(new Error(REFUSED[code] ?? REFUSED[2])),
      { enableHighAccuracy: false, timeout: 20_000, maximumAge: 600_000 },
    );
  });
export const locate = () =>
  seek(async () => {
    set(placeNote, 'Finding your location…');
    const at = await position();
    const height = await heightAt(at.latitude, at.longitude).catch(() => undefined);
    await goTo({ ...at, height: height ?? 0, name: 'My location', located: true });
    return height === undefined
      ? 'The height of the ground could not be read. Set it below.'
      : 'Your location, to about 1 km. This device remembers it. A shared link rounds it to about 11 km.';
  });
export const visit = (place: Named) =>
  seek(async () => {
    set(placeNote, '');
    await goTo(place);
    return '';
  });

export function forget() {
  remember(undefined);
  batch(() => {
    set(named, undefined);
    set(live, false);
    state.place.atmosphere = CLEAR_SKY;
  });
  set(placeNote, 'Forgotten. The next visit begins in Kyiv.');
}
/** Whether there is a place to forget. */
export const known = () => !!read(named);
