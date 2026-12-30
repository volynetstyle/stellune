// What a place's atmosphere gives the renderer, apart from the GPU work: the density column (atmosphereProfile), the
// refraction table (refractionTable), the costliest computation of a start, with what its rays meet (rayMap), and the
// light of a source inside the air (sunlightTable), as plain data. A worker computes it (src/render/decode.worker.ts) while the page loads; the renderer
// rebuilds the lookups with the same code (refractionLookup), so the result is the same as on the main thread, bit for
// bit.
import { localEarthRadius, type Site } from '../astro/earth.ts';
import { toHalf } from '../render/half.ts';
import { atmosphereProfile, bandCoefficients, type AtmosphereSettings } from './atmosphere.ts';
import { rayMap, refractionLookup, refractionTable, type RefractionTable } from './refraction.ts';
import { nightSky, sightTable, type NightSky } from './sight.ts';
import { sunlightTable } from './sunlight.ts';

/** The observer's column: the Earth's radius under the site and the eye's altitude, km. */
export function placeColumn(site: Site, eyeHeight: number) {
  // At below-sea-level sites lower the atmosphere floor with the ground. The reference
  // column then starts at sea-level density, with the eye above it instead of inside Earth.
  const earthRadiusKm = localEarthRadius(site.latitude) + Math.min(0, site.height / 1000);
  const siteAltitudeKm = Math.max(0, site.height / 1000);
  return { earthRadiusKm, observerKm: siteAltitudeKm + eyeHeight / 1000 };
}

export interface PlacePhysics {
  /** Optical top of the atmosphere, km. */
  topKm: number;
  /** The profile table for the GPU (AtmosphereProfile.table). */
  table: Float32Array<ArrayBuffer>;
  /** The refraction table's samples (RefractionTable). */
  apparent: Float64Array<ArrayBuffer>;
  refraction: Float64Array<ArrayBuffer>;
  horizonApparent: number;
  /** What the rays that come to the eye meet (rayMap). */
  rays: Float32Array<ArrayBuffer>;
  /** Sunlight.depth in half floats, for the GPU. */
  sunlight: Uint16Array<ArrayBuffer>;
  sunlightDip: number;
  /** The lines of sight of the sky map (sightTable), and the night's own light along them. */
  sight: Float32Array<ArrayBuffer>;
  night: NightSky;
}

export const NO_AIR = 'The air of this place could not be computed';

/** Throws if any of it is not a number: the GPU would draw that without a word. */
export function placePhysics(site: Site, eyeHeight: number, atmosphere: AtmosphereSettings): PlacePhysics {
  const { earthRadiusKm, observerKm } = placeColumn(site, eyeHeight);
  const profile = atmosphereProfile(atmosphere);
  const r = refractionTable(atmosphere, earthRadiusKm, observerKm, profile);
  const rays = rayMap(r);
  // The eye's row counts its angles from the horizon of the height that the shaders hold, in f32.
  const eyeKm = Math.fround(earthRadiusKm + observerKm) - Math.fround(earthRadiusKm);
  const light = sunlightTable(profile, bandCoefficients(atmosphere), earthRadiusKm, eyeKm);
  const sight = sightTable(profile, earthRadiusKm, observerKm),
    night = nightSky(sight, atmosphere);
  // Only a ray that meets the ground has no refraction.
  const whole =
    Number.isFinite(profile.topKm) &&
    Number.isFinite(r.horizonApparent) &&
    Number.isFinite(light.dip) &&
    profile.table.every(Number.isFinite) &&
    light.depth.every(Number.isFinite) &&
    rays.every(Number.isFinite) &&
    sight.every(Number.isFinite) &&
    night.rows.every(Number.isFinite) &&
    r.apparent.every((e, i) => Number.isFinite(e) && (e < r.horizonApparent || Number.isFinite(r.refraction[i])));
  if (!whole) throw new RangeError(NO_AIR);
  return {
    topKm: profile.topKm,
    table: profile.table as Float32Array<ArrayBuffer>,
    apparent: r.apparent as Float64Array<ArrayBuffer>,
    refraction: r.refraction as Float64Array<ArrayBuffer>,
    horizonApparent: r.horizonApparent,
    rays,
    sunlight: Uint16Array.from(light.depth, toHalf),
    sunlightDip: light.dip,
    sight,
    night,
  };
}

export const placeRefraction = (p: PlacePhysics): RefractionTable =>
  refractionLookup(p.apparent, p.refraction, p.horizonApparent);
