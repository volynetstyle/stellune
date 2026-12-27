// What the info panel says about an object: one line per kind of fact.
import {
  designations,
  distance,
  gaia,
  isStar,
  magnitude,
  objectName,
  objectType,
  planets,
  position,
  record,
  shape,
  variable,
  type Catalog,
  type ObjectId,
} from '../../astro/catalog.ts';
import { MAS } from '../../astro/gaia.ts';
import type { Sky } from '../../astro/sky.ts';
import { starFrom } from '../../physics/photosphere.ts';

const LY_PER_PC = 3.26156;
const fmt = (x: number, digits: number) => Number(x.toPrecision(digits)).toLocaleString('en');
const period = (days: number) => (days ? Number(days.toPrecision(5)).toLocaleString('en') + ' d' : undefined);

/** Its type, region and magnitude; its other designations; distance, motion, colour, extent; Gaia; its planets. */
export function describe(c: Catalog, id: ObjectId, sky?: Sky, region?: string): string[] {
  const m = magnitude(c, id, sky);
  const name = objectName(c, id);
  const lines = [
    [objectType(c, id), region, m !== undefined ? 'mag ' + m.toFixed(2) : ''].filter(Boolean).join(' · '),
    designations(c, id)
      .filter((d) => d !== name)
      .join(' · '),
  ];
  const star = isStar(c, id),
    r = record(c, id),
    g = gaia(c, id),
    fixed = position(c, id) !== undefined;
  const parallax = r?.[6] ?? 0,
    motion = r ? Math.hypot(r[3]!, r[4]!, r[5]!) / MAS : 0;
  const facts: string[] = [];
  const pc = distance(c, id);
  if (parallax > 0) {
    const d = (1000 * MAS) / parallax;
    facts.push('≈ ' + fmt(d * LY_PER_PC, 4) + ' ly');
    if (m !== undefined) facts.push('Mᵥ ' + (m - 5 * Math.log10(d / 10)).toFixed(2));
  } else if (pc) facts.push('≈ ' + fmt(pc * LY_PER_PC, 4) + ' ly');
  if (fixed && (parallax > 0 || star || g)) facts.push(motion >= 0.05 ? motion.toFixed(1) + ' mas/yr' : '');
  if (r?.[8]) facts.push('≈ ' + Math.round(r[8] / 10) * 10 + ' K');
  if (r?.[8]) {
    // From its light and temperature, as it is drawn (src/physics/photosphere.ts).
    const { angularRadius, radius } = starFrom(r[7]!, r[8], parallax);
    facts.push('disc ≈ ' + fmt((2 * angularRadius) / MAS, 2) + ' mas');
    if (parallax > 0) facts.push('≈ ' + fmt(radius, 2) + ' R☉');
  }
  if (star && variable(c, id)) facts.push('variable');
  const s = shape(c, id);
  if (s)
    facts.push(
      fmt(s.major, 3) + '′' + (s.minor !== s.major ? ' × ' + fmt(s.minor, 3) + '′' : ''),
      s.pa !== undefined ? 'PA ' + s.pa + '°' : '',
    );
  lines.push(facts.filter(Boolean).join(' · '));
  if (g)
    lines.push(
      [
        'Gaia DR4',
        'G ' + g.g.toFixed(2),
        Number.isFinite(g.colour) ? 'BP−RP ' + g.colour.toFixed(2) : '',
        Number.isFinite(g.velocity) ? 'RV ' + g.velocity.toFixed(1) + ' km/s' : '',
      ]
        .filter(Boolean)
        .join(' · '),
    );
  for (const [planet, days] of planets(c, id)) lines.push(planet + (days && period(days) ? ' · ' + period(days) : ''));
  return lines.filter(Boolean);
}
