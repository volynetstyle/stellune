// The scene on screen as an address: the inverse of src/app/state/settings.ts.
import { DEG } from '../../astro/vec.ts';
import { state } from './settings.ts';

/** The query of the scene. `live` keeps a clock that shows the present live, instead of fixing this moment. */
export function sceneQuery(live = false): URLSearchParams {
  // What the page was opened with stays, such as the observer's calibration, except the target it looked at once.
  const q = new URLSearchParams(location.search);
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
  q.set('lat', String(place.site.latitude));
  q.set('lon', String(place.site.longitude));
  q.set('h', String(place.site.height));
  q.set('aod', String(place.atmosphere.aerosolDepth));
  q.set('ozone', String(place.atmosphere.ozone));
  if (state.land === 'auto') q.delete('land');
  else q.set('land', state.land);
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

export const sceneAddress = (live?: boolean) => `${location.origin}${import.meta.env.BASE_URL}sky/?${sceneQuery(live)}`;
