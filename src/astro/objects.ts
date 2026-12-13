// One object in the sky, whichever catalogues describe it. A star that is in HYG, Gaia DR4, the Gliese catalogue and
// the NASA Exoplanet Archive is one SkyObject with all those designations, one position model, one photometry model
// and its relations; the registry (registry.ts) makes and finds them.
import { AU_KM } from './apparent.ts';
import type { PlanetName } from './bodies.ts';
import { MAS, type GaiaMeasurement } from './gaia.ts';
import { starDirection, type Sky } from './sky.ts';
import type { Vec3 } from './vec.ts';

export type Body = 'sun' | 'moon' | PlanetName;

/** Where an object is, as a function of the observed sky. */
export type Position =
  /** ICRS at J2000: unit vector, proper motion as a tangent vector (rad per Julian year), parallax (rad). */
  | { readonly kind: 'icrs'; readonly u: Vec3; readonly motion: Vec3; readonly parallax: number }
  /** A Solar System body: its place comes from the ephemeris for each instant. */
  | { readonly kind: 'body'; readonly body: Body };

/** How bright an object is. */
export type Photometry =
  /** Computed for the instant (planets from Mallama & Hilton 2018, the Sun from its distance). */
  | { readonly kind: 'body' }
  /** A catalogue V magnitude, with the colour temperature of a star and whether the GCVS lists it as variable. */
  | { readonly kind: 'catalogue'; readonly v: number; readonly temperature?: number; readonly variable?: boolean };

/** Apparent extent of a nebula, cluster or galaxy: axes in arcminutes, position angle east of north in degrees. */
export interface Morphology {
  readonly major: number;
  readonly minor: number;
  readonly pa?: number;
}

export type Layer = 'deep' | 'hosts' | 'figures' | 'lines' | 'bounds';

export interface Relation {
  /** component: another star of the same multiple system; planet: an exoplanet of this star; related: a neighbour. */
  readonly kind: 'component' | 'planet' | 'related';
  readonly name: string;
  readonly detail?: string;
  /** The related object, when it is something in the sky; fetched when its star tile is not yet loaded. */
  readonly target?: () => Promise<SkyObject | undefined>;
}

export interface SkyObject {
  /** The preferred name; a catalogue designation when it has no name. */
  name: string;
  /** Classification, e.g. "Star", "Variable star", "Globular cluster". */
  type: string;
  /** Every designation in every catalogue, the name first. Canonical keys of these identify the object. */
  readonly identities: string[];
  position: Position;
  photometry?: Photometry;
  readonly morphology?: Morphology;
  readonly relations: Relation[];
  /** The atlas layer that marks it. */
  layer?: Layer;
  /** Its id in the star survey (survey.ts), whose record the GPU draws. */
  readonly star?: number;
  /** What Gaia DR4 measured, once known. */
  gaia?: GaiaMeasurement;
  /** Distance in parsecs from a source other than the parallax (the exoplanet archive). */
  distance?: number;
}

const ZERO: Vec3 = [0, 0, 0];
/** A fixed ICRS direction: no motion, no parallax. */
export const fixed = (u: Vec3): Position => ({ kind: 'icrs', u, motion: ZERO, parallax: 0 });
/** The position of a star record (9 floats: direction, motion, parallax, V, Teff), copied out of its tile. */
export function recordPosition(r: ArrayLike<number>): Position {
  return { kind: 'icrs', u: [r[0]!, r[1]!, r[2]!], motion: [r[3]!, r[4]!, r[5]!], parallax: r[6]! };
}

/** Apparent airless ENU direction of the object in this sky. */
export function direction(sky: Sky, o: SkyObject): Vec3 {
  const p = o.position;
  if (p.kind === 'icrs') return starDirection(sky, p.u, p.motion, p.parallax);
  if (p.body === 'sun') return sky.sun.direction;
  if (p.body === 'moon') return sky.moon.direction;
  return sky.planets.find((x) => x.name === p.body)!.direction;
}

/** V of the Sun at 1 AU (Willmer 2018, ApJS 236, 47). */
const SUN_V = -26.76;
/** V magnitude of the object, at the instant of `sky` for a body; undefined when unknown. */
export function magnitude(o: SkyObject, sky?: Sky): number | undefined {
  const p = o.photometry;
  if (!p) return undefined;
  if (p.kind === 'catalogue') return p.v;
  if (!sky || o.position.kind !== 'body') return undefined;
  const body = o.position.body;
  if (body === 'sun') return SUN_V + 5 * Math.log10(sky.sun.distanceKm / AU_KM);
  if (body === 'moon') return undefined;
  return sky.planets.find((x) => x.name === body)?.magnitude;
}

const LY_PER_PC = 3.26156;
const fmt = (x: number, digits: number) => Number(x.toPrecision(digits)).toLocaleString('en');

/** What the info panel says about an object: one line per kind of fact. Relations with a target are listed apart. */
export function describe(o: SkyObject, sky?: Sky, region?: string): string[] {
  const m = magnitude(o, sky);
  const lines = [
    [o.type, region, m !== undefined ? 'mag ' + m.toFixed(2) : ''].filter(Boolean).join(' · '),
    o.identities.filter((d) => d !== o.name).join(' · '),
  ];
  const p = o.position;
  const facts: string[] = [];
  if (p.kind === 'icrs' && p.parallax > 0) {
    const pc = (1000 * MAS) / p.parallax;
    facts.push('≈ ' + fmt(pc * LY_PER_PC, 4) + ' ly');
    if (m !== undefined) facts.push('Mᵥ ' + (m - 5 * Math.log10(pc / 10)).toFixed(2));
  } else if (o.distance) facts.push('≈ ' + fmt(o.distance * LY_PER_PC, 4) + ' ly');
  if (p.kind === 'icrs' && (p.parallax > 0 || o.star !== undefined || o.gaia))
    facts.push(Math.hypot(...p.motion) / MAS >= 0.05 ? (Math.hypot(...p.motion) / MAS).toFixed(1) + ' mas/yr' : '');
  if (o.photometry?.kind === 'catalogue' && o.photometry.temperature)
    facts.push('≈ ' + Math.round(o.photometry.temperature / 10) * 10 + ' K');
  if (o.photometry?.kind === 'catalogue' && o.photometry.variable) facts.push('variable');
  const s = o.morphology;
  if (s)
    facts.push(
      fmt(s.major, 3) + '′' + (s.minor !== s.major ? ' × ' + fmt(s.minor, 3) + '′' : ''),
      s.pa !== undefined ? 'PA ' + s.pa + '°' : '',
    );
  lines.push(facts.filter(Boolean).join(' · '));
  const g = o.gaia;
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
  for (const r of o.relations)
    if (r.kind === 'planet') lines.push(r.name + (r.detail ? ' · ' + r.detail : ''));
  return lines.filter(Boolean);
}
