// Where the CPU's time of a place goes: node --experimental-strip-types lab/bent/parts.mts
import { localEarthRadius } from '../../src/astro/earth.ts';
import { atmosphereProfile, bandCoefficients, CLEAR_SKY } from '../../src/physics/atmosphere.ts';
import { rayMap, refractionTable } from '../../src/physics/refraction.ts';
import { sunlightTable } from '../../src/physics/sunlight.ts';

const radius = localEarthRadius(45),
  middle = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1]!;
const parts: Record<string, number[]> = {};
const time = <T>(name: string, work: () => T) => {
  const start = performance.now(),
    result = work();
  (parts[name] ??= []).push(performance.now() - start);
  return result;
};
for (let i = 0; i < 15; i++) {
  const profile = time('profile', () => atmosphereProfile(CLEAR_SKY)),
    coefficients = bandCoefficients(CLEAR_SKY);
  const table = time('refraction and columns', () => refractionTable(CLEAR_SKY, radius, 0.0017, profile));
  time('map of the rays', () => rayMap(table));
  time('sunlight', () => sunlightTable(profile, coefficients, radius, 0.0017));
}
for (const [name, v] of Object.entries(parts))
  console.log(`${name}: first ${v[0]!.toFixed(1)} ms, then ${middle(v.slice(1)).toFixed(1)} ms`);
