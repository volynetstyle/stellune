// The ways to a place: from the device, by name, and forgetting it. Each begins with the reader's own press of a button.
import { batch, peek, read, set, signal } from 'reflex-quant';
import { CLEAR_SKY, type AtmosphereSettings } from '../../physics/atmosphere.ts';
import { meet, permit, permitted } from '../../services/ask.ts';
import { AEROSOL, GROUND, OZONE, WEATHER, type Found } from '../../services/services.ts';
import { forgetAir } from '../runtime/keptAir.ts';
import { live, named, state } from '../state/settings.ts';
import { onForgotten, remember, sameSpot, START, type Named } from './places.ts';
import { airAt, FINE, heightAt, knownAir, onGrid, placesNamed } from './sources.ts';

/** What the panel says of the way to a place. */
export const placeNote = signal(
  'Your location is rounded to about 1 km as soon as it is known. Open-Meteo and NASA POWER are asked for the height of the ground and the air there.',
);
export const seeking = signal(false);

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

const FORGOTTEN = 'Forgotten. The next visit begins in Kyiv.';
/** The place is waited for this long, ms, to come with its own air and be computed once. */
const TOGETHER = 2500;
async function goTo(place: Named) {
  const { latitude, longitude, height } = place,
    site = { latitude, longitude, height };
  let air: AtmosphereSettings | undefined;
  const asked = knownAir(site).then(
    (known) => void (air = airAt(known, site, state.utcMs).settings),
    () => {},
  );
  await Promise.race([asked, new Promise((resolve) => setTimeout(resolve, TOGETHER))]);
  // It was to be forgotten meanwhile, here or in another tab.
  if (!permitted()) throw new Error(FORGOTTEN);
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
  permit(true);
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
      ({ coords }) => resolve({ latitude: onGrid(coords.latitude, FINE), longitude: onGrid(coords.longitude, FINE) }),
      ({ code }) => reject(new Error(REFUSED[code] ?? REFUSED[2])),
      { enableHighAccuracy: false, timeout: 20_000, maximumAge: 600_000 },
    );
  });
export const locate = () =>
  seek(async () => {
    set(placeNote, 'Finding your location…');
    meet(GROUND, WEATHER, AEROSOL, OZONE);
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

/** Places of a name. The reader asks by pressing Enter. */
export function search(name: string, signal: AbortSignal): Promise<readonly Found[]> {
  permit(true);
  return placesNamed(name, signal);
}

export function forget() {
  permit(false);
  // The sky that was computed there.
  void forgetAir();
  remember(undefined);
  batch(() => {
    set(named, undefined);
    set(live, false);
    state.place.atmosphere = CLEAR_SKY;
  });
  set(placeNote, FORGOTTEN);
}
// What another tab was told to forget, this one would otherwise write down again within the hour.
export const followOtherTabs = () =>
  onForgotten(() => {
    if (peek(named)) forget();
  });
/** Whether there is a place to forget. */
export const known = () => !!read(named);
