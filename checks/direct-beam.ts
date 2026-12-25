import assert from 'node:assert/strict';
import { observe, xyzv } from '../spec/observation.ts';
import { atmosphereProfile, bandCoefficients, constituentAt } from '../src/physics/atmosphere.ts';
import { placeColumn } from '../src/physics/place.ts';
import { AIR_REFRACTIVITY } from '../src/physics/spectralData.ts';
import type { Place } from '../src/render/state.ts';

const SHELLS = 6000;

// The profile and spectra are inputs. The air is a stack of shells of one index each, and in every one of them the ray is
// a straight line: n r sin θ stays the same through all (Snell). Each band is bent by its own index. Independent of the
// program's quadrature, its maps, its reference band and the GPU's sampling grid.
/** Per band, for the ray seen at the sine `mu`: its optical depth, and the spreading of the light of a small source. */
export function eyeRays(place: Place, mu: number) {
  assert.ok(mu > 0);
  const { earthRadiusKm: R, observerKm: h } = placeColumn(place.site, place.eyeHeight);
  const profile = atmosphereProfile(place.atmosphere),
    { rayleigh, aerosol, ozone } = bandCoefficients(place.atmosphere);
  const edges = [h];
  for (let i = 1; i <= SHELLS; i++) {
    const z = profile.topKm * (i / SHELLS) ** 2;
    if (z > h) edges.push(z);
  }
  const met = edges.slice(1).map((z, i) => [0, 1, 2].map((c) => constituentAt(profile, 0.5 * (z + edges[i]!), c)));
  /** From the vertical, radians: where a ray seen at `seen` comes from, and its columns, km. */
  const follow = (seen: number, refractivity: number) => {
    const k = (1 + refractivity * constituentAt(profile, h, 0)) * (R + h) * Math.sin(seen),
      columns = [0, 0, 0];
    let turned = 0;
    met.forEach((densities, i) => {
      const p = k / (1 + refractivity * densities[0]!),
        low = R + edges[i]!,
        high = R + edges[i + 1]!;
      turned += Math.asin(p / low) - Math.asin(p / high);
      const way = Math.sqrt(high * high - p * p) - Math.sqrt(low * low - p * p);
      densities.forEach((d, c) => (columns[c]! += d * way));
    });
    return { from: turned + Math.asin(k / (R + profile.topKm)), columns };
  };
  const seen = Math.acos(Math.min(mu, 1 - 1e-9)),
    STEP = 1e-5;
  const rays = AIR_REFRACTIVITY.map((refractivity, b) => {
    const { from, columns } = follow(seen, refractivity),
      step = follow(seen + STEP, refractivity).from - follow(seen - STEP, refractivity).from;
    const n = 1 + refractivity * constituentAt(profile, h, 0);
    return {
      depth: rayleigh[b]! * columns[0]! + aerosol[b]! * columns[1]! + ozone[b]! * columns[2]!,
      // Radiance over n² is kept: a source sends as much more or less light as it is seen larger or smaller.
      spread: (n * n * Math.sin(seen) * 2 * STEP) / (Math.sin(from) * step),
    };
  });
  return { depth: rays.map((r) => r.depth), spread: rays.map((r) => r.spread) };
}

/** XYZV at the eye of a small source of this flux above the air. */
export function directBeam(place: Place, mu: number, flux: number[]) {
  const { depth, spread } = eyeRays(place, mu);
  return xyzv(
    observe(
      [
        { distance: Infinity, emission: [{ x: 0, y: 0, flux: flux.map((f, b) => f * spread[b]!) }] },
        { distance: 0, depth: () => depth },
      ],
      { x: 0, y: 0, width: 1, height: 1, pitch: 1 },
    ),
  );
}
