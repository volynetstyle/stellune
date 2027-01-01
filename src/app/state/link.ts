// The scene on screen as an address: the inverse of src/app/state/settings.ts.
import { peek } from 'reflex-quant';
import { DEG } from '../../astro/vec.ts';
import { CLEAR_SKY } from '../../physics/atmosphere.ts';
import { sameSpot } from '../places/places.ts';
import { COARSE, onGrid } from '../places/sources.ts';
import { pack } from './compact.ts';
import { live as realAir, named, query, state } from './settings.ts';

/** The query of the scene. `live` keeps a clock that shows the present live, instead of fixing this moment. */
export function sceneQuery(live = false): URLSearchParams {
  // What the page was opened with stays, such as the observer's calibration, except the target it looked at once.
  const q = new URLSearchParams(query);
  q.delete('look');
  const { view, place, options } = state;
  if (live && state.rate === 1 && Math.abs(state.utcMs - Date.now()) < 5000) q.delete('t');
  else q.set('t', new Date(state.utcMs).toISOString());
  q.set('rate', String(state.rate));
  // A thousandth of the field is about a pixel.
  const fov = view.fov / DEG,
    digits = Math.max(2, Math.ceil(4 - Math.log10(fov)));
  const angle = (value: number) => String(Number((value / DEG).toFixed(digits)));
  q.set('az', angle(((view.azimuth % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)));
  q.set('el', angle(view.elevation));
  q.set('fov', String(Number(fov.toPrecision(6))));
  const { latitude, longitude } = place.site,
    home = peek(named);
  // A link for others does not say where the reader lives.
  const about = !live && !!home?.located && sameSpot(home, place.site);
  q.set('lat', String(about ? onGrid(latitude, COARSE) : latitude));
  q.set('lon', String(about ? onGrid(longitude, COARSE) : longitude));
  q.set('h', String(place.site.height));
  q.set('aod', String(place.atmosphere.aerosolDepth));
  q.set('ozone', String(place.atmosphere.ozone));
  if (live && peek(realAir)) q.set('real', '1');
  else q.delete('real');
  const { pressure, temperature } = place.atmosphere;
  if (pressure === CLEAR_SKY.pressure) q.delete('p');
  else q.set('p', String(pressure / 100));
  if (temperature === CLEAR_SKY.temperature) q.delete('temp');
  else q.set('temp', String(temperature));
  if (state.land === 'auto') q.delete('land');
  else q.set('land', state.land);
  // Not in the short code, whose format is fixed: it stays beside it.
  if (options.oneExposure) q.set('photo', '1');
  else q.delete('photo');
  const switches = {
    terrain: options.terrain,
    milkyway: options.milkyWay,
    refraction: options.refraction,
    glare: options.glare,
    mesopic: options.mesopic,
    chromatic: options.chromatic,
    eye: options.eye,
    labels: state.labels,
  };
  for (const [key, on] of Object.entries(switches)) q.set(key, on ? '1' : '0');
  return q;
}

export const sceneAddress = (live?: boolean) =>
  `${location.origin}${import.meta.env.BASE_URL}sky/?${pack(sceneQuery(live))}`;
