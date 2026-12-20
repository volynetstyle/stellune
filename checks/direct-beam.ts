import assert from 'node:assert/strict';
import { bands, observe, xyzv } from '../spec/observation.ts';
import { atmosphereProfile, bandCoefficients, PROFILE_SAMPLES } from '../src/physics/atmosphere.ts';
import { placeColumn } from '../src/physics/place.ts';
import type { Place } from '../src/render/state.ts';

// The profile and spectra are inputs. Integrate along the actual chord through successive shells,
// independent of the GPU's sampling grid, density interpolation, log means and transmittance lookup.
export function directBeam(place: Place, mu: number, flux: number[]) {
  assert.ok(mu > 0);
  const { earthRadiusKm: R, observerKm: h } = placeColumn(place.site, place.eyeHeight);
  const { topKm, table } = atmosphereProfile(place.atmosphere);
  const { rayleigh, aerosol, ozone } = bandCoefficients(place.atmosphere);
  const impact2 = (R + h) ** 2 * (1 - mu ** 2);
  const column = [0, 0, 0];
  let last = (R + h) * mu;
  for (let i = 1; i < PROFILE_SAMPLES; i++) {
    const z = topKm * (i / (PROFILE_SAMPLES - 1)) ** 2;
    if (z <= h) continue;
    const next = Math.sqrt((R + z) ** 2 - impact2);
    for (let k = 0; k < 3; k++) column[k]! += ((next - last) * (table[4 * i + k]! + table[4 * i + k - 4]!)) / 2;
    last = next;
  }
  const tau = bands((b) => rayleigh[b]! * column[0]! + aerosol[b]! * column[1]! + ozone[b]! * column[2]!);
  return xyzv(
    observe(
      [
        { distance: Infinity, emission: [{ x: 0, y: 0, flux }] },
        { distance: 0, depth: () => tau },
      ],
      { x: 0, y: 0, width: 1, height: 1, pitch: 1 },
    ),
  );
}
