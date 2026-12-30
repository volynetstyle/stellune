// Where the surface that a planet is drawn with comes from, for its card. Clouds drift, so those of another day are a
// likeness of the planet and the card says of which day they are.
import { PLANETS } from '../../astro/bodies.ts';
import { PLANET_MAPS } from '../../physics/planetMapData.ts';

export function surfaceOf(title: string): string | undefined {
  const planet = PLANETS.find((p) => p.name === title.toLowerCase()),
    map = planet && PLANET_MAPS[planet.name];
  if (!map) return undefined;
  const day =
    map.taken &&
    new Date(map.taken + 'T00:00:00Z').toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    });
  return `${day ? `Clouds as of ${day}` : 'Surface'}: ${map.credit}`;
}
